'use strict';

/**
 * A certificate tied to no course (4 Dec 2026, the owner: «الشهاده تكون مرتبطة بكورس دا لازم وضروري جدا»). Every way of making one asks for the course now; 605 brought
 * from the old sheets carry none. This fills the course where the system knows it for certain:
 *   - the course or track its first payment names (lib/certificateData.js ITEM_ID_SQL reads it so already), or
 *   - the one course the client is enrolled in, when there is exactly one.
 * The rest (several courses, or none) stay for the desk, which sees them as «من غير كورس».
 *
 *   node api/tools/certificate-course-fill.cjs            what it would change, nothing written
 *   node api/tools/certificate-course-fill.cjs --apply    writes, after saving the rows it touches to a JSON backup in $BACKUP_DIR (else the home folder)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pool } = require('../lib/db');

const TENANT = process.env.TENANT_ID || 'tenant-default';
const apply = process.argv.includes('--apply');

(async () => {
  const [rows] = await pool.query(
    `SELECT cr.id, cr.subscriber_id, cr.status,
            (SELECT COALESCE(rp.course_id, rp.bundle_id) FROM payments rp WHERE rp.tenant_id = cr.tenant_id AND rp.certificate_request_id = cr.id AND rp.deleted_at IS NULL
                AND (rp.course_id IS NOT NULL OR rp.bundle_id IS NOT NULL) ORDER BY rp.created_at, rp.id LIMIT 1) AS paid_item,
            (SELECT GROUP_CONCAT(DISTINCT e.course_id) FROM enrollments e WHERE e.tenant_id = cr.tenant_id AND e.subscriber_id = cr.subscriber_id AND e.course_id IS NOT NULL) AS enrolled
       FROM certificate_requests cr
      WHERE cr.tenant_id = ? AND cr.course_id IS NULL AND cr.bundle_id IS NULL AND cr.status <> 'cancelled'`, [TENANT]);
  const [courseRows] = await pool.query('SELECT id FROM courses WHERE tenant_id = ?', [TENANT]);
  const [bundleRows] = await pool.query('SELECT id FROM bundles WHERE tenant_id = ?', [TENANT]);
  const courses = new Set(courseRows.map(row => String(row.id)));
  const bundles = new Set(bundleRows.map(row => String(row.id)));

  const plan = [];
  for (const row of rows) {
    const enrolled = String(row.enrolled || '').split(',').filter(Boolean);
    const item = row.paid_item ? String(row.paid_item) : enrolled.length === 1 ? enrolled[0] : null;
    if (!item) continue;
    if (courses.has(item)) plan.push({ id: row.id, course_id: item, bundle_id: null, from: row.paid_item ? 'payment' : 'enrolment' });
    else if (bundles.has(item)) plan.push({ id: row.id, course_id: null, bundle_id: item, from: 'payment' });
  }
  const left = rows.length - plan.length;
  console.log(JSON.stringify({ withoutCourse: rows.length, filled: plan.length, fromPayment: plan.filter(p => p.from === 'payment').length,
    fromEnrolment: plan.filter(p => p.from === 'enrolment').length, leftForTheDesk: left, apply }, null, 1));
  if (!apply || !plan.length) { process.exit(0); }

  // Outside the app folder: a deploy replaces /var/www/mahad-api whole.
  const backup = path.join(process.env.BACKUP_DIR || os.homedir(), `certificate-course-fill-backup-${Date.now()}.json`);
  fs.writeFileSync(backup, JSON.stringify(plan.map(p => ({ id: p.id, course_id: null, bundle_id: null })), null, 1));
  let changed = 0;
  const duplicates = [];
  for (const p of plan) {
    try {
      const [result] = await pool.query('UPDATE certificate_requests SET course_id = ?, bundle_id = ? WHERE id = ? AND tenant_id = ? AND course_id IS NULL AND bundle_id IS NULL',
        [p.course_id, p.bundle_id, p.id, TENANT]);
      changed += result.affectedRows;
    } catch (error) {
      // The client already has an active request for that course and type: this one is its double, left for the desk to merge or cancel.
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      duplicates.push(p.id);
    }
  }
  console.log(`changed ${changed}; left as doubles of an active request (for the desk): ${duplicates.length}${duplicates.length ? ` [${duplicates.join(', ')}]` : ''}; backup ${backup}`);
  process.exit(0);
})().catch(error => { console.error(error.message); process.exit(1); });
