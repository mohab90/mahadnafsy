'use strict';
/**
 * 19 Dec 2026, the HR review's three gaps. Real MariaDB over HTTP; runs only with DB_*.
 *  - Closing an offboarding settles the leaver's money: the leave days left become a PENDING bonus of the last month, the advance falls due in it, and the statement
 *    shows the net. A month whose run is already approved takes nothing, and the answer says so.
 *  - Documents running out are listed and told of once a week, to HR and to the employee; a renewed contract is not.
 *  - An approved appraisal is worth the share of the salary its grade was given, once and as a PENDING bonus; nothing while no share is set.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-leaver-money-it';
let pool; let app; let owner; let reviewer; let employee;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  owner = await signInStaff(pool, app, { tenantId: T, id: 'st-lm-owner', role: 'ADMIN', name: 'الإدارة' });
  reviewer = await signInStaff(pool, app, { tenantId: T, id: 'st-lm-rev', role: 'HR', name: 'مراجع', permissions: ['view_hr', 'manage_hr', 'manage_appraisals', 'view_staff_documents', 'no:manage_payroll', 'no:view_salaries'] });
  employee = await signInStaff(pool, app, { tenantId: T, id: 'st-lm-a', role: 'SALES', name: 'موظفة أ', permissions: [] });
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, hire_date, joined_at) VALUES
       ('st-lm-out', ?, 'مغادر', 'lm-out@x.t', '1018700001', 'SUPPORT', 1, '2025-01-01', '2025-01-01'),
       ('st-lm-late', ?, 'مغادر بعد القفل', 'lm-late@x.t', '1018700002', 'SUPPORT', 1, '2025-01-01', '2025-01-01')`, [T, T]);
  await pool.query("UPDATE staff SET base_salary=6000, hire_date='2025-01-01' WHERE tenant_id=?", [T]);
  await pool.query(
    `INSERT INTO hr_policy_versions (id, tenant_id, version, weekend_days_json, effective_from, work_start_time, work_end_time, annual_leave_days)
     VALUES ('pol-lm-1', ?, 1, '[5]', '2020-01-01', '11:00:00', '18:30:00', 21)`, [T]);
  await pool.query(
    `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, recovered_amount, installments, currency, status, deduct_month, deduct_year)
     VALUES ('adv-lm', ?, 'st-lm-out', 900, 300, 3, 'EGP', 'DISBURSED', 11, 2026)`, [T]);
  await pool.query(
    `INSERT INTO payroll_runs (id, tenant_id, month, year, status, branch_id, currency, total_amount, employee_count)
     VALUES ('run-lm-oct', ?, 10, 2026, 'APPROVED', 'branch-all', 'EGP', 0, 0)`, [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const leave = async (staffId, lastDay) => {
  const started = await app.call('POST', '/api/admin/hr/offboarding', { session: owner, body: { staff_id: staffId, reason: 'resignation', last_working_day: lastDay } });
  assert.equal(started.status, 200, started.text);
  return started.body.id;
};
const close = id => app.call('PUT', `/api/admin/hr/offboarding/${id}`, { session: owner, body: { status: 'completed', checklist: [{ task: 'المخالصة المالية النهائية', done: true }] } });
const leavePayOf = async staffId => (await pool.query("SELECT status, amount, for_month AS m, for_year AS y FROM employee_bonuses WHERE tenant_id=? AND staff_id=? AND source='LEAVE_ENCASHMENT'", [T, staffId]))[0];

test('the statement before closing is what closing writes: leave days as a pending bonus, the advance due whole', { skip }, async () => {
  const id = await leave('st-lm-out', '2026-11-15');
  const before = await app.call('GET', `/api/admin/hr/offboarding/${id}/settlement`, { session: owner });
  assert.equal(before.status, 200, before.text);
  // Fifteen days at 200; the year's 21 days for 10.5 of 12 months; 600 still owed.
  assert.equal(before.body.paidDays, 15);
  assert.equal(before.body.salary, 3000);
  assert.ok(Math.abs(before.body.leaveDays - 21 * 10.5 / 12) < 0.02, String(before.body.leaveDays));
  assert.equal(before.body.advancesOwed, 600);
  assert.ok(Math.abs(before.body.total - (3000 + before.body.leavePay - 600)) < 0.01);
  assert.equal((await leavePayOf('st-lm-out')).length, 0, 'looking writes nothing');
  assert.equal((await app.call('GET', `/api/admin/hr/offboarding/${id}/settlement`, { session: reviewer })).status, 403, 'pay is for whoever may read salaries');

  const closed = await close(id);
  assert.equal(closed.status, 200, closed.text);
  assert.equal(closed.body.settlement.monthClosed, false);
  const [row, ...more] = await leavePayOf('st-lm-out');
  assert.equal(more.length, 0);
  assert.deepEqual({ ...row, amount: Number(row.amount) }, { status: 'PENDING', amount: before.body.leavePay, m: 11, y: 2026 });
  const [[advance]] = await pool.query("SELECT installments, deduct_month AS m, deduct_year AS y FROM salary_advances WHERE id='adv-lm'");
  assert.deepEqual({ ...advance }, { installments: 1, m: 11, y: 2026 });
  const after = await app.call('GET', `/api/admin/hr/offboarding/${id}/settlement`, { session: owner });
  assert.equal(after.body.leavePay, before.body.leavePay);
  assert.equal(after.body.leaveStatus, 'PENDING');
});

test('a leaver whose last month is already approved: nothing is written for a run that will not read it, and the answer says so', { skip }, async () => {
  const id = await leave('st-lm-late', '2026-10-20');
  const closed = await close(id);
  assert.equal(closed.status, 200, closed.text);
  assert.equal(closed.body.settlement.monthClosed, true);
  assert.equal((await leavePayOf('st-lm-late')).length, 0);
});

test('documents running out: listed, told of once a week, and a renewed contract is not', { skip }, async () => {
  const { alertExpiringDocuments } = require('../../lib/documentExpiry');
  await pool.query(
    `INSERT INTO employee_documents (id, tenant_id, staff_id, title, category, expiry_date, created_at) VALUES
       ('doc-lm-1', ?, 'st-lm-a', 'بطاقة', 'id', CURDATE() - INTERVAL 5 DAY, '2025-01-01'),
       ('doc-lm-2', ?, 'st-lm-a', 'عقد قديم', 'contract', CURDATE() - INTERVAL 40 DAY, '2025-01-01'),
       ('doc-lm-3', ?, 'st-lm-a', 'عقد جديد', 'contract', CURDATE() + INTERVAL 300 DAY, '2026-11-01'),
       ('doc-lm-4', ?, 'st-lm-rev', 'شهادة صحية', 'medical', CURDATE() + INTERVAL 10 DAY, '2026-01-01'),
       ('doc-lm-5', ?, 'st-lm-out', 'بطاقة المغادر', 'id', CURDATE() - INTERVAL 5 DAY, '2025-01-01')`, [T, T, T, T, T]);
  const list = await app.call('GET', '/api/admin/hr/documents/expiring', { session: reviewer });
  assert.equal(list.status, 200, list.text);
  assert.deepEqual(list.body.map(row => [row.id, row.expired]), [['doc-lm-1', true], ['doc-lm-4', false]]);
  assert.equal((await app.call('GET', '/api/admin/hr/documents/expiring', { session: employee })).status, 403);
  assert.equal(await alertExpiringDocuments(pool, { tenantId: T }), 2);
  assert.equal(await alertExpiringDocuments(pool, { tenantId: T }), 2);
  const [notices] = await pool.query("SELECT recipient_staff_id AS who FROM notifications WHERE tenant_id=? AND type='document_expiry' ORDER BY who", [T]);
  assert.deepEqual(notices.map(row => row.who), [null, 'st-lm-a', 'st-lm-rev'], 'one each, however often the job runs');
});

test('an approved appraisal pays what its grade was given, once; nothing while no share is set', { skip }, async () => {
  const appraise = async month => {
    const made = await app.call('POST', '/api/admin/hr/appraisals', { session: reviewer, body: {
      staff_id: 'st-lm-a', period_month: month, period_year: 2026, kpi_scores: [{ kpi: 'الأداء', score: 85 }], evidence_json: [{ label: 'دليل', url: 'https://x.t/1' }] } });
    assert.equal(made.status, 200, made.text);
    assert.equal((await app.call('PUT', `/api/admin/hr/appraisals/${made.body.id}/status`, { session: reviewer, body: { status: 'submitted' } })).status, 200);
    const approved = await app.call('PUT', `/api/admin/hr/appraisals/${made.body.id}/status`, { session: owner, body: { status: 'approved' } });
    assert.equal(approved.status, 200, approved.text);
    return { id: made.body.id, ...approved.body };
  };
  assert.equal((await appraise(9)).bonus, undefined);
  assert.equal((await app.call('PUT', '/api/admin/hr/appraisals/pay-plan', { session: reviewer, body: { plan: { B: 10 } } })).status, 403, 'the shares are payroll\'s to set');
  assert.equal((await app.call('PUT', '/api/admin/hr/appraisals/pay-plan', { session: owner, body: { plan: { B: 150 } } })).status, 400);
  assert.equal((await app.call('PUT', '/api/admin/hr/appraisals/pay-plan', { session: owner, body: { plan: { A: 20, B: 10 } } })).body.B, 10);
  const paid = await appraise(11);
  assert.equal(paid.bonus.amount, 600);
  const [[row]] = await pool.query('SELECT type, status, amount, source FROM employee_bonuses WHERE id=? AND tenant_id=?', [paid.id, T]);
  assert.deepEqual({ ...row, amount: Number(row.amount) }, { type: 'bonus', status: 'PENDING', amount: 600, source: 'APPRAISAL' });
  // October's run is approved: once a second person approves the bonus it lands in November.
  const closedMonth = await appraise(10);
  const decided = await app.call('PUT', `/api/admin/hr/bonuses/${closedMonth.id}/status`, { session: owner, body: { status: 'APPROVED' } });
  assert.equal(decided.status, 200, decided.text);
  assert.deepEqual(decided.body.movedTo, { month: 11, year: 2026 });
  assert.equal((await app.call('POST', '/api/admin/appraisals', { session: owner, body: { staff_id: 'st-lm-a', period_month: 8, period_year: 2026, status: 'approved' } })).status, 404, 'the old second door is gone');
});
