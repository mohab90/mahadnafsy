'use strict';
/**
 * QA 42: an employee moved from one branch to another in the middle of a month was in both branches' runs, so paid twice.
 * The second run leaves out whoever is already in another run of the same month, and names them.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-moved-branch-it';
let pool; let router;

async function clean() {
  for (const table of ['payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs', 'salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function calculate(branchId) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler('post', '/api/admin/hr/payroll/calculate')({ params: {}, query: {}, body: { month: 8, year: 2026, branch_id: branchId, skip_missing_salary: true }, headers: {}, tenantId: T, user: { uid: 'mb-hr', email: 'mb@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  await clean();
  const insert = (id, branch) => pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id)
     VALUES (?, ?, ?, ?, ?, 'SALES', 1, '2020-01-01', '2020-01-01', 3000, ?)`, [id, T, id, `${id}@x.t`, `1021${Math.floor(Math.random() * 1e6)}`, branch]);
  await insert('mb-mover', 'branch-daqqi');
  await insert('mb-stays', 'branch-tagamoa');
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('one moved to another branch after his first branch calculated the month is not paid again in the second run, and is named', { skip }, async () => {
  const first = await calculate('branch-daqqi');
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body.items.map(item => item.staff_id), ['mb-mover']);
  await pool.query("UPDATE staff SET branch_id='branch-tagamoa' WHERE id='mb-mover' AND tenant_id=?", [T]);
  const second = await calculate('branch-tagamoa');
  assert.equal(second.statusCode, 200, JSON.stringify(second.body));
  assert.deepEqual(second.body.items.map(item => item.staff_id), ['mb-stays']);
  assert.deepEqual(second.body.inAnotherRun.map(entry => [entry.id, entry.branchId]), [['mb-mover', 'branch-daqqi']]);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) n FROM payroll_items WHERE tenant_id=? AND staff_id='mb-mover'", [T]);
  assert.equal(Number(n), 1);
});

test('once the first run is cancelled, the second takes him', { skip }, async () => {
  await pool.query("UPDATE payroll_runs SET status='CANCELLED' WHERE tenant_id=? AND branch_id='branch-daqqi'", [T]);
  const again = await calculate('branch-tagamoa');
  assert.deepEqual(again.body.items.map(item => item.staff_id).sort(), ['mb-mover', 'mb-stays']);
  assert.deepEqual(again.body.inAnotherRun, []);
});
