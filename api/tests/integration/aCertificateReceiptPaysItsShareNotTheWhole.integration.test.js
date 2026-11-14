'use strict';
/**
 * 14 Nov 2026, «ازاي في شهادات مرفوعة ومش مدفوع منها أي جزء؟»: approving a receipt for a certificate set the request to PAID with paid_amount = the receipt's amount, whatever the
 * certificate costs, and overwrote what was paid before. A receipt of 500 for an 800 certificate read as fully paid, and a second receipt replaced the first instead of adding to it.
 * The request now takes the receipt like any other certificate payment (lib/certificatePayments.js): paid adds up, and only the last part makes it PAID. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cert-receipt-it';
let pool; let app; let accountant;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
async function receipt(tag, amount) {
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, created_at)
     VALUES (?, ?, 'CERTIFICATE', 'cr-rc-1', 'شهادة', ?, 'EGP', 'instapay', 'عميلة', 'pending', 'sub-rc-1', UTC_TIMESTAMP())`, [`ord-${tag}`, T, amount]);
  await pool.query(
    `INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, item_type, amount, currency, payment_method, status, second_review_required, risk_level)
     VALUES (?, ?, ?, 'sub-rc-1', 'certificate', ?, 'EGP', 'instapay', 'PENDING', 0, 'standard')`, [`pp-${tag}`, T, `ord-${tag}`, amount]);
}
const approve = tag => app.call('PATCH', `/api/admin/payment-proofs/pp-${tag}`, { session: accountant, body: { action: 'approve' } });
const request = async () => one("SELECT status, price, paid_amount FROM certificate_requests WHERE id='cr-rc-1'");

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-rc-1', ?, 'عميلة', '01066600001', 'rc1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES ('cr-rc-1', 'CODE-RC-1', 'sub-rc-1', 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW())`, [T]);
  app = await startApp(pool);
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-acc', role: 'ACCOUNTANT', name: 'محاسب' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a receipt for part of the price leaves the request priced, and the next one adds to it until it is paid', { skip }, async () => {
  await receipt('a', 500);
  const first = await approve('a');
  assert.equal(first.status, 200, first.text);
  let row = await request();
  assert.equal(Number(row.paid_amount), 500);
  assert.equal(row.status, 'PRICED', 'only 500 of 800 is paid: it is not PAID');

  await receipt('b', 300);
  const second = await approve('b');
  assert.equal(second.status, 200, second.text);
  row = await request();
  assert.equal(Number(row.paid_amount), 800, 'the second receipt adds to the first');
  assert.equal(row.status, 'PAID');
});
