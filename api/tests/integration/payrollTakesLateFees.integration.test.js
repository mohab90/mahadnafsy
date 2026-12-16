'use strict';
/**
 * QA 43: a commission or a teaching fee recorded for a month whose run was already approved stayed waiting for good. The next run takes it,
 * once, and a run of an open month does not take an earlier open month's rows.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-late-fees-it';
let pool; let router;

async function clean() {
  for (const table of ['instructor_fees', 'payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs', 'salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function calculate(month) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler('post', '/api/admin/hr/payroll/calculate')({ params: {}, query: {}, body: { month, year: 2026, branch_id: 'branch-daqqi', skip_missing_salary: true }, headers: {}, tenantId: T, user: { uid: 'lf-hr', email: 'lf@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
const fee = (id, month) => pool.query(
  "INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, total_amount, currency, period_month, period_year, status, approved_by) VALUES (?, ?, 'lf-emp', 'lecture', 400, 'EGP', ?, 2026, 'approved', 'lf-boss')",
  [id, T, month]);
const feesOf = async month => (await calculate(month)).body.items.find(item => item.staff_id === 'lf-emp');

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  await clean();
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id)
     VALUES ('lf-emp', ?, 'موظف', 'lf@x.t', '1019811101', 'SALES', 1, '2020-01-01', '2020-01-01', 3000, 'branch-daqqi')`, [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a fee filed in a closed month is paid in the next run, once; an earlier open month keeps its own', { skip }, async () => {
  const july = await calculate(7);
  assert.equal(july.statusCode, 200, JSON.stringify(july.body));
  await pool.query("UPDATE payroll_runs SET status='APPROVED' WHERE tenant_id=? AND month=7", [T]);
  await fee('lf-late', 7);
  await calculate(8);
  const [[late]] = await pool.query("SELECT status, payroll_run_id FROM instructor_fees WHERE id='lf-late'");
  const [[aug]] = await pool.query("SELECT id FROM payroll_runs WHERE tenant_id=? AND month=8", [T]);
  assert.deepEqual([late.status, late.payroll_run_id], ['included_in_payroll', aug.id]);
  // Calculated again: the same fee, still once.
  await calculate(8);
  assert.equal((await pool.query("SELECT payroll_run_id FROM instructor_fees WHERE id='lf-late'"))[0][0].payroll_run_id, aug.id);
  // August's own open month: a fee filed for it is not taken by September.
  await fee('lf-aug', 8);
  await calculate(9);
  assert.equal((await pool.query("SELECT payroll_run_id FROM instructor_fees WHERE id='lf-aug'"))[0][0].payroll_run_id, null);
  assert.ok(await feesOf(8));
  assert.ok((await pool.query("SELECT payroll_run_id FROM instructor_fees WHERE id='lf-aug'"))[0][0].payroll_run_id);
});
