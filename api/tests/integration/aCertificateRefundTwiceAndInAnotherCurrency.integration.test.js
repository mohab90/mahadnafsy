'use strict';
/** Review of 1 Dec 2026: a certificate's refund in another currency, twice, past what is left, and on one that holds money paid before the system. Real MariaDB. Only with DB_*. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-cert-ref-it';
let pool;
const request = async () => { const [[row]] = await pool.query("SELECT status, paid_amount, prior_paid FROM certificate_requests WHERE id='cr-rf'"); return [row.status, Number(row.paid_amount), Number(row.prior_paid)]; };
const refund = async (amount, currency = 'EGP') => {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); await require('../../lib/refunds').applyRefundReversal({ paymentId: 'p-rf', subscriberId: 'sub-rf', refundAmount: amount, refundCurrency: currency, tenantId: T, actor: 'a' }, conn); await conn.commit(); } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-rf', ?, 'عميلة', '01066699001', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, prior_paid, currency, tenant_id, requested_at) VALUES ('cr-rf', 'CODE-RF', 'sub-rf', 'AIN_SHAMS', 'PAID', 800, 800, 300, 'EGP', ?, NOW())", [T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, certificate_request_id) VALUES ('p-rf', ?, 'sub-rf', '2026-11-05', 898123, 500, 'EGP', 500, 'CERTIFICATE', 'خزنة', 'paid', 'cr-rf')", [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('in another currency: refused, and nothing moves', { skip }, async () => {
  await assert.rejects(refund(100, 'SAR'));
  assert.deepEqual(await request(), ['PAID', 800, 300]);
});
test('in two parts: each comes off once, and what was paid before the system stays', { skip }, async () => {
  await refund(200);
  assert.deepEqual(await request(), ['PRICED', 600, 300]);
  await assert.rejects(refund(400), 'more than is left of the payment');
  assert.deepEqual(await request(), ['PRICED', 600, 300]);
  await refund(300);
  assert.deepEqual(await request(), ['PRICED', 300, 300]);
  await assert.rejects(refund(1), 'nothing is left of it');
  assert.deepEqual(await request(), ['PRICED', 300, 300]);
});
