'use strict';
/**
 * 23 Nov 2026, the owner: every payment receipt has a gap-free numeric sequence, separately for INCOME receipts (إيراد) and DISBURSEMENT receipts (صرف: expenses, salary payouts, advances,
 * refunds paid out). Numbers are taken from a locked counter row in the transaction that records the money (lib/receiptNumbers.js): concurrent records take one each, a rollback gives
 * its number back, both kinds run apart, the register shows and finds them. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-receipt-seq-it';
let pool; let app; let admin; let numbers; let seq = 0;

const insertPayment = (db, amount) => {
  const id = `rs-p-${++seq}-${Math.random().toString(36).slice(2, 8)}`;
  return db.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES (?, ?, 'sub-rs-1', ?, ?, 'EGP', 'paid', 'OTHER', 'خزنة الدقي - كاش', NOW(), 'branch-online-egypt', NOW())`, [id, T, amount, amount]).then(() => id);
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  numbers = require('../../lib/receiptNumbers');
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-rs-1', ?, 'عميل', '1019700080', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rs-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const stampInOwnTransaction = async (amount, { fail = false } = {}) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const id = await insertPayment(conn, amount);
    const number = await numbers.stampPaymentNumber(conn, { tenantId: T, paymentId: id, amount });
    if (fail) { await conn.rollback(); return null; }
    await conn.commit();
    return number;
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
};

test('twenty payments recorded at the same instant take twenty income numbers, each once, with no hole', { skip }, async () => {
  const taken = await Promise.all(Array.from({ length: 20 }, () => stampInOwnTransaction(100)));
  const sorted = [...taken].sort((a, b) => a - b);
  assert.equal(new Set(taken).size, 20, 'no number twice');
  assert.deepEqual(sorted, Array.from({ length: 20 }, (_, index) => sorted[0] + index), 'one run');
  assert.equal(sorted[0], 1, 'the first receipt of the institute is 1');
});

test('a payment that rolls back gives its income number back; the next one takes it', { skip }, async () => {
  const [[{ last }]] = await pool.query("SELECT last_no AS last FROM receipt_counters WHERE tenant_id = ? AND branch = '__INCOME__'", [T]);
  assert.equal(await stampInOwnTransaction(50, { fail: true }), null);
  assert.equal(await stampInOwnTransaction(50), last + 1);
});

test('money paid out runs its own sequence from 1, apart from the income one: a refund row, an expense, a salary payout and an advance share it', { skip }, async () => {
  const refund = await stampInOwnTransaction(-70);
  assert.equal(refund, 1, 'the first disbursement is 1 whatever the income count is');
  const expense = await app.call('POST', '/api/admin/expenses', { session: admin, body: { description: 'صرف', amount: 10, currency: 'EGP', category: 'أخرى', boxMethod: 'كاش', date: new Date().toISOString().slice(0, 10), force: true, forceReason: 'اختبار' } });
  assert.equal(expense.status, 200, expense.text);
  assert.equal(expense.body.disbursementNo, 2);
  const conn = await pool.getConnection();
  try {
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, role) VALUES ('st-rs-emp', ?, 'موظف', 'emp-rs@example.test', 'SUPPORT')", [T]).catch(() => {});
    await conn.beginTransaction();
    const number = await numbers.nextDisbursementNo(conn, { tenantId: T });
    assert.equal(number, 3, 'a payout or an advance takes the next number of the same run');
    await conn.rollback();
  } finally { conn.release(); }
  const again = await stampInOwnTransaction(-5);
  assert.equal(again, 3, 'the rolled-back number came back');
  const [[{ top }]] = await pool.query("SELECT MAX(income_no) AS top FROM payments WHERE tenant_id = ? AND amount > 0", [T]);
  assert.ok(top > 3, 'income numbers are on their own run');
});

test('the payments register shows the numbers and finds a receipt by its income number', { skip }, async () => {
  const id = await insertPayment(pool, 123);
  const number = await numbers.stampPaymentNumber(pool, { tenantId: T, paymentId: id, amount: 123 });
  const res = await app.call('GET', `/api/admin/finance/payments-register?q=${number}`, { session: admin });
  assert.equal(res.status, 200, res.text);
  const row = res.body.rows.find(item => item.id === id);
  assert.ok(row, 'found by its number');
  assert.equal(row.incomeNo, number);
});

test('the expenses list carries and finds the disbursement number', { skip }, async () => {
  const list = await app.call('GET', '/api/admin/expenses/page?number=2', { session: admin });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.rows.length, 1);
  assert.equal(list.body.rows[0].disbursementNo, 2);
});
