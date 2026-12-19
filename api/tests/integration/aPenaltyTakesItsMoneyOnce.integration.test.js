'use strict';
/**
 * 19 Dec 2026, the HR review. Real MariaDB over HTTP; runs only with DB_*.
 *  - A disciplinary record can carry its deduction (days or an amount): one employee_bonuses row payroll takes once approved. It can be taken back while its month is
 *    open, is not approved under appeal, and lands in the first open month when its own is closed. So does the owner's «خصم جزاء من المدير».
 *  - A salary advance payroll takes by itself is not typed as a deduction as well: refused when the reason names it, asked about when the amount is the same.
 *  - Approving a run names what is missing or has changed, and goes on once it was seen.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-penalty-once-it';
let pool; let app; let owner; let hr; let approver; let clerk; let employee;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  owner = await signInStaff(pool, app, { tenantId: T, id: 'st-po-owner', role: 'ADMIN', name: 'الإدارة' });
  hr = await signInStaff(pool, app, { tenantId: T, id: 'st-po-hr', role: 'HR', name: 'موارد', permissions: ['view_hr', 'manage_hr', 'view_salaries', 'manage_disciplinary', 'manage_bonuses'] });
  approver = await signInStaff(pool, app, { tenantId: T, id: 'st-po-appr', role: 'HR', name: 'معتمد', permissions: ['view_hr', 'manage_hr', 'view_salaries', 'manage_disciplinary', 'manage_bonuses'] });
  clerk = await signInStaff(pool, app, { tenantId: T, id: 'st-po-clerk', role: 'HR', name: 'كاتب', permissions: ['view_hr', 'manage_disciplinary', 'no:view_salaries', 'no:manage_bonuses'] });
  employee = await signInStaff(pool, app, { tenantId: T, id: 'st-po-a', role: 'SALES', name: 'موظفة أ', permissions: [] });
  await pool.query("UPDATE staff SET base_salary=6000, hire_date='2025-01-01' WHERE tenant_id=?", [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const issue = (session, body) => app.call('POST', '/api/admin/hr/disciplinary', { session, body: { staff_id: 'st-po-a', type: 'written_warning', severity: 'medium', title: 'إهمال', ...body } });
const money = async id => (await pool.query('SELECT type, amount, status, for_month AS m, for_year AS y, source FROM employee_bonuses WHERE id=? AND tenant_id=?', [id, T]))[0][0] || null;
const decide = (session, id, status) => app.call('PUT', `/api/admin/hr/bonuses/${id}/status`, { session, body: { status } });
const calculate = (month, year = 2026) => app.call('POST', '/api/admin/hr/payroll/calculate', { session: owner, body: { month, year, branch_id: 'branch-all', skip_missing_salary: true } });
const slip = (run, staffId = 'st-po-a') => run.body.items.find(item => item.staff_id === staffId);

test('a penalty of two days becomes one deduction, approved by another, and payroll takes it', { skip }, async () => {
  const made = await issue(hr, { incident_date: '2026-11-10', deduction_days: 2 });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.body.deduction_status, 'PENDING');
  assert.equal(made.body.deduction_amount, 400, 'a thirtieth of 6,000, twice');
  const id = made.body.id;
  assert.deepEqual({ ...(await money(id)), amount: Number((await money(id)).amount) }, { type: 'deduction', amount: 400, status: 'PENDING', m: 11, y: 2026, source: 'DISCIPLINARY' });
  assert.equal((await decide(hr, id, 'APPROVED')).status, 409, 'not by whoever issued it');
  assert.equal((await decide(approver, id, 'APPROVED')).status, 200);
  const run = await calculate(11);
  assert.equal(run.status, 200, run.text);
  assert.equal(Number(slip(run).other_deductions), 400);
  const mine = await app.call('GET', '/api/staff/me/disciplinary', { session: employee });
  assert.equal(Number(mine.body.find(row => row.id === id).deduction_amount), 400, 'the employee reads what it costs');
  // Taken back while the month is open: the record stays and the run says it must be calculated again.
  await pool.query("UPDATE payroll_runs SET calculated_at=NOW() - INTERVAL 5 SECOND WHERE id=?", [run.body.run.id]);
  const back = await app.call('PUT', `/api/admin/hr/disciplinary/${id}`, { session: hr, body: { cancel_deduction: true } });
  assert.equal(back.status, 200, back.text);
  assert.equal((await money(id)).status, 'REJECTED');
  const detail = await app.call('GET', `/api/admin/hr/payroll/${run.body.run.id}`, { session: owner });
  assert.equal(detail.body.changedSinceCalculation.bonusStaff, 1);
  assert.ok(detail.body.readiness.some(check => check.key === 'bonusChanged'));
  assert.equal(Number(slip(await calculate(11)).other_deductions), 0);
});

test('a record without money writes no deduction; money both ways, or on oneself, is refused and leaves no record', { skip }, async () => {
  const plain = await issue(hr, { title: 'تنبيه بس' });
  assert.equal(await money(plain.body.id), null);
  assert.equal((await issue(hr, { title: 'الاتنين', deduction_days: 1, deduction_amount: 100 })).status, 400);
  assert.equal((await issue(hr, { title: 'الاتنين', staff_id: 'st-po-hr', deduction_amount: 100 })).body.code, 'HR_SELF_MUTATION');
  const [[left]] = await pool.query("SELECT COUNT(*) AS n FROM disciplinary_records WHERE tenant_id=? AND title='الاتنين'", [T]);
  assert.equal(Number(left.n), 0);
});

test('whoever does not see salaries reads the days, not the money; and cannot take back an approved deduction', { skip }, async () => {
  const made = await issue(clerk, { title: 'كاتب', incident_date: '2026-11-12', deduction_days: 1 });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.body.deduction_days, 1);
  assert.equal(made.body.deduction_amount, null);
  const list = await app.call('GET', '/api/admin/hr/disciplinary', { session: clerk });
  assert.equal(list.body.find(row => row.id === made.body.id).deduction_amount, null);
  assert.equal((await decide(approver, made.body.id, 'APPROVED')).status, 200);
  assert.equal((await app.call('PUT', `/api/admin/hr/disciplinary/${made.body.id}`, { session: clerk, body: { cancel_deduction: true } })).status, 403);
  assert.equal((await app.call('PUT', `/api/admin/hr/disciplinary/${made.body.id}`, { session: approver, body: { cancel_deduction: true } })).status, 200);
});

test('a deduction under appeal is not approved until the appeal is closed', { skip }, async () => {
  const { body: { id } } = await issue(hr, { title: 'متظلم منه', incident_date: '2026-11-13', deduction_amount: 150 });
  assert.equal((await app.call('PUT', `/api/staff/me/disciplinary/${id}/appeal`, { session: employee, body: { appeal_note: 'مش أنا' } })).status, 200);
  assert.equal((await decide(approver, id, 'APPROVED')).body.code, 'DISCIPLINARY_APPEALED');
  assert.equal((await app.call('PUT', `/api/admin/hr/disciplinary/${id}`, { session: hr, body: { status: 'resolved' } })).status, 200);
  assert.equal((await decide(approver, id, 'REJECTED')).status, 200);
});

test('the owner\'s penalty on a closed month lands in the first open one, and one already taken is not cancelled', { skip }, async () => {
  await pool.query("INSERT INTO payroll_runs (id, tenant_id, month, year, status, branch_id, currency) VALUES ('run-po-sep', ?, 9, 2026, 'PAID', 'branch-all', 'EGP')", [T]);
  const manager = await app.call('POST', '/api/admin/hr/month-penalties', { session: owner, body: { staffId: 'st-po-a', month: 9, year: 2026, amount: 70, reason: 'تأخير تسليم' } });
  assert.equal(manager.status, 200, manager.text);
  assert.deepEqual(manager.body.movedTo, { month: 10, year: 2026 });
  const record = await issue(owner, { title: 'قديم', incident_date: '2026-09-05', deduction_amount: 80 });
  assert.equal(record.body.deduction_status, 'APPROVED');
  assert.equal(record.body.deduction_month, 10);
  await pool.query("INSERT INTO payroll_runs (id, tenant_id, month, year, status, branch_id, currency) VALUES ('run-po-oct', ?, 10, 2026, 'APPROVED', 'branch-all', 'EGP')", [T]);
  const late = await app.call('PUT', `/api/admin/hr/disciplinary/${record.body.id}`, { session: owner, body: { cancel_deduction: true } });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'PAYROLL_MONTH_CLOSED');
});

test('an advance payroll takes by itself is not typed as a deduction too', { skip }, async () => {
  const add = body => app.call('POST', '/api/admin/hr/employees/st-po-a/bonuses', { session: hr, body: { type: 'deduction', for_month: 11, for_year: 2026, ...body } });
  const before = await add({ amount: 33, reason: 'سلفة قديمة' });
  assert.equal(before.status, 200, 'no advance is owed yet');
  await pool.query(
    `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, status, installments, deduct_month, deduct_year, disbursed_at)
     VALUES ('adv-po-1', ?, 'st-po-a', 1000, 'EGP', 'DISBURSED', 2, 11, 2026, NOW())`, [T]);
  assert.equal((await add({ amount: 120, reason: 'قسط السلفة', notAdvance: true })).body.code, 'ADVANCE_DEDUCTED_BY_PAYROLL');
  assert.equal((await add({ amount: 500, reason: 'خصم' })).body.code, 'ADVANCE_SAME_AMOUNT', 'the instalment');
  assert.equal((await add({ amount: 500, reason: 'كسر جهاز', notAdvance: true })).status, 200);
  assert.equal((await add({ amount: 120, reason: 'غرامة' })).status, 200);
  assert.equal((await app.call('POST', '/api/admin/hr/month-penalties', { session: owner, body: { staffId: 'st-po-a', month: 11, year: 2026, amount: 500, reason: 'جزاء' } })).body.code, 'ADVANCE_SAME_AMOUNT');
  assert.equal((await decide(approver, before.body.id, 'APPROVED')).body.code, 'ADVANCE_DEDUCTED_BY_PAYROLL', 'one that waited from before the advance');
  const run = await calculate(11);
  const item = slip(run);
  assert.equal(Number(item.advance_deductions), 500);
  const edit = extra => app.call('PUT', `/api/admin/hr/payroll/items/${item.id}`, { session: owner, body: { other_deductions: Number(item.other_deductions) + 100, ...extra } });
  assert.equal((await edit({ deductions_note: 'سلفة' })).body.code, 'ADVANCE_DEDUCTED_BY_PAYROLL');
});

test('approving a run names what is open, then goes on once it was seen', { skip }, async () => {
  await pool.query("UPDATE staff SET hire_date=NULL WHERE id='st-po-clerk'");
  await pool.query("UPDATE staff SET base_salary=NULL WHERE id='st-po-appr'");
  await pool.query("UPDATE staff SET attendance_exempt=1 WHERE id='st-po-hr'");
  await pool.query(`INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, reason, status) VALUES ('lv-po-1', ?, 'st-po-a', 'SICK', '2026-11-20', '2026-11-20', 1, 'مرض', 'PENDING')`, [T]);
  await pool.query(`INSERT INTO employee_bonuses (id, tenant_id, staff_id, type, amount, currency, reason, for_month, for_year, status, approved_at) VALUES ('bn-po-1', ?, 'st-po-a', 'deduction', 45, 'EGP', 'سلفة', 11, 2026, 'APPROVED', '2026-01-01')`, [T]);
  const run = await calculate(11);
  assert.equal(run.status, 200, run.text);
  assert.ok(!run.body.attendanceWarnings.some(row => row.staffId === 'st-po-hr'), 'one who does not punch in has no unmarked days');
  const path = `/api/admin/hr/payroll/${run.body.run.id}/status`;
  const asked = await app.call('PUT', path, { session: owner, body: { status: 'APPROVED' } });
  assert.equal(asked.status, 409, asked.text);
  assert.equal(asked.body.code, 'PAYROLL_NOT_READY');
  const byKey = Object.fromEntries(asked.body.checks.map(check => [check.key, check]));
  for (const key of ['noSalary', 'noHireDate', 'pendingLeaves', 'pendingAdjustments', 'advanceTwice', 'unmarkedDays']) assert.ok(byKey[key], `${key}: ${asked.text}`);
  assert.match(byKey.noSalary.text, /معتمد/);
  assert.equal(byKey.noHireDate.count, 1);
  assert.doesNotMatch(byKey.unmarkedDays.text, /موارد/);
  assert.equal((await pool.query('SELECT status FROM payroll_runs WHERE id=?', [run.body.run.id]))[0][0].status, 'CALCULATED');
  const done = await app.call('PUT', path, { session: owner, body: { status: 'APPROVED', checksSeen: true } });
  assert.equal(done.status, 200, done.text);
});
