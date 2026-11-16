'use strict';
/**
 * 16 Nov 2026 (owner): certificates that went out with nothing paid are listed for customer service — the audit's own queries behind a screen (GET /api/admin/certificates/unpaid), by cause,
 * for whoever holds manage_certificates and nobody else. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-certunpaid-it';
let pool; let app; let support; let rep;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-cu-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-cu-1', ?, 'عميل الشهادة', '01077000001', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES ('cr-cu-1', 'CODE-CU-1', 'sub-cu-1', 'co-cu-1', 'AIN_SHAMS', 'ISSUED', 500, 0, 'EGP', ?, NOW()),
            ('cr-cu-2', 'CODE-CU-2', 'sub-cu-1', 'co-cu-1', 'AIN_SHAMS', 'DELIVERED', 500, 200, 'EGP', ?, NOW())`, [T, T]);
  await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status) VALUES ('cc-cu-1', ?, 'sub-cu-1', 'co-cu-1', 'MAHADCU0001', 'active')", [T]);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-cu-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  rep = await signInStaff(pool, app, { tenantId: T, id: 'st-cu-rep', role: 'SALES', name: 'سيلز', permissions: ['view_dashboard'] });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('customer service sees what was issued with nothing or only part paid, by cause', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/certificates/unpaid', { session: support });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.summary, { request_nothing_paid: 1, request_part_paid: 1, request_payment_gone: 0, institute_unpaid: 1 });
  assert.equal(res.body.request_nothing_paid[0].request_id, 'cr-cu-1');
  assert.equal(Number(res.body.request_part_paid[0].remaining), 300);
  assert.equal(res.body.institute_unpaid[0].client, 'عميل الشهادة');
});

test('a rep without the certificates desk is refused', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/certificates/unpaid', { session: rep });
  assert.equal(res.status, 403, res.text);
});
