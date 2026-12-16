'use strict';
/**
 * «أخرى 371K تتصنف» (9 Dec 2026): an expense of a category made in settings was posted to 5900 «مصروفات أخرى». tools/reclassify-expense-accounts.cjs moves
 * it to its account (a dry run first, which writes nothing), and deleting the expense afterwards reverses it from that account — every account ends at 0.
 * A new expense of the same category goes straight to its account. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-expreclass-it';
let pool; let finance; let setTenantSetting;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'expenses', 'tenant_chart_of_accounts', 'tenant_settings']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const balances = async () => Object.fromEntries((await pool.query(
  `SELECT l.account_code AS code, ROUND(SUM(l.debit - l.credit), 2) AS net FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
    WHERE e.tenant_id = ? GROUP BY l.account_code`, [T]))[0].map(row => [row.code, Number(row.net)]));
const tool = (...flags) => execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'reclassify-expense-accounts.cjs'), T, ...flags], { env: process.env, encoding: 'utf8', cwd: require('node:os').tmpdir() });
const expense = { id: 'exp-rc-1', tenant_id: T, amount: 650, currency: 'EGP', category: '1792925808105', description: 'فاتورة كهرباء', date: '2026-11-10' };

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  finance = require('../../lib/finance');
  ({ setTenantSetting } = require('../../lib/tenantSettings'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await setTenantSetting('sys_expense_categories', [{ key: 'other', label: 'أخرى' }, { key: '1792925808105', label: 'الكهرباء' }], { tenantId: T });
});
after(async () => { if (ENABLED) { await clean(); await pool.end?.().catch(() => {}); } });

test('an old expense in «مصروفات أخرى» is moved to its account, and deleting it reverses from there', { skip }, async () => {
  await pool.query(`INSERT INTO expenses (id, tenant_id, description, amount, currency, category, date) VALUES (?, ?, ?, ?, 'EGP', ?, ?)`,
    [expense.id, T, expense.description, expense.amount, expense.category, expense.date]);
  // Posted the old way: straight to 5900.
  await finance.postJournalEntry('expense', expense.id, expense.date, 'old', [
    { account_code: '5900', account_name: 'مصروفات أخرى', debit: 650, credit: 0 }, { account_code: '1100', account_name: 'نقدية وبنوك', debit: 0, credit: 650 },
  ], 'it', pool, T);
  assert.match(tool(), /5900 مصروفات أخرى → 5300 مرافق وخدمات: 650 EGP/);
  assert.deepEqual(await balances(), { 1100: -650, 5900: 650 }, 'the dry run writes nothing');
  tool('--apply');
  assert.deepEqual(await balances(), { 1100: -650, 5300: 650, 5900: 0 });
  assert.match(tool(), /^0 expenses to move/m, 'a second run finds nothing');
  // created_at is kept to the second, so the posting and the move can tie, or even read in the wrong order: the delete still comes out of the
  // account the entries leave the expense in, not out of whichever entry reads as newest.
  await pool.query("UPDATE journal_entries SET created_at=IF(ref_type='expense_reclass', '2026-12-01 09:59:59', '2026-12-01 10:00:00') WHERE tenant_id=?", [T]);
  await finance.postExpenseJournal({ ...expense, amount_egp: 650 }, -1, 'it', pool, T);
  assert.deepEqual(await balances(), { 1100: 0, 5300: 0, 5900: 0 }, 'the delete comes out of the account the expense is in now');
});

test('a new expense of a settings-made category is posted straight to its account', { skip }, async () => {
  await pool.query(`INSERT INTO expenses (id, tenant_id, description, amount, currency, category, date) VALUES ('exp-rc-2', ?, 'كهرباء ديسمبر', 400, 'EGP', ?, '2026-12-05')`, [T, expense.category]);
  await finance.postExpenseJournal({ ...expense, id: 'exp-rc-2', amount: 400, date: '2026-12-05' }, 1, 'it', pool, T);
  assert.equal((await balances())['5300'], 400);
});
