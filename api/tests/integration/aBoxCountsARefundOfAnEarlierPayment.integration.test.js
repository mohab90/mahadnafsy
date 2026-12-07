'use strict';
/**
 * The cash box after a reset counts what came in after its baseline. A payment from before the reset that is refunded afterwards is money leaving the box: a partial
 * refund is a negative row dated now and was counted, but a full refund flips the original payment to «refunded» and wrote no row, so the box stayed too high by the
 * whole payment. A full refund is found by its refund entry in the journal. One refunded after the baseline that was also paid after it nets to nothing, as before.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-boxrefund-it';
const BOX = 'خزنة الدقي - كاش';
let pool; let currentBalances; let applyRefundReversal;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'refunds', 'box_balances', 'payments', 'subscribers']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const payment = (id, amount, created) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
   VALUES (?, ?, 'sub-br-1', ?, ?, 'EGP', 'paid', 'OTHER', ?, CURDATE(), 'branch-online-egypt', ${created})`, [id, T, amount, amount, BOX]);
const refund = async (id, amount) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await applyRefundReversal({ paymentId: id, subscriberId: 'sub-br-1', refundAmount: amount, refundCurrency: 'EGP', tenantId: T, actor: 'tester', box: 'خزنة الدقي - كاش' }, conn);
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
};
const balance = async () => {
  const balances = await currentBalances(pool, { tenantId: T });
  return [...balances].find(([key]) => key.startsWith(`${BOX}|`))?.[1].balance;
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ currentBalances } = require('../../lib/boxBalances'));
  ({ applyRefundReversal } = require('../../lib/refunds'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-br-1', ?, 'عميلة', '1022000001', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  // The box was counted at 1,000 + 600 yesterday: both payments are inside its opening.
  await payment('br-old-full', 1000, 'DATE_SUB(NOW(), INTERVAL 3 DAY)');
  await payment('br-old-part', 600, 'DATE_SUB(NOW(), INTERVAL 3 DAY)');
  await pool.query("INSERT INTO box_balances (tenant_id, method, currency, opening_amount, baseline_at) VALUES (?, ?, 'EGP', 1600, DATE_SUB(NOW(), INTERVAL 1 DAY))", [T, BOX]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a payment from before the reset, refunded in full or in part after it, comes out of the box', { skip }, async () => {
  assert.equal(await balance(), 1600);
  await refund('br-old-part', 200);
  assert.equal(await balance(), 1400, 'a partial refund: a negative row dated now');
  await refund('br-old-full', 1000);
  assert.equal(await balance(), 400, 'a full refund of an earlier payment: the box gives it back');
});

test('a payment made and fully refunded after the reset leaves the box as it was', { skip }, async () => {
  await payment('br-new-full', 300, 'NOW()');
  assert.equal(await balance(), 700);
  await refund('br-new-full', 300);
  assert.equal(await balance(), 400, 'in and out: nothing counted twice');
});
