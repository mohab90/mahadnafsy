#!/usr/bin/env node
'use strict';
// Gives the external certificate requests that carry no course the one their own payment names (17 Nov 2026: «اسم الكورس مش ظاهر في الشهادات الإضافية»).
//
// The screen already READS the course through the payment (routes/certificates.js), so nothing is missing on it. This writes the same answer onto the request itself —
// course_id for a course, bundle_id for a track (migration 398) — so the course is part of the request wherever it is read.
//
// Run on the server:  node api/tools/backfill-certificate-request-courses.cjs [tenant-id]          (dry run: lists what it would change)
//                     node api/tools/backfill-certificate-request-courses.cjs [tenant-id] --apply   (writes; only requests with no course and no track)
require('dotenv').config();
const { pool } = require('../lib/db');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');

(async () => {
  const [rows] = await pool.query(
    `SELECT cr.id, cr.type, cr.subscriber_id, MAX(p.course_id) AS course_id, MAX(p.bundle_id) AS bundle_id, COUNT(DISTINCT COALESCE(p.course_id, p.bundle_id)) AS items
       FROM certificate_requests cr
       JOIN payments p ON p.certificate_request_id = cr.id AND p.tenant_id = cr.tenant_id AND p.deleted_at IS NULL AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL)
      WHERE cr.tenant_id = ? AND cr.course_id IS NULL AND cr.bundle_id IS NULL
      GROUP BY cr.id, cr.type, cr.subscriber_id`, [TENANT]);
  const clear = rows.filter(row => Number(row.items) === 1);
  console.log(`${rows.length} requests have no course but a payment that names one; ${clear.length} name exactly one (the rest are left for a person).`);
  let written = 0;
  for (const row of clear) {
    console.log(`${row.id}  ${row.type}  → ${row.course_id ? `course ${row.course_id}` : `track ${row.bundle_id}`}`);
    if (!APPLY) continue;
    // A course already taken by an active request of the same type for this client would break the unique key: that one is skipped, not forced.
    try {
      const [result] = await pool.query('UPDATE certificate_requests SET course_id = ?, bundle_id = ? WHERE id = ? AND tenant_id = ? AND course_id IS NULL AND bundle_id IS NULL',
        [row.course_id || null, row.course_id ? null : row.bundle_id, row.id, TENANT]);
      written += result.affectedRows;
    } catch (error) { console.log(`   skipped: ${error.code || error.message}`); }
  }
  console.log(APPLY ? `Written: ${written}.` : 'Dry run — nothing was written. Add --apply to write.');
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
