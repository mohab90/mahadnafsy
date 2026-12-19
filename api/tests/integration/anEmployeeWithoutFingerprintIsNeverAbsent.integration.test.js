'use strict';
/**
 * 10 Dec 2026, the owner: «حازم ووليد وفاطمه عفاره بدون بصمه». An employee marked as not punching in (staff.attendance_exempt, migration 484) is passed by the
 * fingerprint import — not absent all month for having no punch — and the payroll run charges them no absence: November had Hazem at a net of 0 from a made-up
 * device number («0»). Real MariaDB, the real handlers. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-no-fingerprint-it';
let pool; let payroll;

const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(router, method, path, { params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, method, path)({
    params, query, body, headers: {}, tenantId: T, user: { uid: 'nf-owner', email: 'nf-owner@example.test' },
    staffRecord: null, isSuperAdmin: true, hrReach: { all: true }, ip: '1', get: () => undefined,
  }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payroll = require('../../routes/hr/payroll');
  for (const table of ['payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs', 'attendance_import_batches', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, biometric_user_no, attendance_exempt) VALUES
       ('nf-hazem', ?, 'حازم', 'nf1@x.t', '1019900301', 'MANAGER', 1, '2025-01-01', '2025-01-01', 11000, '0', 1),
       ('nf-mona', ?, 'منى', 'nf2@x.t', '1019900302', 'SALES', 1, '2025-01-01', '2025-01-01', 3000, '7', 0)`, [T, T]);
});
after(async () => { if (pool) await pool.end().catch(() => {}); });

test('the fingerprint import passes by an employee who does not punch in; one on the device with no punch at all is listed for HR, not written absent', { skip }, async () => {
  const { importAttendanceMonth } = require('../../lib/attendanceImport');
  const result = await importAttendanceMonth(pool, { tenantId: T, month: '2026-09', punches: [], dryRun: true, today: '2026-10-05' });
  const ids = (result.employees || []).map(row => row.staffId);
  assert.ok(!ids.includes('nf-hazem'), `the exempt employee was judged: ${ids}`);
  // 19 Dec 2026: not one punch in the sheet is not 25 absences (it set two managers\' salaries at 0): listed for HR to decide.
  assert.ok(!ids.includes('nf-mona'), `the employee with no punch at all was judged: ${ids}`);
  assert.ok(!(result.noPunchAllMonth || []).some(row => row.staffId === 'nf-hazem'), 'the exempt employee is not listed either');
});

test('the payroll run charges an exempt employee no absence even where absence rows exist, and the month sheet says why', { skip }, async () => {
  for (const day of ['2026-09-01', '2026-09-02', '2026-09-03']) {
    await pool.query("INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, source) VALUES (UUID(), ?, 'nf-hazem', ?, 'ABSENT', 'FINGERPRINT_IMPORT'), (UUID(), ?, 'nf-mona', ?, 'ABSENT', 'FINGERPRINT_IMPORT')", [T, day, T, day]);
  }
  const calc = await call(payroll, 'post', '/api/admin/hr/payroll/calculate', { body: { month: 9, year: 2026, branch_id: 'branch-all', skip_missing_salary: true } });
  assert.equal(calc.statusCode, 200, JSON.stringify(calc.body));
  const [items] = await pool.query("SELECT pi.staff_id, pi.absence_deductions, pi.absent_days FROM payroll_items pi JOIN payroll_runs pr ON pr.id=pi.payroll_run_id WHERE pr.tenant_id=? ORDER BY pi.staff_id", [T]);
  const of = id => items.find(row => row.staff_id === id);
  assert.equal(Number(of('nf-hazem').absence_deductions), 0);
  assert.equal(Number(of('nf-hazem').absent_days), 0);
  assert.ok(Number(of('nf-mona').absence_deductions) > 0, 'the employee on the device is still charged');
  const sheet = await call(payroll, 'get', '/api/admin/hr/attendance/summary', { query: { month: '9', year: '2026' } });
  const hazem = (sheet.body || []).find(row => row.id === 'nf-hazem');
  assert.equal(Number(hazem.attendance_exempt), 1);
  assert.equal(Number(hazem.absent_days), 0);
});
