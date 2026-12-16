'use strict';
/** QA 41: a commission and an instructor's fee already paid come back whole when the money goes back in two parts — the second refund takes back what is
 *  left of each, not a share of the original — and a commission cut by the first refund and paid afterwards comes back whole too. Real MariaDB. Only with DB_*. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-clawback-it';
let pool;
const refund = async (paymentId, amount) => {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); await require('../../lib/refunds').applyRefundReversal({ paymentId, subscriberId: 'sub-cb', refundAmount: amount, refundCurrency: 'EGP', tenantId: T, actor: 'a', box: 'خزنة' }, conn); await conn.commit(); } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
};
const takenBack = async staffId => {
  const [[row]] = await pool.query("SELECT COALESCE(SUM(amount), 0) AS back, COUNT(*) AS n FROM employee_bonuses WHERE tenant_id=? AND staff_id=? AND type='deduction' AND status='APPROVED'", [T, staffId]);
  return [Number(row.back), Number(row.n)];
};
const pay = (id, no) => pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status) VALUES (?, ?, 'sub-cb', '2026-11-05', ?, 1000, 'EGP', 1000, 'COURSE', 'خزنة', 'paid')", [id, T, no]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  // The sales reps and the lecturer are on file: what is taken back is written against them (table links, migration 492).
  for (const [id, role] of [['rep-1', 'SALES'], ['rep-2', 'SALES'], ['lec-1', 'INSTRUCTOR']]) {
    await pool.query("INSERT IGNORE INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, ?, ?, '1010000000', ?, 1, '2025-01-01')", [id, T, id, `${id}@example.test`, role]);
  }
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-cb', ?, 'عميلة', '01066699441', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('paid before any refund: two halves take back the whole commission and the whole fee', { skip }, async () => {
  await pay('p-cb1', 898441);
  await pool.query("INSERT INTO crm_commissions (id, tenant_id, staff_id, payment_id, payment_amount, commission_amount, month, year, status) VALUES ('cm-cb1', ?, 'rep-1', 'p-cb1', 1000, 50, 11, 2026, 'PAID')", [T]);
  await pool.query("INSERT INTO instructor_fees (id, tenant_id, staff_id, source_payment_id, fee_type, total_amount, currency, status) VALUES ('if-cb1', ?, 'lec-1', 'p-cb1', 'lecture', 300, 'EGP', 'paid')", [T]);
  await refund('p-cb1', 500);
  assert.deepEqual(await takenBack('rep-1'), [25, 1]);
  assert.deepEqual(await takenBack('lec-1'), [150, 1]);
  await refund('p-cb1', 500);
  assert.deepEqual(await takenBack('rep-1'), [50, 2]);
  assert.deepEqual(await takenBack('lec-1'), [300, 2]);
});

test('cut by the first refund, paid, then the rest goes back: what was paid comes back whole', { skip }, async () => {
  await pay('p-cb2', 898561);
  await pool.query("INSERT INTO crm_commissions (id, tenant_id, staff_id, payment_id, payment_amount, commission_amount, month, year, status) VALUES ('cm-cb2', ?, 'rep-2', 'p-cb2', 1000, 50, 11, 2026, 'PENDING')", [T]);
  await refund('p-cb2', 500);
  const [[cut]] = await pool.query("SELECT commission_amount FROM crm_commissions WHERE id='cm-cb2'");
  assert.equal(Number(cut.commission_amount), 25);
  assert.deepEqual(await takenBack('rep-2'), [0, 0]);
  await pool.query("UPDATE crm_commissions SET status='PAID' WHERE id='cm-cb2'");
  await refund('p-cb2', 500);
  assert.deepEqual(await takenBack('rep-2'), [25, 1]);
});
