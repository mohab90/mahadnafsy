'use strict';
/**
 * 10 Dec 2026, the owner: «محتاج في الموارد البشرية يبقي في تاب او صفحه للمحاضرين بحساب محاضرتهم الشهري وحساب الاستشارات الخاص بيهم وحساب التدوير بتاعهم وكل ما
 * يخص المحاضرين في تاب لوحدها مش مع الموظفين في نفس تاب المرتبات». On a real MariaDB, through the real handlers and their permission gates:
 *   - the lecturers' tab (GET /api/admin/hr/instructor-pay) gives each lecturer's month by kind — lectures, consultations, rotation, hand-typed amounts — with the
 *     total and the status, every figure the sum of the instructor_fees rows behind it;
 *   - a lecturer with no salary is not in the employees' month sheet nor in the payroll run (it used to list them as «no basic salary»), while a lecturer with a
 *     salary and an employee who also teaches stay, their approved fees in their payslip as before, and shown in the tab as «in the payroll run»;
 *   - no money moves: the run pays what it paid, the fees keep their amounts;
 *   - a rotation bonus recorded by hand for a client and course is recorded once;
 *   - someone who only views HR is refused the tab.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-lecturers-tab-it';
let pool;

const VIEWER = { id: 'lt-viewer', name: 'موظفة HR', role: 'HR', permissions_json: '["view_hr","view_staff"]', tenant_id: T };
const HR_MANAGER = { id: 'lt-hrm', name: 'مدير HR', role: 'HR', permissions_json: '["view_hr","manage_hr","view_staff"]', tenant_id: T };

async function call(router, method, path, { staff = HR_MANAGER, query = {}, params = {}, body = {} } = {}) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query, headers: {}, tenantId: T, user: { uid: staff.id, email: `${staff.id}@example.test` }, staffRecord: staff, isSuperAdmin: false, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

const TABLES = ['instructor_fees', 'instructor_rates', 'payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs', 'salary_structures', 'courses', 'staff', 'subscribers'];
const feeSum = async (where = '1=1') => {
  const [[row]] = await pool.query(`SELECT COALESCE(SUM(total_amount), 0) AS total FROM instructor_fees WHERE tenant_id=? AND ${where}`, [T]);
  return Number(row.total);
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  for (const table of TABLES) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id, permissions_json) VALUES
       ('lt-viewer', ?, 'موظفة HR', 'lt1@x.t', '1019910001', 'HR', 1, '2024-01-01', '2024-01-01', 6000, 'branch-all', ?),
       ('lt-hrm', ?, 'مدير HR', 'lt2@x.t', '1019910002', 'HR', 1, '2024-01-01', '2024-01-01', 9000, 'branch-all', ?),
       ('lt-emp', ?, 'سيلز', 'lt3@x.t', '1019910003', 'SALES', 1, '2024-01-01', '2024-01-01', 5000, 'branch-all', NULL),
       ('lt-lect', ?, 'د. محاضرة بس', 'lt4@x.t', '1019910004', 'INSTRUCTOR', 1, '2024-01-01', '2024-01-01', NULL, 'branch-all', NULL),
       ('lt-teach', ?, 'مدير بيدرّس', 'lt5@x.t', '1019910005', 'MANAGER', 1, '2024-01-01', '2024-01-01', 8000, 'branch-all', NULL),
       ('lt-sal-lect', ?, 'د. محاضر بمرتب', 'lt6@x.t', '1019910006', 'INSTRUCTOR', 1, '2024-01-01', '2024-01-01', 4000, 'branch-all', NULL)`,
    [T, VIEWER.permissions_json, T, HR_MANAGER.permissions_json, T, T, T, T]);
  await pool.query(
    `INSERT INTO instructor_rates (id, tenant_id, staff_id, pay_basis, lecture_rate_per_hour, training_rate_per_hour, lecture_hours, consultation_rate_type, consultation_rate_value, retention_bonus_type, retention_bonus_value, currency) VALUES
       (UUID(), ?, 'lt-lect', 'per_hour', 150, 165, 2, 'per_session', 250, 'fixed', 100, 'EGP'),
       (UUID(), ?, 'lt-teach', 'per_lecture', NULL, NULL, NULL, 'per_session', 0, NULL, NULL, 'EGP')`, [T, T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type) VALUES ('lt-course', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED')", [T]);
  const fee = (staffId, type, status, amount, extra = {}) => pool.query(
    `INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, status, total_amount, fixed_amount, hours, rate_per_hour, currency, period_month, period_year, lecture_date, source_key, source_payment_id, note)
     VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, 'EGP', 9, 2026, ?, ?, ?, ?)`,
    [T, staffId, type, status, amount, extra.hours ? null : amount, extra.hours || null, extra.hours ? amount / extra.hours : null, extra.date || '2026-09-10', extra.key || null, extra.payment || null, extra.note || null]);
  await fee('lt-lect', 'lecture', 'approved', 330, { hours: 2, key: 'daqqi:r1:2026-09-07', date: '2026-09-08' });
  await fee('lt-lect', 'lecture', 'pending', 330, { hours: 2, key: 'daqqi:r1:2026-09-14', date: '2026-09-15' });
  await fee('lt-lect', 'consultation', 'approved', 250, { key: 'consultation:c1' });
  await fee('lt-lect', 'retention', 'pending', 100, { key: 'retention:sub-x:lt-course' });
  await fee('lt-lect', 'fixed', 'approved', 50, { note: 'تعديل يدوي' });
  await fee('lt-lect', 'fixed', 'approved', 75, { payment: 'pay-1' });
  await fee('lt-lect', 'lecture', 'rejected', 999, { key: 'daqqi:r1:2026-09-21' });
  await fee('lt-teach', 'lecture', 'approved', 300, { key: 'manual:t1' });
  await fee('lt-sal-lect', 'lecture', 'approved', 200, { key: 'manual:s1' });
});
after(async () => { if (pool) await pool.end().catch(() => {}); });

const compensation = () => require('../../routes/hr/compensation');
const payroll = () => require('../../routes/hr/payroll');
const lecturerOf = (answer, id) => answer.lecturers.find(row => row.staff_id === id);

test('the lecturers\' tab gives each lecturer\'s month by kind, with the total and the status, every figure the sum of the fees behind it', { skip }, async () => {
  const res = await call(compensation(), 'get', '/api/admin/hr/instructor-pay', { query: { month: '9', year: '2026' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const lect = lecturerOf(res.body, 'lt-lect');
  assert.ok(lect, 'the lecturer is listed');
  assert.deepEqual(
    { lectures: [lect.kinds.lectures.count, lect.kinds.lectures.amount, lect.kinds.lectures.hours], consultations: [lect.kinds.consultations.count, lect.kinds.consultations.amount],
      rotation: [lect.kinds.rotation.count, lect.kinds.rotation.amount], share: [lect.kinds.revenueShare.count, lect.kinds.revenueShare.amount], adjustments: [lect.kinds.adjustments.count, lect.kinds.adjustments.amount] },
    { lectures: [2, 660, 4], consultations: [1, 250], rotation: [1, 100], share: [1, 75], adjustments: [1, 50] },
    'the rejected lecture counts for nothing');
  assert.equal(lect.total, await feeSum("staff_id='lt-lect' AND status<>'rejected'"));
  assert.equal(lect.total, 1135);
  assert.equal(lect.byStatus.pending, 430);
  assert.equal(lect.byStatus.approved, 705);
  assert.equal(lect.status, 'pending', 'something waits for approval');
  assert.equal(lect.items.length, 7, 'every fee is behind the figure, the rejected one shown as rejected');
  assert.equal(lect.on_payroll, false, 'a lecturer with no salary is paid from this tab');
  assert.equal(lecturerOf(res.body, 'lt-teach').on_payroll, true, 'an employee who teaches is on the payroll');
  assert.equal(lecturerOf(res.body, 'lt-sal-lect').on_payroll, true, 'a lecturer with a salary is on the payroll');
  assert.equal(lecturerOf(res.body, 'lt-emp'), undefined, 'an employee who does not teach is not a lecturer');
  assert.equal(res.body.totals.total, await feeSum("status<>'rejected'"), 'the month\'s total is every live fee of the month');
});

test('the employees\' month sheet and the payroll run leave out a lecturer with no salary; the lecturer with a salary and the employee who teaches stay', { skip }, async () => {
  const sheet = await call(payroll(), 'get', '/api/admin/hr/attendance/summary', { query: { month: '9', year: '2026' } });
  assert.equal(sheet.statusCode, 200, JSON.stringify(sheet.body));
  const ids = sheet.body.map(row => row.id);
  assert.ok(!ids.includes('lt-lect'), 'the lecturer is not in the employees\' sheet');
  for (const id of ['lt-emp', 'lt-teach', 'lt-sal-lect']) assert.ok(ids.includes(id), `${id} is in the sheet`);

  const before = await feeSum();
  const calc = await call(payroll(), 'post', '/api/admin/hr/payroll/calculate', { body: { month: 9, year: 2026, branch_id: 'branch-all', skip_missing_salary: true } });
  assert.equal(calc.statusCode, 200, JSON.stringify(calc.body));
  assert.deepEqual(calc.body.skippedNoSalary, [], 'the lecturer is not «an employee with no basic salary»');
  const items = new Map(calc.body.items.map(item => [item.staff_id, item]));
  assert.ok(!items.has('lt-lect'), 'the lecturer is not in the run');
  assert.equal(items.get('lt-teach').instructor_earnings, 300, 'the employee who teaches has his fee in his payslip, as before');
  assert.equal(items.get('lt-sal-lect').instructor_earnings, 200);
  assert.equal(items.get('lt-emp').instructor_earnings, 0);
  assert.equal(calc.body.run.total_amount, Math.round(calc.body.items.reduce((sum, item) => sum + item.net_salary, 0) * 100) / 100);
  assert.equal(items.get('lt-teach').net_salary, 8300);
  assert.equal(await feeSum(), before, 'no fee changed its amount');
  const [[lect]] = await pool.query("SELECT COUNT(*) AS n FROM instructor_fees WHERE tenant_id=? AND staff_id='lt-lect' AND (status='included_in_payroll' OR payroll_run_id IS NOT NULL)", [T]);
  assert.equal(Number(lect.n), 0, 'the lecturer\'s fees stay for the lecturer payout');

  const tab = await call(compensation(), 'get', '/api/admin/hr/instructor-pay', { query: { month: '9', year: '2026' } });
  const teach = lecturerOf(tab.body, 'lt-teach');
  assert.equal(teach.status, 'in_payroll', 'the tab says the fee went into the payroll run');
  assert.equal(teach.byStatus.included_in_payroll, 300);
  assert.equal(teach.items[0].in_payroll_run, calc.body.run.id);
  assert.equal(tab.body.totals.total, await feeSum("status<>'rejected'"), 'the tab\'s month total is the same money before and after the run');
});

test('a rotation bonus recorded by hand for a client and a course is recorded once', { skip }, async () => {
  // The client the bonus is for is on file: a fee may name only a client that exists (table links, migration 492).
  await pool.query("INSERT IGNORE INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES ('sub-y', ?, 'عميل التدوير', '01012349999', 1, UTC_TIMESTAMP())", [T]);
  const body = { staff_id: 'lt-lect', fee_type: 'retention', course_id: 'lt-course', subscriber_id: 'sub-y', trigger_payment_id: 'pay-y', fixed_amount: 100, lecture_date: '2026-09-20', note: 'مكافأة تدوير' };
  const first = await call(compensation(), 'post', '/api/admin/hr/instructor-fees', { body });
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  const second = await call(compensation(), 'post', '/api/admin/hr/instructor-fees', { body });
  assert.equal(second.statusCode, 409, `the same client and course twice: ${JSON.stringify(second.body)}`);
  const [[row]] = await pool.query("SELECT source_key, subscriber_id FROM instructor_fees WHERE tenant_id=? AND id=?", [T, first.body.id]);
  assert.deepEqual({ ...row }, { source_key: 'retention:sub-y:lt-course', subscriber_id: 'sub-y' });
});

test('someone who only views HR is refused the lecturers\' tab; the HR manager reads it', { skip }, async () => {
  const viewer = await call(compensation(), 'get', '/api/admin/hr/instructor-pay', { staff: VIEWER, query: { month: '9', year: '2026' } });
  assert.equal(viewer.statusCode, 403);
  const manager = await call(compensation(), 'get', '/api/admin/hr/instructor-pay', { staff: HR_MANAGER, query: { month: '9', year: '2026' } });
  assert.equal(manager.statusCode, 200);
  assert.ok(Array.isArray(manager.body.lecturers) && manager.body.lecturers.length >= 3, 'the lecturers with their month');
});
