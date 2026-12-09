'use strict';
/**
 * «تصنيف إلزامي في أداء الموظفين بدل «غير مصنف»» (9 Dec 2026): on live all 29 active staff had no department, so HR's screens read them as nothing. A department HR
 * made wins; whoever sits in none is counted, and named, in the one their job says (lib/staffDepartment.js). Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-departments-it';
let pool;

async function call(router, method, path) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params: {}, body: {}, query: {}, headers: {}, tenantId: T, user: { uid: 'u', email: 'a@x.test' }, isSuperAdmin: true, hrReach: { all: true }, staffRecord: { id: 'st-dp-hr', role: 'admin' }, get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await pool.query('DELETE FROM staff WHERE tenant_id=?', [T]);
  await pool.query('DELETE FROM hr_departments WHERE tenant_id=?', [T]);
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO hr_departments (id, tenant_id, name) VALUES ('dp-1', ?, 'التدريس')", [T]);
  await pool.query(`INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, department_id, joined_at) VALUES
    ('st-dp-1', ?, 'سيلز ١', 'dp1@x.test', '1019500001', 'SALES', 1, NULL, '2024-01-01'),
    ('st-dp-2', ?, 'سيلز ٢', 'dp2@x.test', '1019500002', 'SALES', 1, NULL, '2024-01-01'),
    ('st-dp-3', ?, 'ريسبشن', 'dp3@x.test', '1019500003', 'RECEPTION_DAQQI', 1, NULL, '2024-01-01'),
    ('st-dp-4', ?, 'مدرّسة', 'dp4@x.test', '1019500004', 'SUPPORT', 1, 'dp-1', '2024-01-01')`, [T, T, T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM staff WHERE tenant_id=?', [T]);
  await pool.query('DELETE FROM hr_departments WHERE tenant_id=?', [T]);
  await pool.end?.().catch(() => {});
});

test('the department count holds everyone: the one HR named, else the one the job says', { skip }, async () => {
  const res = await call(require('../../routes/hr/reports'), 'get', '/api/admin/hr/reports/department-stats');
  const count = Object.fromEntries(res.body.map(row => [row.name, Number(row.headcount)]));
  assert.deepEqual(count, { 'المبيعات': 2, 'الدقي': 1, 'التدريس': 1 });
});

test('the employee list names each one\'s department', { skip }, async () => {
  const res = await call(require('../../routes/hr/employees'), 'get', '/api/admin/hr/employees');
  const of = Object.fromEntries(res.body.map(row => [row.id, row.department_name]));
  assert.deepEqual([of['st-dp-1'], of['st-dp-3'], of['st-dp-4']], ['المبيعات', 'الدقي', 'التدريس']);
});
