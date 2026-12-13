'use strict';
/**
 * «رقم العملية في التحويل لازم يتسجل مرة واحدة بس» (15 Nov 2026, the owner). A transfer's operation number is on one payment of the institute: the same number written
 * with other spaces or case is the same number, the refusal names the client and day it is already on, an edit of another payment cannot take it, the payment dialog's
 * look-up says so before submit, and a reference that says nothing (zeros) never collides. Real MariaDB, through the routes.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-txnonce-it';
let pool; let payments;

const FINANCE = { id: 'st-tx-fin', name: 'محاسب', role: 'accountant', permissions_json: JSON.stringify(['manage_payments', 'manage_financial']) };

async function call(path, method, { body = {}, query = {} } = {}) {
  const layer = payments.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params: {}, body, query, headers: {}, tenantId: T, user: { uid: 'u', email: 'boss-tx@example.test', tenant_id: T }, staffRecord: FINANCE, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const book = (subscriber, transactionId, amount = 500, paymentMethod = 'تحويل') => call('/api/admin/subscriber-payments', 'post', {
  body: { subscriber_id: subscriber, payment: { amount, currency: 'EGP', paymentType: 'other', note: 'رسوم إدارية', paymentMethod, status: 'pending', transactionId } },
});
const count = async sql => Number((await pool.query(sql, [T]))[0][0].n);

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'crm_commissions', 'finance_outbox', 'receipt_counters', 'payments', 'subscribers', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payments = require('../../routes/subscriber-payments');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-tx-fin', ?, 'محاسب', 'fin-tx@example.test', '1019810009', 'ACCOUNTANT', 1, '2025-01-01')", [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES
       ('sub-tx-1', ?, 'هدى أحمد', '1019810001', 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('sub-tx-2', ?, 'منى علي', '1019810002', 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('the same number, however it is spaced or cased, is refused and names the client and the day', { skip }, async () => {
  const first = await book('sub-tx-1', 'AB 12 cd');
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  for (const again of ['ab12CD', ' AB12 CD ', 'ab 12 Cd']) {
    const refused = await book('sub-tx-2', again);
    assert.equal(refused.statusCode, 409, again);
    assert.equal(refused.body.code, 'TRANSACTION_REFERENCE_IN_USE');
    assert.match(refused.body.error, /هدى أحمد/);
    assert.match(refused.body.error, /\d{4}-\d{2}-\d{2}/);
  }
  assert.equal(await count("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND subscriber_id='sub-tx-2'"), 0, 'nothing was written for the refused ones');
  assert.equal((await book('sub-tx-2', 'AB 13 cd')).statusCode, 200, 'a different number is fine');
});

test('a reference that says nothing is no number: any count of payments may carry zeros', { skip }, async () => {
  for (const [index, nothing] of ['0', '000', '-', 'لا يوجد'].entries()) {
    assert.equal((await book('sub-tx-2', nothing, 100 + index, 'كاش')).statusCode, 200, nothing);
  }
});

test('the payment dialog asks first: the look-up says whether the number is taken', { skip }, async () => {
  const taken = await call('/api/admin/payments/transaction-reference', 'get', { query: { ref: 'ab12 CD' } });
  assert.equal(taken.body.inUse, true);
  assert.match(taken.body.message, /هدى أحمد/);
  assert.equal(taken.body.existing.clientName, 'هدى أحمد');
  assert.equal((await call('/api/admin/payments/transaction-reference', 'get', { query: { ref: 'free-number-9' } })).body.inUse, false);
  assert.equal((await call('/api/admin/payments/transaction-reference', 'get', { query: { ref: '' } })).body.inUse, false);
  const [[own]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND transaction_id='AB 12 cd'", [T]);
  assert.equal((await call('/api/admin/payments/transaction-reference', 'get', { query: { ref: 'ab12cd', exclude: own.id } })).body.inUse, false, 'a payment is not in conflict with itself');
});

test('editing another payment cannot take a number that is already used', { skip }, async () => {
  const { editPaymentDetails } = require('../../lib/paymentCorrections');
  const [[other]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND transaction_id='AB 13 cd'", [T]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await assert.rejects(
      editPaymentDetails(conn, { tenantId: T, paymentId: other.id, actor: 'boss', reason: 'تصحيح', changes: { transactionId: 'ab 12 CD' } }),
      error => error.code === 'TRANSACTION_REFERENCE_IN_USE');
    await conn.rollback();
  } finally { conn.release(); }
  assert.equal(await count("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND transaction_id='AB 13 cd'"), 1);
});

test('referenceKey treats spaces, line breaks and case as nothing', () => {
  const { referenceKey } = require('../../lib/transactionReference');
  assert.equal(referenceKey(' AB 12\tcd\n'), 'ab12cd');
  assert.equal(referenceKey('0'), null);
  assert.equal(referenceKey(''), null);
});

test('the duplicates tool reports numbers on several payments; --apply marks later copies and deletes no money', { skip }, async () => {
  const tool = require('../../tools/duplicate-transaction-ids.cjs');
  const old = (id, txn, status) => pool.query(
    "INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, transaction_id) VALUES (?, ?, 'sub-tx-1', 700, 'EGP', 'OTHER', 'تحويل', ?, CURDATE(), ?)", [id, T, status, txn]);
  await old('pay-old-a', 'OLD 77', 'paid');
  await old('pay-old-b', 'old77', 'paid');
  await old('pay-old-c', 'OLD  77', 'failed');
  await old('pay-old-d', 'O L D77', 'pending');
  const groups = (await tool.findGroups(pool, { tenantId: T })).filter(group => group.key === 'old77');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].payments.map(p => p.id), ['pay-old-a', 'pay-old-b', 'pay-old-c', 'pay-old-d']);
  assert.equal(groups[0].payments[0].client_name, 'هدى أحمد');
  const steps = tool.plan(groups);
  assert.deepEqual(steps.map(step => [step.id, step.action]), [['pay-old-b', 'flag'], ['pay-old-c', 'clear'], ['pay-old-d', 'flag']]);
  const before = await count('SELECT COUNT(*) AS n FROM payments WHERE tenant_id=?');
  const conn = await pool.getConnection();
  try {
    assert.equal(await tool.apply(conn, steps), 3);
    assert.equal(await tool.apply(conn, tool.plan(await tool.findGroups(conn, { tenantId: T }))), 0, 'a second run changes nothing');
  } finally { conn.release(); }
  assert.equal(await count('SELECT COUNT(*) AS n FROM payments WHERE tenant_id=?'), before, 'no payment is deleted');
  const [rows] = await pool.query("SELECT id, amount, transaction_id, note FROM payments WHERE tenant_id=? AND id LIKE 'pay-old-%' ORDER BY id", [T]);
  const byId = Object.fromEntries(rows.map(row => [row.id, row]));
  assert.equal(byId['pay-old-a'].note, null, 'the original is untouched');
  assert.equal(byId['pay-old-b'].transaction_id, 'old77', 'a paid copy keeps its number');
  assert.match(byId['pay-old-b'].note, /رقم العملية مكرر مع دفعة pay-old-a/);
  assert.equal(byId['pay-old-c'].transaction_id, null, 'a failed copy gives the number up');
  assert.match(byId['pay-old-c'].note, /OLD  77/);
  assert.equal(Number(byId['pay-old-b'].amount), 700);
});

test('a voided or failed payment does not own its number: the right entry can be made, and the dead one keeps the old number in its note', { skip }, async () => {
  const wrong = await book('sub-tx-1', 'WRONG 55', 611);
  assert.equal(wrong.statusCode, 200, JSON.stringify(wrong.body));
  const [[row]] = await pool.query("SELECT id FROM payments WHERE tenant_id=? AND transaction_id='WRONG 55'", [T]);
  // Voided (deleted_at): the correct entry with the same number is accepted.
  await pool.query('UPDATE payments SET deleted_at=NOW() WHERE id=?', [row.id]);
  const right = await book('sub-tx-2', 'wrong55', 612);
  assert.equal(right.statusCode, 200, JSON.stringify(right.body));
  const [[dead]] = await pool.query('SELECT transaction_id, note FROM payments WHERE id=?', [row.id]);
  assert.equal(dead.transaction_id, null);
  assert.match(dead.note, /WRONG 55/);
  // A failed attempt: same.
  await book('sub-tx-1', 'TRY 66', 613);
  await pool.query("UPDATE payments SET status='failed' WHERE tenant_id=? AND transaction_id='TRY 66'", [T]);
  assert.equal((await book('sub-tx-2', 'try66', 614)).statusCode, 200);
  // But the live one still owns it.
  const again = await book('sub-tx-1', 'WRONG55', 615);
  assert.equal(again.statusCode, 409);
  assert.equal(again.body.code, 'TRANSACTION_REFERENCE_IN_USE');
  assert.equal((await call('/api/admin/payments/transaction-reference', 'get', { query: { ref: 'try 66' } })).body.inUse, true, 'the look-up counts only live payments (the right one now holds it)');
});
