#!/usr/bin/env node
'use strict';
// Gives the external certificate requests that carry no course the one they are for (17 Nov 2026: «اسم الكورس مش ظاهر في الشهادات الإضافية»; 1 Dec 2026: 620 of 823
// requests on production carry none — most came from the sheets, with no payment row to read it from).
//
//   payment    its payments name exactly one course or track
//   holding    no payment names one, and the client holds exactly one item in all (one track, or one course in no track): what else could it be for.
//              Written only with --with-holdings, after reading the list.
// Every other request is counted and left for a person («تعديل» on the certificate). The dates typed while it had no course (client_course_dates under its own id)
// move with it, unless the item has its own.
//
// Run on the server:  node api/tools/backfill-certificate-request-courses.cjs [tenant-id]                            (dry run: lists, writes nothing)
//                     node api/tools/backfill-certificate-request-courses.cjs [tenant-id] --apply [--with-holdings]  (one transaction; the rows written are kept in ./certificate-courses-<time>.json)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { setItemDates } = require('../lib/certificateData');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const HOLDINGS = args.includes('--with-holdings');

/** The one item a client holds — a track, or a course in none of their tracks — or null when they hold none or several. */
async function onlyItemOf(subscriberId) {
  const [held] = await pool.query(
    `SELECT course_id, bundle_id FROM enrollments WHERE tenant_id = ? AND subscriber_id = ? AND status = 'active'
     UNION SELECT course_id, bundle_id FROM payments WHERE tenant_id = ? AND subscriber_id = ? AND status = 'paid' AND deleted_at IS NULL
       AND COALESCE(payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER') AND (course_id IS NOT NULL OR bundle_id IS NOT NULL)`, [TENANT, subscriberId, TENANT, subscriberId]);
  const [prior] = await pool.query("SELECT item_key FROM client_item_money WHERE tenant_id = ? AND subscriber_id = ? AND prior_paid > 0 AND item_key NOT LIKE 'cert:%'", [TENANT, subscriberId]);
  const priorKeys = prior.map(row => String(row.item_key));
  const tracks = new Set([...held.map(row => row.bundle_id).filter(Boolean).map(String), ...priorKeys.filter(key => key.startsWith('bundle:')).map(key => key.slice(7))]);
  const inside = new Set();
  for (const track of tracks) {
    const [rows] = await pool.query('SELECT course_id FROM bundle_courses WHERE tenant_id = ? AND bundle_id = ?', [TENANT, track]);
    rows.forEach(row => inside.add(String(row.course_id)));
  }
  const courses = new Set([...held.filter(row => row.course_id && !row.bundle_id).map(row => String(row.course_id)), ...priorKeys.filter(key => !key.startsWith('bundle:'))].filter(id => !inside.has(id)));
  if (tracks.size + courses.size !== 1) return null;
  return tracks.size ? { courseId: null, bundleId: [...tracks][0] } : { courseId: [...courses][0], bundleId: null };
}

/** Writes one request's item and moves the dates kept under its own id. false when the unique key (an active request of the type for the item) refuses it. */
async function write(conn, row) {
  try {
    const [result] = await conn.query('UPDATE certificate_requests SET course_id = ?, bundle_id = ? WHERE id = ? AND tenant_id = ? AND course_id IS NULL AND bundle_id IS NULL',
      [row.courseId, row.bundleId, row.id, TENANT]);
    if (!result.affectedRows) return false;
  } catch (error) { console.log(`   skipped: ${error.code || error.message}`); return false; }
  const itemId = row.bundleId || row.courseId;
  const [dates] = await conn.query('SELECT item_id, start_date, end_date FROM client_course_dates WHERE tenant_id = ? AND subscriber_id = ? AND item_id IN (?, ?)', [TENANT, row.subscriber_id || '', row.id, itemId]);
  const was = dates.find(line => line.item_id === row.id);
  const now = dates.find(line => line.item_id === itemId);
  if (was) await setItemDates(conn, { tenantId: TENANT, subscriberId: row.subscriber_id, itemId, start: now?.start_date || was.start_date, end: now?.end_date || was.end_date, actor: 'certificate-courses' });
  return true;
}

(async () => {
  const [rows] = await pool.query(
    `SELECT cr.id, cr.type, cr.subscriber_id, MAX(p.course_id) AS course_id, MAX(p.bundle_id) AS bundle_id, COUNT(DISTINCT COALESCE(p.course_id, p.bundle_id)) AS items
       FROM certificate_requests cr
       LEFT JOIN payments p ON p.certificate_request_id = cr.id AND p.tenant_id = cr.tenant_id AND p.deleted_at IS NULL AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL)
      WHERE cr.tenant_id = ? AND cr.course_id IS NULL AND cr.bundle_id IS NULL
      GROUP BY cr.id, cr.type, cr.subscriber_id`, [TENANT]);
  const found = [];
  for (const row of rows) {
    const base = { id: row.id, type: row.type, subscriber_id: row.subscriber_id };
    if (Number(row.items) === 1) found.push({ ...base, how: 'payment', courseId: row.course_id || null, bundleId: row.course_id ? null : row.bundle_id });
    else if (!Number(row.items) && row.subscriber_id) {
      const only = await onlyItemOf(row.subscriber_id);
      if (only) found.push({ ...base, how: 'holding', ...only });
    }
  }
  const count = how => found.filter(row => row.how === how).length;
  console.log(`${rows.length} requests have no course: ${count('payment')} from their payment, ${count('holding')} from the one item the client holds, ${rows.length - found.length} left for a person.`);
  for (const row of found) console.log(`${row.id}  ${row.type}  ${row.how}  → ${row.courseId ? `course ${row.courseId}` : `track ${row.bundleId}`}`);
  if (!APPLY) { console.log('Dry run — nothing was written. Add --apply to write the payment ones, and --with-holdings for the others.'); return; }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const written = [];
    for (const row of found.filter(line => line.how === 'payment' || HOLDINGS)) if (await write(conn, row)) written.push(row);
    const file = path.join(process.cwd(), `certificate-courses-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(written, null, 2));
    await conn.commit();
    console.log(`Written: ${written.length}. The rows written (each had no course and no track before): ${file}`);
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
