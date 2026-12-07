'use strict';
/**
 * 7 Dec 2026, the owner: «ليه اي حد مفتوح له نظام الموارد البشرية بيشوف المرتبات واعدادات الموارد دي خاصه بالادارة فقط ومدير الموارد البشرية». On a real MariaDB:
 * someone who only views HR (view_hr) reads the people, their attendance days and their file, without a pound of anyone's pay — the payroll, the salaries,
 * the bonus plan, the HR settings, the lecturers' pay, the advances, the leave cash-out are refused, and the staff list carries no salary but their own.
 * The HR manager (manage_hr) and the administration read all of it. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-hr-pay-it';
let pool;

const VIEWER = { id: 'st-hp-viewer', name: 'موظفة HR', role: 'HR', permissions_json: '["view_hr","view_staff"]', tenant_id: T };
const HR_MANAGER = { id: 'st-hp-manager', name: 'مدير HR', role: 'HR', permissions_json: '["view_hr","manage_hr","view_staff"]', tenant_id: T };

async function call(router, method, path, { staff, query = {}, params = {} }) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body: {}, query, headers: {}, tenantId: T, user: { uid: staff.id, email: `${staff.id}@example.test` }, staffRecord: staff, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

const PAY_READS = [
  ['routes/hr/payroll', '/api/admin/hr/payroll'],
  ['routes/hr/staff-file', '/api/admin/hr/staff-basics'],
  ['routes/hr/staff-file', '/api/admin/hr/staff/:staffId/pay', { staffId: 'st-hp-sales' }],
  ['routes/hr/bonuses', '/api/admin/hr/bonus-plan'],
  ['routes/hr/bonuses', '/api/admin/hr/monthly-bonuses'],
  ['routes/hr/attendance', '/api/admin/hr/policies'],
  ['routes/hr/compensation', '/api/admin/hr/instructor-pay'],
  ['routes/hr/compensation', '/api/admin/hr/compensation/pending'],
  ['routes/hr/compensation', '/api/admin/hr/employees/:staffId/bonuses', { staffId: 'st-hp-sales' }],
  ['routes/hr/records', '/api/admin/hr/advances'],
  ['routes/hr/leave-encashment', '/api/admin/hr/leave-encashment'],
  ['routes/hr/reports', '/api/admin/hr/reports/payroll-trend'],
  ['routes/hr/reports', '/api/admin/hr/reports/summary'],
];

async function clean() {
  for (const table of ['salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, base_salary, commission_rate, branch_id, permissions_json) VALUES
       (?, ?, 'موظفة HR', 'hp-viewer@example.test', '1012340901', 'HR', 1, '2024-01-01', 6000, 0, 'branch-all', ?),
       (?, ?, 'مدير HR', 'hp-manager@example.test', '1012340902', 'HR', 1, '2024-01-01', 9000, 0, 'branch-all', ?),
       ('st-hp-sales', ?, 'سيلز', 'hp-sales@example.test', '1012340903', 'SALES', 1, '2024-01-01', 5000, 3, 'branch-online', NULL)`,
    [VIEWER.id, T, VIEWER.permissions_json, HR_MANAGER.id, T, HR_MANAGER.permissions_json, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('someone who only views HR is refused every pay and HR-settings read; the HR manager reads them', { skip }, async () => {
  for (const [file, path, params] of PAY_READS) {
    const router = require(`../../${file}`);
    const viewer = await call(router, 'get', path, { staff: VIEWER, params: params || {}, query: { month: '12', year: '2026' } });
    assert.equal(viewer.statusCode, 403, `${path} refused to view_hr alone (${JSON.stringify(viewer.body)})`);
    const manager = await call(router, 'get', path, { staff: HR_MANAGER, params: params || {}, query: { month: '12', year: '2026' } });
    assert.notEqual(manager.statusCode, 403, `${path} open to the HR manager (${JSON.stringify(manager.body)})`);
  }
});

test('the month sheet and the employee file show the viewer the days, not the money', { skip }, async () => {
  const payroll = require('../../routes/hr/payroll');
  const sheet = await call(payroll, 'get', '/api/admin/hr/attendance/summary', { staff: VIEWER, query: { month: '12', year: '2026' } });
  assert.equal(sheet.statusCode, 200, JSON.stringify(sheet.body));
  const sales = sheet.body.find(row => row.id === 'st-hp-sales');
  assert.ok(sales, 'the people are there');
  assert.equal(sales.base_salary, null, 'no salary');
  assert.equal(sales.bonuses, null, 'no bonus figures');
  const full = await call(payroll, 'get', '/api/admin/hr/attendance/summary', { staff: HR_MANAGER, query: { month: '12', year: '2026' } });
  assert.equal(full.body.find(row => row.id === 'st-hp-sales').base_salary, 5000, 'the HR manager sees it');

  const employees = require('../../routes/hr/employees');
  const file = await call(employees, 'get', '/api/admin/hr/employees/:id', { staff: VIEWER, params: { id: 'st-hp-sales' } });
  assert.equal(file.statusCode, 200, JSON.stringify(file.body));
  assert.equal(file.body.staff.commission_rate, null);
  assert.equal(file.body.salary, null);
  assert.deepEqual(file.body.commission.history, []);
  const list = await call(employees, 'get', '/api/admin/hr/employees', { staff: VIEWER });
  assert.equal(list.body.find(row => row.id === 'st-hp-sales').commission_rate, null);
});

test('the staff list carries a salary only to the administration, the HR manager, and the employee themself', { skip }, async () => {
  const staff = require('../../routes/staff');
  const viewer = await call(staff, 'get', '/api/admin/staff', { staff: VIEWER });
  assert.equal(viewer.statusCode, 200, JSON.stringify(viewer.body));
  const rows = Array.isArray(viewer.body) ? viewer.body : viewer.body.staff || viewer.body.rows || [];
  const sales = rows.find(row => row.id === 'st-hp-sales');
  assert.ok(sales);
  assert.equal(sales.salary, undefined, 'no one else\'s salary');
  assert.equal(sales.commissionRate, null);
  assert.notEqual(rows.find(row => row.id === VIEWER.id).salary, undefined, 'their own');
  const manager = await call(staff, 'get', '/api/admin/staff', { staff: HR_MANAGER });
  const managerRows = Array.isArray(manager.body) ? manager.body : manager.body.staff || manager.body.rows || [];
  assert.notEqual(managerRows.find(row => row.id === 'st-hp-sales').salary, undefined);
  assert.equal(Number(managerRows.find(row => row.id === 'st-hp-sales').commissionRate), 3);
});
