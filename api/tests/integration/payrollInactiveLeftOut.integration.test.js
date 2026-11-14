'use strict';
/**
 * 14 Nov 2026, illogical states in HR pay: someone switched to inactive without a leaving date (the staff toggle, not the offboarding flow) is outside the month's run — the run only
 * takes the active and those who left during the month — yet he may have worked days in it. Nothing said so: his month's pay simply never appeared. The calculation now names every
 * inactive employee who has attendance, an approved bonus or an approved teaching fee in the month and is not in the run, so HR sets his leaving date (or reactivates him) and calculates again.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-inactive-left-out-it';
let pool; let router;

async function clean() {
  for (const table of ['payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs', 'employee_bonuses', 'salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function calculate(month, year) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler('post', '/api/admin/hr/payroll/calculate')({ params: {}, query: {}, body: { month, year, skip_missing_salary: true }, headers: {}, tenantId: T, user: { uid: 'il-hr', email: 'il@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  await clean();
  const insert = (id, active, termination) => pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, termination_date, base_salary, branch_id)
     VALUES (?, ?, ?, ?, ?, 'SALES', ?, '2020-01-01', '2020-01-01', ?, 3000, 'branch-daqqi')`, [id, T, id, `${id}@x.t`, `1020${Math.floor(Math.random() * 1e6)}`, active, termination]);
  await insert('il-active', 1, null);
  await insert('il-quiet', 0, null);
  await insert('il-worked', 0, null);
  await insert('il-left-in-month', 0, '2026-08-10');
  await pool.query("INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, source) VALUES (UUID(), ?, 'il-worked', '2026-08-04', 'PRESENT', 'MANUAL_ENTRY')", [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('an inactive employee with no leaving date who worked in the month is named, one with nothing in the month is not, one with a leaving date is simply in the run', { skip }, async () => {
  const run = await calculate(8, 2026);
  assert.equal(run.statusCode, 200, JSON.stringify(run.body));
  assert.deepEqual(run.body.items.map(item => item.staff_id).sort(), ['il-active', 'il-left-in-month']);
  assert.deepEqual(run.body.inactiveWithActivity.map(entry => [entry.staffId, entry.days]), [['il-worked', 1]]);
});
