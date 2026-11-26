'use strict';
/**
 * 23 Nov 2026, the owner: the Dokki manager lost the expenses page and «إضافة مصروف» when «حسابات الفرع» replaced the accounts. They are back inside it: the branch's list (with
 * the date and category filters and the totals), adding and editing an expense, paid ONLY from the branch's own cash or visa box, and never another branch's or the company's.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-branch-expenses-it';
let pool; let app; let dokki; let tagamoa; let admin;

const spend = (id, branchId, amount, box, days = 0) => pool.query(
  `INSERT INTO expenses (id, tenant_id, category, description, amount, currency, amount_egp, date, branch_id, box_method)
   VALUES (?, ?, 'RENT', ?, ?, 'EGP', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY), ?, ?)`, [id, T, `مصروف ${id}`, amount, amount, days, branchId, box]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await spend('exp-be-d1', 'branch-daqqi', 150, 'خزنة الدقي - كاش');
  await spend('exp-be-d2', 'branch-daqqi', 80, 'فيزا الدقي', 40);
  await spend('exp-be-t1', 'branch-tagamoa', 60, 'كاش التجمع');
  await spend('exp-be-o1', 'branch-online-egypt', 999, 'كاش');
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-be-d', ?, 'عميلة', '01077700011', 'sub-be-d@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, is_installment, date, branch, branch_id)
     VALUES ('pay-be-1', ?, 'sub-be-d', 5000, 'EGP', 5000, 'COURSE', 'خزنة الدقي - كاش', 'paid', 0, UTC_TIMESTAMP(), 'DAQQI', 'branch-daqqi')`, [T]);
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-be-dokki', role: 'DAQQI_MANAGER', name: 'مديرة الدقي', branchId: 'branch-daqqi' });
  tagamoa = await signInStaff(pool, app, { tenantId: T, id: 'st-be-tag', role: 'TAGAMOA_MANAGER', name: 'مدير التجمع', branchId: 'branch-tagamoa' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-be-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const call = (session, method, path, body) => app.call(method, path, { session, body });
const today = () => new Date().toISOString().slice(0, 10);
const expense = (extra = {}) => ({ date: today(), description: 'فاتورة كهرباء', amount: 40, currency: 'EGP', category: 'أخرى', boxMethod: 'خزنة الدقي - كاش', branchType: 'DAQQI', ...extra });

test('the Dokki manager lists his branch\'s expenses with the totals, filtered by date and category, and never another branch\'s', { skip }, async () => {
  const res = await call(dokki, 'GET', '/api/admin/expenses/page');
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.rows.map(row => row.id).sort(), ['exp-be-d1', 'exp-be-d2']);
  assert.equal(res.body.total, 2);
  assert.equal(res.body.filteredTotals.find(item => item.currency === 'EGP').amount, 230);
  const recent = await call(dokki, 'GET', `/api/admin/expenses/page?from=${today()}&to=${today()}`);
  assert.deepEqual(recent.body.rows.map(row => row.id), ['exp-be-d1'], 'the date filter');
  assert.equal((await call(dokki, 'GET', '/api/admin/expenses/page?branch=TAGAMOA')).status, 403, 'the other branch is refused');
  assert.equal((await call(dokki, 'GET', '/api/admin/expenses/page?branch=ONLINE_EGYPT')).status, 403, 'the company\'s books are refused');
  assert.equal((await call(dokki, 'GET', '/api/admin/expense-categories')).status, 200);
  const tag = await call(tagamoa, 'GET', '/api/admin/expenses/page');
  assert.deepEqual(tag.body.rows.map(row => row.id), ['exp-be-t1']);
});

test('the box list of a branch manager is his branch\'s own cash and visa boxes in pounds', { skip }, async () => {
  const res = await call(dokki, 'GET', '/api/admin/finance/box-options');
  assert.equal(res.status, 200, res.text);
  assert.ok(res.body.length > 0);
  for (const box of res.body) { assert.equal(box.currency, 'EGP'); assert.match(box.method, /الدقي/); assert.equal(box.balance, null, 'no balances in the list'); }
  const all = await call(admin, 'GET', '/api/admin/finance/box-options');
  assert.ok(all.body.length >= res.body.length);
});

test('the Dokki manager adds an expense from his cash box; it is his branch\'s, counted in the month, and he can edit it', { skip }, async () => {
  const before = (await call(dokki, 'GET', '/api/admin/branch-books/summary')).body;
  const add = await call(dokki, 'POST', '/api/admin/expenses', expense());
  assert.equal(add.status, 200, add.text);
  const [[row]] = await pool.query('SELECT branch_id, box_method FROM expenses WHERE id = ?', [add.body.id]);
  assert.equal(row.branch_id, 'branch-daqqi');
  assert.equal(row.box_method, 'خزنة الدقي - كاش');
  const after = (await call(dokki, 'GET', '/api/admin/branch-books/summary')).body;
  assert.equal(after.expenses.total - before.expenses.total, 40, 'the month summary counts it');
  assert.equal(before.boxes.cash.balance - after.boxes.cash.balance, 40, 'the cash box fell by it');
  const edit = await call(dokki, 'PATCH', `/api/admin/expenses/${add.body.id}`, expense({ amount: 55 }));
  assert.equal(edit.status, 200, edit.text);
  const [[edited]] = await pool.query('SELECT amount FROM expenses WHERE id = ?', [add.body.id]);
  assert.equal(Number(edited.amount), 55);
});

test('a branch manager cannot pay from another branch\'s box, a company box or a foreign currency, nor add to another branch', { skip }, async () => {
  for (const body of [
    expense({ boxMethod: 'كاش التجمع' }),
    expense({ boxMethod: 'فودافون كاش' }),
    expense({ boxMethod: 'انستا باي' }),
    expense({ boxMethod: 'خزنة الدقي - كاش', currency: 'SAR' }),
  ]) {
    const res = await call(dokki, 'POST', '/api/admin/expenses', body);
    assert.equal(res.status, 403, `${body.boxMethod} ${body.currency}: ${res.text}`);
    assert.match(res.body.error, /خزنة فرعك/);
  }
  const otherBranch = await call(dokki, 'POST', '/api/admin/expenses', expense({ branchType: 'TAGAMOA' }));
  assert.equal(otherBranch.status, 403, otherBranch.text);
  const [[count]] = await pool.query("SELECT COUNT(*) AS n FROM expenses WHERE tenant_id = ? AND description = 'فاتورة كهرباء'", [T]);
  assert.equal(Number(count.n), 1, 'only the one valid expense was written');
  const foreign = await call(dokki, 'PATCH', '/api/admin/expenses/exp-be-t1', expense({ boxMethod: 'خزنة الدقي - كاش' }));
  assert.equal(foreign.status, 403, 'another branch\'s expense cannot be edited');
});

test('the owner\'s accounts still pay an expense from any box', { skip }, async () => {
  // Filed under Dokki: the Tagamoa branch is stopped and takes no new expense (26 Nov 2026) — the box is still any box.
  const res = await call(admin, 'POST', '/api/admin/expenses', expense({ boxMethod: 'كاش التجمع', branchType: 'DAQQI', description: 'من المدير', force: true, forceReason: 'اختبار' }));
  assert.equal(res.status, 200, res.text);
  const stopped = await call(admin, 'POST', '/api/admin/expenses', expense({ boxMethod: 'كاش التجمع', branchType: 'TAGAMOA', description: 'على فرع واقف', force: true, forceReason: 'اختبار' }));
  assert.equal(stopped.status, 400, stopped.text);
});
