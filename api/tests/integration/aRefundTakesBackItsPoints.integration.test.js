'use strict';
/**
 * QA 34: the loyalty points a payment earned go back with the money (lib/loyalty.js
 * takeBackPointsForRefund, called by the refund approval). Half refunded takes back
 * half; the rest takes back the rest; points already spent are not taken below zero.
 * Against a real MariaDB; runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-refund-points-it';
let pool; let loyalty;

async function clean() {
  for (const table of ['loyalty_ledger', 'refund_requests', 'payments', 'subscribers']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}
const points = async () => Number((await pool.query("SELECT loyalty_points FROM subscribers WHERE id='sub-lp-1'"))[0][0].loyalty_points);
const approve = async (refundId, amount) => {
  await pool.query(
    "INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, refunded_amount, currency, status) VALUES (?, ?, 'sub-lp-1', 'pay-lp-1', ?, ?, 'EGP', 'APPROVED')",
    [refundId, TENANT, amount, amount]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await loyalty.takeBackPointsForRefund(conn, { tenantId: TENANT, subscriberId: 'sub-lp-1', paymentId: 'pay-lp-1', refundId, paymentAmount: 2000 });
    await conn.commit();
    return out;
  } finally { conn.release(); }
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  loyalty = require('../../lib/loyalty');
  await clean();
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('sub-lp-1', ?, 'عميل', '1013000099')", [TENANT]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date)
     VALUES ('pay-lp-1', ?, 'sub-lp-1', 2000, 2000, 'EGP', 'COURSE', 'card', 'paid', CURDATE())`, [TENANT]);
  await loyalty.awardPointsForPayment({ tenantId: TENANT, subscriberId: 'sub-lp-1', paymentId: 'pay-lp-1', amount: 2000, currency: 'EGP', amountEgp: 2000 });
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the payment earned its points', { skip }, async () => {
  assert.equal(await points(), 20);
});

test('half the money back takes back half the points', { skip }, async () => {
  await approve('rr-lp-1', 1000);
  assert.equal(await points(), 10);
});

test('the rest back takes back the rest, not more', { skip }, async () => {
  await approve('rr-lp-2', 1000);
  assert.equal(await points(), 0);
  const again = await approve('rr-lp-3', 500);
  assert.equal(again.skipped, true, 'nothing left to take back');
  assert.equal(await points(), 0);
});
