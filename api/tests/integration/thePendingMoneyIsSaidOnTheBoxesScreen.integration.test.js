'use strict';
/**
 * Report 32a4b5df, H-01: money taken from clients and not confirmed yet is in no box and no revenue (by design: a booking is the books' once it is paid), but nothing on the
 * boxes screen said it was there. The report now says how many payments wait and for how much, apart from every box. Over HTTP on a real MariaDB; runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-boxwait-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-bw-1', ?, 'عميل', '01099990111', 'bw1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id) VALUES
       ('pay-bw-paid', ?, 'sub-bw-1', 200, 'EGP', 'OTHER', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-bw-p1', ?, 'sub-bw-1', 1000, 'EGP', 'OTHER', 'كاش', 'pending', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-bw-p2', ?, 'sub-bw-1', 500, 'EGP', 'OTHER', 'انستا باي', 'pending', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-bw-failed', ?, 'sub-bw-1', 900, 'EGP', 'OTHER', 'كاش', 'failed', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T, T, T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-bw-admin', role: 'ADMIN', name: 'الأدمن' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the boxes report says what waits for confirmation, apart from the boxes', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/finance/boxes', { session: admin });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.balances.waiting, [{ currency: 'EGP', count: 2, total: 1500 }], 'two pending payments, not the failed one');
  const held = res.body.boxes.reduce((sum, box) => sum + (box.totals['30'] || 0), 0);
  assert.equal(held, 200, 'the boxes still hold only the paid payment');
});
