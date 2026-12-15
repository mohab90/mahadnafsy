'use strict';
/**
 * QA 27, against a real MariaDB:
 *  - a course paid in two payments, each refunded in turn: once the second goes back the course is closed — the first, all of it refunded,
 *    no longer counts as «another payment that keeps it open»;
 *  - two refunds that name no payment cannot pay out more than the client's money still in on the item: the second is refused when decided.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-refund-all-it';
const BOX = 'خزنة الدقي - كاش';
let pool;

async function inTx(fn) {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  for (const course of ['co-ra-1', 'co-ra-2']) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
       VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 2000)`, [course, T, course]);
  }
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES ('sub-ra', ?, 'عميل', '01017200001', 'ONLINE_EGYPT')", [T]);
  for (const [id, course, amount] of [['pay-ra-1', 'co-ra-1', 1000], ['pay-ra-2', 'co-ra-1', 1000], ['pay-ra-3', 'co-ra-2', 1000]]) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, amount_egp, payment_type, payment_method, status, date, branch)
       VALUES (?, ?, 'sub-ra', ?, ?, 'EGP', ?, 'COURSE', ?, 'paid', CURDATE(), 'ONLINE_EGYPT')`, [id, T, course, amount, amount, BOX]);
  }
  await pool.query(
    `INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, enrolled_at, status, entitlement_source)
     VALUES ('en-ra-1', ?, 'sub-ra', 'co-ra-1', UTC_TIMESTAMP(), 'active', 'manual')`, [T]);
});
after(async () => { if (ENABLED) await pool.end(); });

test('each payment of a course refunded in turn: after the last one the course is closed', { skip }, async () => {
  const { applyRefundReversal } = require('../../lib/refunds');
  const refund = paymentId => inTx(conn => applyRefundReversal({ paymentId, subscriberId: 'sub-ra', refundAmount: 1000, refundCurrency: 'EGP', tenantId: T, actor: 'test', box: BOX }, conn));
  await refund('pay-ra-1');
  const [[open]] = await pool.query("SELECT status FROM enrollments WHERE id='en-ra-1'");
  assert.equal(open.status, 'active', 'the second payment still holds the course');
  await refund('pay-ra-2');
  const [[closed]] = await pool.query("SELECT status FROM enrollments WHERE id='en-ra-1'");
  assert.equal(closed.status, 'revoked', 'nothing paid is left on the course');
});

test('two refunds with no payment named cannot give back more than is still in on the course', { skip }, async () => {
  const { applyUnlinkedRefund } = require('../../lib/refunds');
  const refund = amount => inTx(conn => applyUnlinkedRefund({ subscriberId: 'sub-ra', item: 'co-ra-2', refundAmount: amount, refundCurrency: 'EGP', method: BOX, tenantId: T, actor: 'test' }, conn));
  const first = await refund(700);
  assert.equal(first.refunded, 700);
  await assert.rejects(refund(700), err => err.status === 409 && err.code === 'REFUND_MORE_THAN_PAID' && /300/.test(err.message));
  const second = await refund(300);
  assert.equal(second.refunded, 300, 'what is still in can go back');
  const [[left]] = await pool.query("SELECT SUM(amount) AS net FROM payments WHERE tenant_id=? AND course_id='co-ra-2' AND deleted_at IS NULL", [T]);
  assert.equal(Number(left.net), 0);
});
