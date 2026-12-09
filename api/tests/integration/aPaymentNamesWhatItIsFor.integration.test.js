'use strict';
/**
 * 9 Dec 2026 report, item 34: a payment with no stored item name reached the review screen as «course» or «certificate».
 * Real MariaDB, over HTTP. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff } = require('./support/http');
const T = 'tenant-default';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-names', role: 'ADMIN' });
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, is_active) VALUES ('sub-names', ?, 'C990055', 'عميل', '1066611088', 1)", [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-names', ?, 'العلاج السلوكي', '', '', '', '', 'GENERAL', 'RECORDED', 100)", [T]);
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES ('cr-names', 'CN1', 'sub-names', 'co-names', 'attendance', 'pending', 100, 0, 'EGP', ?, NOW())", [T]);
  const pay = (id, course, cert, type) => pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, certificate_request_id, date, amount, currency, amount_egp, payment_type, payment_method, status) VALUES (?,?,'sub-names',?,?,CURDATE(),10,'EGP',10,?,'cash','pending')", [id, T, course, cert, type]);
  await pay('pay-names-course', 'co-names', null, 'COURSE');
  await pay('pay-names-cert', null, 'cr-names', 'CERTIFICATE');
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the list names the course and the certificate\'s course', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/payments?limit=100', { session: admin });
  assert.equal(res.status, 200, res.text);
  const named = Object.fromEntries(res.body.map(row => [row.id, row.itemTitle]));
  assert.equal(named['pay-names-course'], 'العلاج السلوكي');
  assert.equal(named['pay-names-cert'], 'شهادة العلاج السلوكي');
});
