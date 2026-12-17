'use strict';
/**
 * «مصروفات من غير خزنة» (16 Nov 2026). Real MariaDB, the real handlers and library.
 *  - a NEW expense must name a box (the form's server refuses without one: EXPENSE_BOX_REQUIRED);
 *  - the list shows only the expenses with no box, and filters by date, branch and category;
 *  - giving a box to old expenses takes them out of that box from their OWN day: the balance drops by their sum and the statement shows each one on its date;
 *  - an expense dated before the box's last count changes nothing in today's balance (the count already holds it);
 *  - a box that does not hold the expense's currency is refused for those rows; a second run assigns nothing (they already have a box).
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
const T = 'tenant-nobox-it';
const CASH = 'خزنة الدقي - كاش';
const BANK = 'تحويل بنكي';
const day = offset => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
let pool; let assign; let boxes; let expensesRouter;
const OWNER = { user: { uid: 'u-nobox', email: 'nobox-owner@example.test' }, isSuperAdmin: true };

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'expenses', 'box_balance_events', 'box_balances', 'box_aliases', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const addExpense = (id, { date, amount = 100, currency = 'EGP', branch = 'branch-daqqi', category = 'OTHER' }) => pool.query(
  `INSERT INTO expenses (id, tenant_id, branch_id, date, description, amount, currency, fx_rate_to_egp, amount_egp, category, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NOW())`, [id, T, branch, date, `مصروف ${id}`, amount, currency, amount, category]);
const balance = async () => (await boxes.currentBalances(pool, { tenantId: T })).get(`${CASH}|EGP`)?.balance ?? 0;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  assign = require('../../lib/expenseBoxAssignment');
  boxes = require('../../lib/boxBalances');
  expensesRouter = require('../../routes/admin-operations');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    "INSERT INTO tenant_settings (id, tenant_id, section, config_json) VALUES (UUID(), ?, 'content', ?) ON DUPLICATE KEY UPDATE config_json = VALUES(config_json)",
    [T, JSON.stringify({ 'finance.payment_methods': [CASH, BANK].join('||') })]);
  // The box was counted 1,000 twenty days ago.
  await boxes.setBoxBalance(pool, { tenantId: T, method: CASH, currency: 'EGP', amount: 1000, actor: 'tester', note: 'جرد الخزنة قبل الاختبار' });
  await pool.query('UPDATE box_balances SET baseline_at = DATE_SUB(NOW(), INTERVAL 20 DAY) WHERE tenant_id = ? AND method = ?', [T, CASH]);
  await addExpense('nb-1', { date: day(10), amount: 100 });
  await addExpense('nb-2', { date: day(5), amount: 50 });
  await addExpense('nb-3', { date: day(1), amount: 25, category: 'RENT' });
  await addExpense('nb-4', { date: day(3), amount: 70, branch: 'branch-tagamoa' });
  await addExpense('nb-sar', { date: day(2), amount: 40, currency: 'SAR' });
  await addExpense('nb-old', { date: day(30), amount: 999 }); // before the count
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a new expense must name a box', { skip }, async () => {
  const layer = expensesRouter.stack.find(item => item.route?.path === '/api/admin/expenses' && item.route.methods.post);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; }, setHeader() {} };
  const req = { params: {}, body: { description: 'فاتورة', amount: 10, currency: 'EGP', category: 'OTHER', date: day(0), branchType: 'DAQQI' }, query: {}, headers: {}, tenantId: T, ip: '127.0.0.1', get: () => undefined, ...OWNER };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'EXPENSE_BOX_REQUIRED');
});

test('the list shows only expenses with no box and filters by date, branch and category', { skip }, async () => {
  const all = await assign.listUnboxed(T, {});
  assert.equal(all.count, 6);
  assert.deepEqual(all.totals.map(item => [item.currency, item.count, item.total]).sort(), [['EGP', 5, 1244], ['SAR', 1, 40]]);
  assert.equal((await assign.listUnboxed(T, { branch: 'TAGAMOA' })).count, 1);
  assert.equal((await assign.listUnboxed(T, { category: 'RENT' })).rows[0].id, 'nb-3');
  assert.deepEqual((await assign.listUnboxed(T, { from: day(6), to: day(2) })).rows.map(row => row.id).sort(), ['nb-2', 'nb-4', 'nb-sar']);
  assert.equal((await assign.listUnboxed(T, {})).rows[0].categoryCode !== undefined, true);
});

test('a box given to old expenses takes them out of it from their own day; the statement shows each on its date', { skip }, async () => {
  assert.equal(await balance(), 1000);
  const done = await assign.assignBox(T, { ids: ['nb-1', 'nb-2', 'nb-sar'], box: CASH, actor: 'tester' });
  // the pound ones go in; the riyal one is refused by a pound box
  assert.equal(done.assigned, 2);
  assert.deepEqual(done.skipped, [{ currency: 'SAR', count: 1 }]);
  assert.deepEqual(done.balances, [{ currency: 'EGP', before: 1000, after: 850 }]);
  assert.equal(await balance(), 850);
  const statement = await boxes.boxStatement(pool, { tenantId: T, method: CASH, currency: 'EGP' });
  const lines = statement.rows.filter(row => row.kind === 'expense');
  const localDay = at => new Date(at).toLocaleDateString('sv-SE');
  assert.deepEqual(lines.map(row => [localDay(row.at), row.amount]).sort(), [[day(10), -100], [day(5), -50]].sort());
  assert.equal(statement.addsUp, true);
  assert.equal(statement.balance, 850);
});

test('by filter: «all that match» is assigned; an expense from before the box was counted changes nothing today; a second run assigns nothing', { skip }, async () => {
  const done = await assign.assignBox(T, { all: true, filters: { category: 'RENT' }, box: CASH });
  assert.equal(done.assigned, 1);
  assert.equal(await balance(), 825);
  const old = await assign.assignBox(T, { ids: ['nb-old'], box: CASH });
  assert.equal(old.assigned, 1);
  assert.equal(await balance(), 825, 'dated before the count: already inside it');
  const again = await assign.assignBox(T, { ids: ['nb-1', 'nb-2', 'nb-3'], box: CASH });
  assert.equal(again.assigned, 0);
  await assert.rejects(() => assign.assignBox(T, { ids: [], box: CASH }), /مصروف واحد/);
  await assert.rejects(() => assign.assignBox(T, { ids: ['nb-4'], box: '' }), /الخزنة/);
  assert.equal((await assign.listUnboxed(T, {})).count, 2);
});

test('the last day of the filter is included whole (expense dates carry a time of day)', { skip }, async () => {
  await pool.query(
    `INSERT INTO expenses (id, tenant_id, branch_id, date, description, amount, currency, fx_rate_to_egp, amount_egp, category, created_at)
     VALUES ('nb-time', ?, 'branch-daqqi', ?, 'مصروف آخر النهار', 5, 'EGP', 1, 5, 'OTHER', NOW())`, [T, `${day(4)} 15:30:00`]);
  assert.deepEqual((await assign.listUnboxed(T, { from: day(4), to: day(4) })).rows.map(row => row.id), ['nb-time']);
});
