'use strict';
/**
 * 19 Dec 2026, the HR review. Real MariaDB over HTTP; runs only with DB_*.
 *  - A month whose payroll run is approved or paid is closed for attendance: a manual day, a fingerprint upload, a leave approved on its days are
 *    refused (PAYROLL_MONTH_CLOSED), so the slip and the attendance never disagree. The upload's preview still shows; a month whose run is only
 *    calculated stays open.
 *  - A day typed in by hand for an employee with no schedule of their own is late from the company's working day (11:00), as the sheet judges it:
 *    10:55 is on time, 11:40 is 40 minutes late. It read 9:00 and kept 10:55 as 100 minutes late.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-closed-month-it';
let pool; let app; let hr;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  hr = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-hr', role: 'ADMIN', name: 'الموارد البشرية' });
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, biometric_user_no, base_salary) VALUES
       ('st-cm-a', ?, 'موظفة أ', 'cm-a@x.t', '1018800001', 'SALES', 1, '2025-01-01', '9301', 6000)`, [T]);
  await pool.query(
    `INSERT INTO hr_policy_versions (id, tenant_id, version, weekend_days_json, effective_from, work_start_time, work_end_time)
     VALUES ('pol-cm-1', ?, 1, '[5]', '2020-01-01', '11:00:00', '18:30:00')`, [T]);
  await pool.query(
    `INSERT INTO payroll_runs (id, tenant_id, month, year, status, branch_id, currency, total_amount, employee_count)
     VALUES ('run-cm-oct', ?, 10, 2026, 'APPROVED', 'branch-all', 'EGP', 0, 0), ('run-cm-nov', ?, 11, 2026, 'CALCULATED', 'branch-all', 'EGP', 0, 0)`, [T, T]);
});

after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const day = body => app.call('POST', '/api/admin/hr/attendance', { session: hr, body: { staff_id: 'st-cm-a', ...body } });
const rowOf = async date => (await pool.query("SELECT status, late_minutes FROM attendance_logs WHERE tenant_id=? AND staff_id='st-cm-a' AND date=?", [T, date]))[0][0] || null;

test('a day in a month whose payroll is approved is refused; one in a month only calculated is written', { skip }, async () => {
  const closed = await day({ date: '2026-10-12', status: 'ABSENT' });
  assert.equal(closed.status, 409, closed.text);
  assert.equal(closed.body.code, 'PAYROLL_MONTH_CLOSED');
  assert.match(closed.body.error, /10\/2026/);
  // The message names a step the run allows: an approved run is cancelled and calculated again; nothing sends it back to «محسوب».
  assert.match(closed.body.error, /الغيه/);
  assert.doesNotMatch(closed.body.error, /محسوب/);
  assert.equal(await rowOf('2026-10-12'), null);
  const open = await day({ date: '2026-11-12', status: 'ABSENT' });
  assert.equal(open.status, 200, open.text);
});

test('a manual day with no schedule is late from the company\'s 11:00, as the sheet judges it', { skip }, async () => {
  assert.equal((await day({ date: '2026-11-15', status: 'PRESENT', check_in: '10:55', check_out: '18:35' })).status, 200);
  assert.equal(Number((await rowOf('2026-11-15')).late_minutes), 0, '10:55 is on time');
  assert.equal((await day({ date: '2026-11-16', status: 'PRESENT', check_in: '11:40', check_out: '18:35' })).status, 200);
  assert.equal(Number((await rowOf('2026-11-16')).late_minutes), 40);
});

test('the fingerprint upload of a closed month previews and writes nothing; a leave on its days is not approved', { skip }, async () => {
  const { importAttendanceMonth } = require('../../lib/attendanceImport');
  const punches = [{ bioNo: '9301', date: '2026-10-01', time: '10:50' }, { bioNo: '9301', date: '2026-10-01', time: '18:31' }];
  const preview = await importAttendanceMonth(pool, { tenantId: T, month: '2026-10', punches, dryRun: true, today: '2026-11-09' });
  assert.equal(preview.monthClosed.code, 'PAYROLL_MONTH_CLOSED');
  await assert.rejects(importAttendanceMonth(pool, { tenantId: T, month: '2026-10', punches, today: '2026-11-09' }), e => e.statusCode === 409 && e.code === 'PAYROLL_MONTH_CLOSED');
  assert.equal(await rowOf('2026-10-01'), null);
  await pool.query(
    `INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, reason, status)
     VALUES ('lv-cm-1', ?, 'st-cm-a', 'SICK', '2026-10-20', '2026-10-20', 1, 'مرض', 'PENDING')`, [T]);
  const approve = await app.call('PUT', '/api/admin/hr/leaves/lv-cm-1/status', { session: hr, body: { status: 'APPROVED' } });
  assert.equal(approve.status, 409, approve.text);
  assert.equal(approve.body.code, 'PAYROLL_MONTH_CLOSED');
  assert.equal(await rowOf('2026-10-20'), null);
  const reject = await app.call('PUT', '/api/admin/hr/leaves/lv-cm-1/status', { session: hr, body: { status: 'REJECTED', admin_note: 'الشهر اتقفل' } });
  assert.equal(reject.status, 200, 'a leave can still be refused');
});

test('every other way to the closed month\'s attendance or money is held to the same rule', { skip }, async () => {
  // Changing a leave's kind changes what its day costs: refused in the closed month, and the leave stays as it was.
  await pool.query(
    `INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, reason, status)
     VALUES ('lv-cm-2', ?, 'st-cm-a', 'ANNUAL', '2026-10-21', '2026-10-21', 1, 'x', 'APPROVED')`, [T]);
  await pool.query("INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, source, leave_id) VALUES (UUID(), ?, 'st-cm-a', '2026-10-21', 'LEAVE', 'MANUAL_ENTRY', 'lv-cm-2')", [T]);
  const kind = await app.call('PUT', '/api/admin/hr/leaves/lv-cm-2/type', { session: hr, body: { type: 'UNPAID' } });
  assert.equal(kind.status, 409, kind.text);
  assert.equal(kind.body.code, 'PAYROLL_MONTH_CLOSED');
  assert.equal((await pool.query("SELECT type FROM leaves WHERE id='lv-cm-2' AND tenant_id=?", [T]))[0][0].type, 'ANNUAL');
  const cancel = await app.call('PUT', '/api/admin/hr/leaves/lv-cm-2/status', { session: hr, body: { status: 'CANCELLED' } });
  assert.equal(cancel.body.code, 'PAYROLL_MONTH_CLOSED');

  // A leave from an open month to another over a closed one is refused as well: the month in between counts.
  await pool.query(
    `INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, reason, status)
     VALUES ('lv-cm-3', ?, 'st-cm-a', 'MATERNITY', '2026-09-20', '2026-11-05', 47, 'x', 'PENDING')`, [T]);
  assert.equal((await app.call('PUT', '/api/admin/hr/leaves/lv-cm-3/status', { session: hr, body: { status: 'APPROVED' } })).body.code, 'PAYROLL_MONTH_CLOSED');

  // The daily absence job.
  const { attendanceWriter } = require('../../lib/attendanceDays');
  await pool.query("INSERT INTO work_schedules (id, tenant_id, staff_id, day_of_week, start_time, end_time, is_off_day) VALUES (UUID(), ?, 'st-cm-a', 3, '11:00', '18:30', 0)", [T]);
  assert.equal(await attendanceWriter(pool, T).markUnrecordedAbsent('2026-10-14'), 0);
  assert.equal(await rowOf('2026-10-14'), null);
  assert.equal(await attendanceWriter(pool, T).markUnrecordedAbsent('2026-11-18'), 1, 'an open month is marked');

  // A commission already paid, taken back on a refund dated in the closed month: the first open month takes it.
  await pool.query("INSERT INTO crm_commissions (id, tenant_id, staff_id, payment_id, payment_amount, commission_amount, month, year, status) VALUES ('cm-com-1', ?, 'st-cm-a', 'pay-cm-1', 900, 90, 10, 2026, 'PAID')", [T]);
  const { clawBackPaidCommission } = require('../../lib/refunds');
  assert.equal(await clawBackPaidCommission(pool, { tenantId: T, paymentId: 'pay-cm-1', share: 1, actor: 'st-cm-hr', refundDate: '2026-10-25' }), 90);
  const [[claw]] = await pool.query("SELECT for_month AS m, for_year AS y, status FROM employee_bonuses WHERE tenant_id=? AND source='CLAWBACK'", [T]);
  assert.deepEqual({ ...claw }, { m: 11, y: 2026, status: 'APPROVED' });

  assert.equal((await app.call('POST', '/api/admin/attendance', { session: hr, body: { staff_id: 'st-cm-a', date: '2026-10-15' } })).status, 404, 'the old second door is gone');
});
