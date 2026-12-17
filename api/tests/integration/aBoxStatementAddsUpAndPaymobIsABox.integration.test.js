'use strict';
/**
 * The cash boxes against the raw rows (16 Nov 2026). Every flow that moves money in or out of a box is on one box in this test — a payment in, a partial refund, a full refund,
 * an expense, a salary payout, an advance, a partner's drawing, a transfer to and from another box, a voided withdrawal, and a reset in the middle — and the balance is checked
 * against numbers worked out by hand from the rows, then the box statement must add up to it: opening + in - out = balance.
 *
 * Paymob is a box: the online card payments (payment_method 'online_paymob') land in «Paymob», and what the gateway settles to the bank is a transfer out of it.
 * A box with no movement and no balance is deleted; one with history is archived (hidden, never lost); one with a balance is refused.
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
const T = 'tenant-boxstatement-it';
const CASH = 'خزنة الدقي - كاش';
const BANK = 'تحويل بنكي';
let pool; let boxes; let catalog;
let paymentNo = 9000;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'box_balance_events', 'box_withdrawals', 'box_balances', 'box_archive', 'box_aliases', 'expenses', 'payments', 'subscribers', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const payment = (id, amount, method, { status = 'paid', created = 'NOW()' } = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, payment_no, created_at)
   VALUES (?, ?, 'sub-bs-1', ?, ?, 'EGP', ?, 'OTHER', ?, NOW(), 'branch-online-egypt', ?, ${created})`, [id, T, amount, amount, status, method, paymentNo += 1]);
const expense = (id, amount, method) => pool.query(
  `INSERT INTO expenses (id, tenant_id, branch_id, date, description, amount, currency, fx_rate_to_egp, amount_egp, category, box_method, expense_no)
   VALUES (?, ?, 'branch-daqqi', NOW(), 'تجربة', ?, 'EGP', 1, ?, 'OTHER', ?, ?)`, [id, T, amount, amount, method, paymentNo += 1]);
const withdraw = (input, db = pool) => require('../../lib/boxWithdrawals').withdraw(db, { tenantId: T, actor: 'tester', today: new Date().toISOString().slice(0, 10), input: { currency: 'EGP', force: true, ...input } });
const balanceOf = async method => (await boxes.currentBalances(pool, { tenantId: T })).get(`${method}|EGP`)?.balance;
const saveList = list => pool.query(
  "INSERT INTO tenant_settings (id, tenant_id, section, config_json) VALUES (UUID(), ?, 'content', ?) ON DUPLICATE KEY UPDATE config_json = VALUES(config_json)",
  [T, JSON.stringify({ 'finance.payment_methods': list.join('||') })]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  boxes = require('../../lib/boxBalances');
  ({ loadBoxCatalog: catalog } = require('../../lib/boxCatalog'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-bs-1', ?, 'عميلة', '1022000009', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  await saveList([CASH, BANK]);
  await pool.query("INSERT IGNORE INTO tenant_chart_of_accounts (tenant_id, code, name, type) VALUES (?, '5190', 'رواتب', 'expense'), (?, '1300', 'سلف موظفين مدينة', 'asset')", [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('every flow in and out of the cash box is counted once, and the statement adds up to the balance', { skip }, async () => {
  // Opening counted by the desk: 1,000, from now.
  await boxes.setBoxBalance(pool, { tenantId: T, method: CASH, currency: 'EGP', amount: 1000, actor: 'tester', note: 'جرد الديسك أول اليوم' });
  // A second apart, as people do them: box events are stamped to the second, and the statement reads the counts made after the reset.
  await new Promise(resolve => setTimeout(resolve, 1100));
  await boxes.resetBox(pool, { tenantId: T, method: CASH, currency: 'EGP', actor: 'tester', note: 'بداية الدورة الجديدة' });
  await new Promise(resolve => setTimeout(resolve, 1100));
  await boxes.setBoxBalance(pool, { tenantId: T, method: CASH, currency: 'EGP', amount: 1000, actor: 'tester', note: 'جرد الديسك أول اليوم' });
  assert.equal(await balanceOf(CASH), 1000);
  await new Promise(resolve => setTimeout(resolve, 1100));
  await payment('bs-in-1', 800, CASH);
  await payment('bs-in-2', 700, CASH);
  await payment('bs-part-refund', -100, CASH); // partial refund: a negative row in the box it left from
  await payment('bs-pending', 5000, CASH, { status: 'pending' }); // waits for review: not money yet
  await expense('bs-exp', 150, CASH);
  await withdraw({ method: CASH, amount: 300, kind: 'expense', accountCode: '5190', note: 'مرتب' }); // a salary payout is exactly this
  await withdraw({ method: CASH, amount: 120, kind: 'other', accountCode: '1300', note: 'سلفة' }); // an advance
  await withdraw({ method: CASH, amount: 80, kind: 'partner', partner: 'mohab' });
  await withdraw({ method: CASH, amount: 200, kind: 'transfer', toMethod: BANK });
  await withdraw({ method: BANK, amount: 50, kind: 'transfer', toMethod: CASH }); // 50 comes back from the bank
  const voided = await withdraw({ method: CASH, amount: 999, kind: 'partner', partner: 'walid' });
  await require('../../lib/boxWithdrawals').voidWithdrawal(pool, { tenantId: T, id: voided.id, actor: 'tester', today: new Date().toISOString().slice(0, 10) });
  // By hand: 1000 + 800 + 700 - 100 - 150 - 300 - 120 - 80 - 200 + 50 = 1600
  assert.equal(await balanceOf(CASH), 1600);
  const statement = await boxes.boxStatement(pool, { tenantId: T, method: CASH, currency: 'EGP' });
  // The count after the reset is a line of its own, by who and why — not inside the opening (17 Dec 2026).
  assert.equal(statement.opening, 0);
  assert.equal(statement.in.find(line => line.key === 'adjust').amount, 1000);
  const count = statement.rows.find(row => row.kind === 'adjust');
  assert.deepEqual([count.amount, count.note], [1000, 'جرد الديسك أول اليوم — بواسطة tester']);
  assert.equal(statement.totalIn, 1000 + 800 + 700 + 50);
  assert.equal(statement.totalOut, 100 + 150 + 300 + 120 + 80 + 200);
  assert.equal(statement.balance, 1600);
  assert.ok(statement.addsUp, 'opening + in - out is the balance');
  assert.equal(statement.in.find(line => line.key === 'transfer_in').amount, 50);
  assert.equal(statement.out.find(line => line.key === 'refunds').amount, 100);
  assert.ok(statement.out.some(line => line.label.includes('رواتب')), 'the salary payout is named');
  assert.ok(statement.rows.length >= 9, 'the movements behind the lines are listed');
  // The bank box got +200 -50 from the transfers and nothing else.
  assert.equal(await balanceOf(BANK), 150);
});

test('a payment refunded in full after the reset leaves the statement adding up', { skip }, async () => {
  await payment('bs-full', 400, CASH);
  await pool.query("UPDATE payments SET status = 'refunded' WHERE id = 'bs-full' AND tenant_id = ?", [T]);
  assert.equal(await balanceOf(CASH), 1600, 'in and out: nothing counted');
  assert.ok((await boxes.boxStatement(pool, { tenantId: T, method: CASH, currency: 'EGP' })).addsUp);
});

test('Paymob is a box: card payments land in it and a settlement to the bank is a transfer out', { skip }, async () => {
  assert.equal((await catalog(pool, T)).entries.some(entry => entry.key === 'Paymob'), true, 'it is on the list without being typed in settings');
  await payment('bs-pay-1', 1200, 'online_paymob');
  await payment('bs-pay-2', 800, 'online_paymob');
  assert.equal(await balanceOf('Paymob'), 2000);
  await withdraw({ method: 'Paymob', amount: 1500, kind: 'transfer', toMethod: BANK, note: 'تسوية باي موب' });
  assert.equal(await balanceOf('Paymob'), 500);
  assert.equal(await balanceOf(BANK), 1650);
  const listed = await boxes.listBoxes(pool, { tenantId: T });
  assert.ok(listed.boxes.some(box => box.method === 'Paymob' && box.balance === 500), 'shown with the other boxes');
  assert.ok((await boxes.boxStatement(pool, { tenantId: T, method: 'Paymob', currency: 'EGP' })).addsUp);
});

test('a box with no movement is deleted, one with history is archived, one with a balance is refused', { skip }, async () => {
  await saveList([CASH, BANK, 'محفظة جديدة']);
  assert.ok((await boxes.listBoxes(pool, { tenantId: T })).boxes.some(box => box.method === 'محفظة جديدة'), 'a listed box shows at zero');
  assert.equal((await boxes.removeBox(pool, { tenantId: T, method: 'محفظة جديدة', currency: 'EGP', actor: 'tester' })).result, 'deleted');
  assert.ok(!(await boxes.listBoxes(pool, { tenantId: T })).boxes.some(box => box.method === 'محفظة جديدة'));
  const [[setting]] = await pool.query("SELECT config_json FROM tenant_settings WHERE tenant_id = ? AND section = 'content'", [T]);
  assert.ok(!String(setting.config_json).includes('محفظة جديدة'), 'off the institute list');

  await assert.rejects(boxes.removeBox(pool, { tenantId: T, method: BANK, currency: 'EGP' }), { code: 'BOX_NOT_EMPTY' });
  await withdraw({ method: BANK, amount: 1650, kind: 'partner', partner: 'mohab' });
  assert.equal(await balanceOf(BANK), 0);
  assert.equal((await boxes.removeBox(pool, { tenantId: T, method: BANK, currency: 'EGP', actor: 'tester' })).result, 'archived');
  assert.ok(!(await boxes.listBoxes(pool, { tenantId: T })).boxes.some(box => box.method === BANK), 'hidden');
  const [[kept]] = await pool.query("SELECT COUNT(*) AS n FROM box_withdrawals WHERE tenant_id = ? AND method = ?", [T, BANK]);
  assert.ok(kept.n > 0, 'its history is still there');
  await assert.rejects(boxes.removeBox(pool, { tenantId: T, method: 'أخرى', currency: 'EGP' }), { code: 'BOX_PROTECTED' });
});
