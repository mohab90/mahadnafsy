'use strict';
/**
 * Review of 15 Nov 2026, finding 5: approving a pending payment moved its order with it only when the order's branch_id equalled the payment's (`branch_id <=> ?` in
 * routes/core/financepay.js), so an order recorded under another branch's id (a Dokki payment on a website order) stayed «pending» in the
 * orders page under a payment that was paid — and was offered for payment again. The order is the payment's own (its id, or the transaction it carries) in the tenant:
 * it follows whatever branch either row names, and another tenant's order of the same id is never touched. Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-order-branch-it';
const OTHER = 'tenant-order-branch-other-it';
let pool; let app; let admin;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
async function pending(id, { paymentBranch, orderBranch, tenant = T, orderTenant = tenant }) {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, transaction_id, created_at)
     VALUES (?, ?, ?, 300, 300, 'EGP', 'pending', 'OTHER', 'cash', NOW(), ?, ?, NOW())`, [id, tenant, tenant === T ? 'sub-ob-1' : 'sub-ob-other', paymentBranch, `txn-${id}`]);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, branch_id, transaction_id, created_at)
     VALUES (?, ?, 'OTHER', 'x', 'طلب', 300, 'EGP', 'cash', 'عميلة', 'pending', ?, ?, UTC_TIMESTAMP())`, [id, orderTenant, orderBranch, `txn-${id}`]);
}
const approve = id => app.call('PATCH', `/api/admin/payments/${id}/status`, { session: admin, body: { status: 'paid' } });
const orderStatus = async (id, tenant = T) => String((await one('SELECT status FROM orders WHERE id=? AND tenant_id=?', [id, tenant])).status).toLowerCase();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  for (const tenant of [T, OTHER]) await ensureTenant(pool, tenant);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES
       ('sub-ob-1', ?, 'عميلة', '01077700001', 'ob1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP()),
       ('sub-ob-other', ?, 'عميلة', '01077700009', 'ob9@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T, OTHER]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ob-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('an order recorded under another branch\'s id, or none, turns paid with its payment', { skip }, async () => {
  await pending('pay-ob-same', { paymentBranch: 'branch-daqqi', orderBranch: 'branch-daqqi' });
  await pending('pay-ob-other', { paymentBranch: 'branch-daqqi', orderBranch: 'branch-online-egypt' });
  await pending('pay-ob-tagamoa', { paymentBranch: 'branch-daqqi', orderBranch: 'branch-tagamoa' });
  for (const id of ['pay-ob-same', 'pay-ob-other', 'pay-ob-tagamoa']) {
    const done = await approve(id);
    assert.equal(done.status, 200, done.text);
    assert.equal(await orderStatus(id), 'paid', `${id}: the order follows its payment`);
  }
});

test('another tenant\'s order of the same id is left alone', { skip }, async () => {
  await pending('pay-ob-twin', { paymentBranch: 'branch-daqqi', orderBranch: 'branch-daqqi' });
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, branch_id, transaction_id, created_at)
     VALUES ('ord-ob-twin', ?, 'OTHER', 'x', 'طلب', 300, 'EGP', 'cash', 'عميلة', 'pending', 'branch-daqqi', 'txn-pay-ob-twin', UTC_TIMESTAMP())`, [OTHER]);
  assert.equal((await approve('pay-ob-twin')).status, 200);
  assert.equal(await orderStatus('pay-ob-twin'), 'paid');
  assert.equal(await orderStatus('ord-ob-twin', OTHER), 'pending', 'it is another institute\'s order, even with the same transaction');
});
