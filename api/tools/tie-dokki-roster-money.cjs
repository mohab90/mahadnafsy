#!/usr/bin/env node
'use strict';
// The two figures a Dokki round's list counts and the client's own page does not (1 Dec 2026, the owner: «لازم الدفعات تتحسب بالروندات والكورسات»), so the list can read the client's page:
//
//   PAYMENT  course money that names no course: the client's only course (no track anywhere) takes it; a client of several is left for a person.
//   SEAT     the figure kept on the seat of a client with no payment row at all on the round's course. Never written by itself: a person checks it and names it, and it becomes
//            «مدفوع قبل السيستم» on that course or track — only when nothing is there already.
//
// Run on the server:  node api/tools/tie-dokki-roster-money.cjs [tenant-id]                      (lists, writes nothing)
//                     … --apply                                                                  (ties the payments of the only-course clients)
//                     … --apply --seat=<round>:<client> [--seat=…]                               (and turns the named seats into «مدفوع قبل السيستم»)
// One transaction; the old values are kept in ./dokki-roster-money-<time>.json. No amount, status, box or journal of any payment is touched.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { getDaqqiAttendees } = require('../lib/daqqiAttendees');
const { attachAttendeeMoney } = require('../lib/daqqiAttendeeMoney');
const { ITEM_PAYMENT_SQL, setPriorPaid } = require('../lib/agreedPrice');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const SEATS = new Set(args.filter(arg => arg.startsWith('--seat=')).map(arg => arg.slice(7)));
const codeOf = row => row.client_code || row.subscriber_id;

(async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rounds] = await conn.query('SELECT id, code FROM daqqi_rounds WHERE tenant_id = ?', [TENANT]);
    const codes = new Map(rounds.map(round => [round.id, round.code]));
    const rows = rounds.length ? await attachAttendeeMoney(conn, TENANT, await getDaqqiAttendees(conn, TENANT, rounds.map(round => round.id))) : [];
    const rowOf = new Map(rows.map(row => [`${row.round_id}:${row.subscriber_id}`, row]));
    const onlyCourse = new Map(rows.filter(row => row.unlinked_only).map(row => [row.subscriber_id, row.course_id]));
    const [titles] = await conn.query('SELECT id, title FROM courses WHERE tenant_id = ?', [TENANT]);
    const titleOf = new Map(titles.map(course => [course.id, course.title]));
    const backup = { payments: [], seats: [] };

    const [loose] = await conn.query(
      `SELECT p.id, p.subscriber_id, p.amount, p.currency, p.status, s.client_code FROM payments p
         JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id AND s.deleted_at IS NULL
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status IN ('paid', 'pending') AND p.course_id IS NULL AND p.bundle_id IS NULL AND ${ITEM_PAYMENT_SQL}
          AND EXISTS (SELECT 1 FROM daqqi_attendees da WHERE da.tenant_id = p.tenant_id AND da.subscriber_id = p.subscriber_id)
        ORDER BY s.client_code, p.date`, [TENANT]);
    let left = 0;
    for (const payment of loose) {
      const course = onlyCourse.get(payment.subscriber_id);
      console.log(`PAYMENT ${course ? 'TIE   ' : 'PERSON'}  ${codeOf(payment)}  ${payment.id}  ${payment.amount} ${payment.currency} (${payment.status})${course ? `  → ${titleOf.get(course) || course}` : ''}`);
      if (!course) { left += 1; continue; }
      backup.payments.push({ id: payment.id, course_id: null, now: course });
      await conn.query('UPDATE payments SET course_id = ? WHERE id = ? AND tenant_id = ? AND course_id IS NULL AND bundle_id IS NULL', [course, payment.id, TENANT]);
    }

    const [seats] = await conn.query(
      `SELECT da.round_id, da.subscriber_id, da.amount_paid, s.client_code, dr.course_id FROM daqqi_attendees da
         JOIN daqqi_rounds dr ON dr.id = da.round_id AND dr.tenant_id = da.tenant_id
         JOIN subscribers s ON s.id = da.subscriber_id AND s.tenant_id = da.tenant_id AND s.deleted_at IS NULL
        WHERE da.tenant_id = ? AND da.amount_paid > 0 AND NOT EXISTS (
          SELECT 1 FROM payments p WHERE p.tenant_id = da.tenant_id AND p.subscriber_id = da.subscriber_id AND ${ITEM_PAYMENT_SQL}
            AND (p.course_id = dr.course_id OR EXISTS (
              SELECT 1 FROM bundle_courses bc WHERE bc.tenant_id = p.tenant_id AND bc.bundle_id = p.bundle_id AND bc.course_id = dr.course_id)))
        ORDER BY s.client_code`, [TENANT]);
    const done = new Set();
    for (const seat of seats) {
      const key = `${seat.round_id}:${seat.subscriber_id}`;
      const row = rowOf.get(key) || {};
      const item = row.track_id ? `bundle:${row.track_id}` : seat.course_id;
      const has = Number(row.prior_paid) || 0;
      const write = SEATS.has(key) && !(has > 0) && !done.has(`${seat.subscriber_id}|${item}`);
      console.log(`SEAT ${write ? 'WRITE  ' : SEATS.has(key) ? 'REFUSED' : 'PERSON '}  ${codeOf(seat)}  round ${codes.get(seat.round_id)}  ${seat.amount_paid} EGP${has > 0 ? `  (already ${has} paid before the system)` : ''}  --seat=${key}`);
      if (!write) continue;
      done.add(`${seat.subscriber_id}|${item}`);
      backup.seats.push({ ...seat, item });
      await setPriorPaid(conn, { tenantId: TENANT, subscriberId: seat.subscriber_id, courseId: row.track_id ? null : seat.course_id, bundleId: row.track_id || null, amount: Number(seat.amount_paid) });
    }

    console.log(`${loose.length} payments with no course: ${backup.payments.length} tied, ${left} for a person. ${seats.length} seats with a figure and no payment: ${backup.seats.length} written, ${seats.length - backup.seats.length} for a person.`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    if (backup.payments.length || backup.seats.length) {
      const file = path.join(process.cwd(), `dokki-roster-money-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup, null, 2));
      console.log(`The old values: ${file}`);
    }
    await conn.commit();
    console.log('Written.');
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
})().then(() => pool.end()).catch(error => { console.error(error.message); process.exitCode = 1; return pool.end(); });
