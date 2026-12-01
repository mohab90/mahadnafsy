'use strict';
/**
 * 1 Dec 2026: 294 of 303 paid certificates have incomplete data. The report lists what each lacks, who asks the client, and where the system already holds it — and
 * changes nothing. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-cert-gaps-it';
let pool; let gaps;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ gaps } = require('../../tools/certificate-data-gaps.cjs'));
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-cg', ?, 'سارة', 'cg@example.test', '1010000000', 'COLLECTION', 1, '2025-01-01')", [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, client_code, name, name_en, national_id, nationality, branch, branch_id, assigned_cs_id, personal_photo_url, id_photo_url, is_active, created_at) VALUES
      ('sub-cg-1', ?, 'CG-1', 'منى', NULL, NULL, 'EGYPTIAN', 'ONLINE_EGYPT', 'branch-online-egypt', 'st-cg', NULL, NULL, 1, NOW()),
      ('sub-cg-2', ?, 'CG-2', 'هالة', 'Hala Ahmed Aly', '29001010000002', 'EGYPTIAN', 'ONLINE_EGYPT', 'branch-online-egypt', NULL, 'https://drive/x', 'https://drive/y', 1, NOW())`, [T, T]);
  await pool.query(
    `INSERT INTO certificate_requests (id, tenant_id, subscriber_id, type, status, price, paid_amount, currency, name_en, id_number, shipping_address) VALUES
      ('cr-cg-1', ?, 'sub-cg-1', 'OTHER', 'PAID', 1, 1, 'EGP', NULL, NULL, NULL),
      ('cr-cg-old', ?, 'sub-cg-1', 'OTHER', 'DELIVERED', 1, 1, 'EGP', 'Mona Ali Hassan', '29001010000001', 'شارع 1'),
      ('cr-cg-2', ?, 'sub-cg-2', 'OTHER', 'PAID', 1, 1, 'EGP', NULL, NULL, 'شارع 2')`, [T, T, T]);
  await pool.query("INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date) VALUES (?, 'sub-cg-2', 'cr-cg-2', '2026-01-01', '2026-03-01')", [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('what is missing, who asks for it and where it is already; a complete one is not listed, and nothing is written', { skip }, async () => {
  const before = JSON.stringify((await pool.query('SELECT * FROM certificate_requests WHERE tenant_id=? ORDER BY id', [T]))[0]);
  const rows = await gaps(pool, T);
  assert.deepEqual(rows.map(row => row.id), ['cr-cg-1']);
  assert.deepEqual(rows[0].missing, ['الاسم بالإنجليزي', 'الرقم القومي', 'تاريخ بداية الكورس', 'تاريخ نهاية الكورس', 'عنوان الشحن', 'الصورة الشخصية', 'صورة البطاقة']);
  assert.match(rows[0].owner, /سارة/);
  assert.deepEqual(rows[0].elsewhere, ['اسم إنجليزي على طلب شهادة تاني', 'رقم هوية على طلب شهادة', 'عنوان على طلب شهادة تاني']);
  assert.ok(!JSON.stringify(rows).includes('29001010000001'), 'where a value is, never the value');
  assert.equal(JSON.stringify((await pool.query('SELECT * FROM certificate_requests WHERE tenant_id=? ORDER BY id', [T]))[0]), before);
});
