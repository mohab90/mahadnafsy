'use strict';
/** Review of 15 Nov 2026: PUT /hr/payroll/:id/status allowed CANCELLED → CALCULATED, bringing back the old payslips after their fees and commissions were handed back (so the same fee could be paid twice). A cancelled month is calculated again instead. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-reopen-it';
let pool; let payroll;
const handler = (path, method) => payroll.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, params, body, actor) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(path, method)({ params, query: {}, body, headers: {}, tenantId: T, user: { uid: actor, email: `${actor}@example.test` }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payroll = require('../../routes/hr/payroll');
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id) VALUES ('ro-a', ?, 'أ', 'ro@x.t', '1019600001', 'SALES', 1, '2025-01-01', '2025-01-01', 3000, 'branch-daqqi')", [T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payroll_items', 'payroll_runs', 'payroll_period_locks', 'financial_audit_log', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.end();
});
test('a cancelled run cannot be set back to calculated; it is calculated again', { skip }, async () => {
  const run = await call('post', '/api/admin/hr/payroll/calculate', {}, { month: 8, year: 2026 }, 'ro-calc');
  assert.equal(run.statusCode, 200, JSON.stringify(run.body));
  const id = run.body.run.id;
  assert.equal((await call('put', '/api/admin/hr/payroll/:runId/status', { runId: id }, { status: 'CANCELLED' }, 'ro-x')).statusCode, 200);
  const back = await call('put', '/api/admin/hr/payroll/:runId/status', { runId: id }, { status: 'CALCULATED' }, 'ro-x');
  assert.equal(back.statusCode, 409, JSON.stringify(back.body));
  assert.equal((await call('post', '/api/admin/hr/payroll/calculate', {}, { month: 8, year: 2026 }, 'ro-calc')).statusCode, 200);
});
