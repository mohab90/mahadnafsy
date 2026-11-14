'use strict';
/**
 * Review of 15 Nov 2026, finding 3: a salary structure keeps «بدلات أخرى» in other_allowances_json (the salary route stores whatever it is given) and payroll never
 * read it — the allowance was typed, approved, and never paid. Payroll now adds each named allowance to the payslip's «other» allowance (pro-rated like the fixed ones),
 * in the shapes the column can hold (a name → amount object, or a list of { name, amount }); a figure that is not a positive number is not paid, and the salary route
 * refuses a shape it cannot read. Real MariaDB, the real handlers. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-other-allowances-it';
const MONTH = 9; const YEAR = 2026;
let pool; let payroll; let attendance;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'audit_events', 'payroll_items', 'payroll_runs', 'payroll_period_locks', 'salary_structures', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(router, method, path, { actor = 'oa-hr', body = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, method, path)({ params: {}, query: {}, body, headers: {}, tenantId: T, user: { uid: actor, email: `${actor}@example.test` }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
const structure = (id, staff, extra) => pool.query(
  `INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed,
     deduction_social_insurance, deduction_tax, other_allowances_json, currency, status, effective_from) VALUES (?, ?, ?, 3000, 0, 0, 0, 100, 0, 0, ?, 'EGP', 'APPROVED', '2026-01-01')`,
  [id, T, staff, extra === null ? null : JSON.stringify(extra)]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payroll = require('../../routes/hr/payroll');
  attendance = require('../../routes/hr/attendance');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date) VALUES
       ('oa-obj', ?, 'أ', 'oa1@x.t', '1019400001', 'SALES', 1, '2025-01-01', '2025-01-01'),
       ('oa-list', ?, 'ب', 'oa2@x.t', '1019400002', 'SALES', 1, '2025-01-01', '2025-01-01'),
       ('oa-junk', ?, 'ج', 'oa3@x.t', '1019400003', 'SALES', 1, '2025-01-01', '2025-01-01'),
       ('oa-none', ?, 'د', 'oa4@x.t', '1019400004', 'SALES', 1, '2025-01-01', '2025-01-01')`, [T, T, T, T]);
  await structure('oa-s1', 'oa-obj', { 'بدل لبس': 250, 'بدل نظافة': '150' });
  await structure('oa-s2', 'oa-list', [{ name: 'بدل لبس', amount: 250 }, { name: 'بدل نظافة', value: 150 }]);
  await structure('oa-s3', 'oa-junk', { 'سالب': -500, 'نص': 'كتير', 'فاضي': null, 'بدل صح': 80 });
  await structure('oa-s4', 'oa-none', null);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the allowances named on an approved structure are paid on the payslip, in either shape; a bad figure is not paid', { skip }, async () => {
  const run = await call(payroll, 'post', '/api/admin/hr/payroll/calculate', { body: { month: MONTH, year: YEAR } });
  assert.equal(run.statusCode, 200, JSON.stringify(run.body));
  const line = id => run.body.items.find(item => item.staff_id === id);
  // 3,000 basic + 100 fixed «other» + the named allowances.
  assert.equal(line('oa-obj').total_allowances, 500, '100 + 250 + 150');
  assert.equal(line('oa-obj').net_salary, 3500);
  assert.equal(line('oa-list').total_allowances, 500);
  assert.equal(line('oa-list').net_salary, 3500);
  assert.equal(line('oa-junk').total_allowances, 180, 'only the 80 that is a positive number, with the 100 fixed');
  assert.equal(line('oa-none').total_allowances, 100, 'no list, nothing added');
  assert.equal((typeof line('oa-obj').allowances_json === 'string' ? JSON.parse(line('oa-obj').allowances_json) : line('oa-obj').allowances_json).other, 500, 'the payslip\'s «other» carries the fixed 100 and the named 400');
});

test('a structure whose list cannot be read is refused when it is saved', { skip }, async () => {
  const save = other => call(attendance, 'post', '/api/admin/hr/salary', { body: { staff_id: 'oa-none', base_salary: 3000, effective_from: '2099-01-01', other_allowances_json: other } });
  assert.equal((await save('كتير')).statusCode, 400);
  assert.equal((await save({ 'بدل': 'abc' })).statusCode, 400);
  assert.equal((await save([5])).statusCode, 400);
  assert.equal((await save({ 'بدل': 120 })).statusCode, 200);
});
