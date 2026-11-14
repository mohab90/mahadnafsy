'use strict';
/**
 * 14 Nov 2026, the owner: «أنا بحسبها بإيدي تطلع غير اللي أنت حاسبها». The month sheet showed the basic salary typed on the employee's file (staff.base_salary) while the payroll run
 * prices the month at the approved salary structure that covers it (the file's figure counts only when no structure does): a raise typed on the file under an older approved
 * structure showed on the sheet and was not paid, and an employee paid by a structure alone was shown with no salary. The sheet now shows the salary the run will use, says where
 * it comes from, and names the file's figure when it differs.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-sheet-salary-it';
let pool; let router;

async function clean() {
  for (const table of ['payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs', 'salary_structures', 'staff']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, { body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(method, path)({ params: {}, query, body, headers: {}, tenantId: T, user: { uid: 'sheet-hr', email: 'sheet-hr@example.test' }, staffRecord: null, isSuperAdmin: true, hrReach: { all: true }, ip: '1', get: () => undefined }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  await clean();
  const insert = (id, fileSalary) => pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id)
     VALUES (?, ?, ?, ?, ?, 'SALES', 1, '2020-01-01', '2020-01-01', ?, 'branch-daqqi')`, [id, T, id, `${id}@x.t`, `1019${Math.floor(Math.random() * 1e6)}`, fileSalary]);
  await insert('ss-raise', 6000);
  await insert('ss-structure-only', null);
  await insert('ss-file-only', 4000);
  await insert('ss-same', 5000);
  const structure = (id, staff, amount) => pool.query(
    "INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, currency, status, effective_from) VALUES (?, ?, ?, ?, 'EGP', 'APPROVED', '2020-01-01')", [id, T, staff, amount]);
  await structure('st-raise', 'ss-raise', 5000);
  await structure('st-only', 'ss-structure-only', 7000);
  await structure('st-same', 'ss-same', 5000);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the sheet shows the salary the run will pay, where it comes from, and the file\'s figure when it differs', { skip }, async () => {
  const sheet = await call('get', '/api/admin/hr/attendance/summary', { query: { month: '9', year: '2026' } });
  assert.equal(sheet.statusCode, 200, JSON.stringify(sheet.body));
  const row = id => sheet.body.find(entry => entry.id === id);
  assert.equal(row('ss-raise').base_salary, 5000, 'the approved structure is what is paid, not the 6,000 typed on the file');
  assert.equal(row('ss-raise').salary_source, 'salary_structure');
  assert.equal(row('ss-raise').file_base_salary, 6000, 'the file\'s figure is named so the difference is seen');
  assert.equal(row('ss-structure-only').base_salary, 7000, 'a salary that exists only as an approved structure is a salary');
  assert.equal(row('ss-structure-only').file_base_salary, null);
  assert.equal(row('ss-file-only').base_salary, 4000);
  assert.equal(row('ss-file-only').salary_source, 'staff_file');
  assert.equal(row('ss-same').file_base_salary, null, 'nothing to say when the two agree');
  const run = await call('post', '/api/admin/hr/payroll/calculate', { body: { month: 9, year: 2026 } });
  assert.equal(run.statusCode, 200, JSON.stringify(run.body));
  for (const entry of sheet.body) assert.equal(run.body.items.find(item => item.staff_id === entry.id).base_salary, entry.base_salary, `${entry.id}: the sheet's basic salary is the run's`);
});
