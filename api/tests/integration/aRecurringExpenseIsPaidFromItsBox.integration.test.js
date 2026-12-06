'use strict';
/**
 * 6 Dec 2026, code review: a recurring expense was posted every month with no disbursement number and from no box, so the P&L said it was paid while the boxes still held
 * the money. Now it names its box (a registered one), the monthly run numbers it like a hand-entered expense and takes it from that box, once a month; one with no box or
 * whose box is short is not posted and the administration is told once. Real MariaDB, over HTTP. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-recurring-box-it';
const BOX = 'خزنة الدقي - كاش';
let pool; let app; let admin; let run;
const today = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

async function template(body) {
  const res = await app.call('POST', '/api/admin/recurring-expenses', { session: admin, body: { category: 'RENT', frequency: 'monthly', day_of_month: Number(today.slice(8, 10)) > 28 ? 28 : Number(today.slice(8, 10)), ...body } });
  assert.equal(res.status, 200, res.text);
  return res.body.id;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('content', { 'finance.payment_methods': [BOX, 'فودافون كاش 4645'].join('||') }, { tenantId: T });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-rx-1', ?, 'عميل', '1019700091', 'DAQQI', 'branch-daqqi')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('rx-p-1', ?, 'sub-rx-1', 5000, 5000, 'EGP', 'paid', 'OTHER', ?, DATE_SUB(NOW(), INTERVAL 3 DAY), 'branch-daqqi', NOW())`, [T, BOX]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rx-admin', role: 'ADMIN', name: 'المدير' });
  run = require('../../lib/recurringExpenseRun');
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['expenses', 'recurring_expenses', 'notifications', 'payments', 'subscribers', 'journal_entries', 'financial_audit_log']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
  await app?.close(); await pool.end().catch(() => {});
});

test('a recurring expense names a registered box, and nothing else', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/recurring-expenses', { session: admin, body: { title: 'خزنة مش موجودة', amount_egp: 10, box_method: 'خزنة وهمية' } });
  assert.equal(res.status, 400, res.text);
  assert.equal(res.body.code, 'BOX_NOT_REGISTERED');
});

test('the month\'s run pays it from its box with a disbursement number, once', { skip }, async () => {
  const id = await template({ title: 'إيجار الدقي', amount_egp: 3000, box_method: BOX });
  const first = await run.postRecurringExpense({ id, tenantId: T, today });
  assert.equal(first.posted, true, JSON.stringify(first));
  const [[expense]] = await pool.query('SELECT amount, box_method, disbursement_no, expense_no, date FROM expenses WHERE id=?', [first.expenseId]);
  assert.equal(Number(expense.amount), 3000);
  assert.equal(expense.box_method, BOX);
  assert.ok(expense.disbursement_no, 'numbered in the disbursement book');
  const again = await run.postRecurringExpense({ id, tenantId: T, today });
  assert.deepEqual(again, { posted: false, reason: 'ran' });
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM expenses WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 1);
});

test('one with no box, or more than its box holds, is not posted and the administration is told once', { skip }, async () => {
  const none = await template({ title: 'نت', amount_egp: 500 });
  assert.deepEqual(await run.postRecurringExpense({ id: none, tenantId: T, today }), { posted: false, reason: 'no_box' });
  assert.deepEqual(await run.postRecurringExpense({ id: none, tenantId: T, today }), { posted: false, reason: 'no_box' });
  const big = await template({ title: 'إيجار كبير', amount_egp: 900000, box_method: BOX });
  assert.deepEqual(await run.postRecurringExpense({ id: big, tenantId: T, today }), { posted: false, reason: 'box_short' });
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM expenses WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 1, 'only the one from the test before');
  const [told] = await pool.query("SELECT message FROM notifications WHERE tenant_id=? AND title=?", [T, run.TITLE]);
  assert.equal(told.length, 2, 'once each');
  assert.ok(told.some(row => /مالوش خزنة/.test(row.message)));
  assert.ok(told.some(row => /مش مكفّي/.test(row.message)));
  const edited = await app.call('PUT', `/api/admin/recurring-expenses/${none}`, { session: admin, body: { box_method: 'فودافون كاش 4645' } });
  assert.equal(edited.status, 200, edited.text);
  const list = await app.call('GET', '/api/admin/recurring-expenses', { session: admin });
  assert.equal(list.body.find(row => row.id === none).box_method, 'فودافون كاش 4645');
});
