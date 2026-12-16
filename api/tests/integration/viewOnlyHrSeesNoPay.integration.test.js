'use strict';
/**
 * The staff's pay is the administration's and the HR manager's only (plan item 1.16; the owner, 7 Dec 2026:
 * «اي حد مفتوح له نظام الموارد البشرية بيشوف المرتبات واعدادات الموارد دي خاصه بالادارة فقط ومدير الموارد البشرية»).
 *
 * The rule lives in lib/branchHr.js (seesHrPay = manage_hr), and the employee file, the month sheet and the payroll
 * routes keep to it. The departments report did not: with view_hr alone it answered each department's average and
 * total salary, and the performance report each one's commission and bonus. Now both give those figures only to whoever
 * sees pay.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-hr-nopay-it';
let pool; let app; let viewer; let manager;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  viewer = await signInStaff(pool, app, { tenantId: T, id: 'st-np-view', role: 'SUPPORT', name: 'متابعة', permissions: ['view_hr'] });
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-np-hr', role: 'HR', name: 'مديرة الموارد', permissions: ['view_hr', 'manage_hr'] });
  await pool.query("INSERT INTO hr_departments (id, tenant_id, name, is_active) VALUES ('dp-np-1', ?, 'التحصيل', 1)", [T]);
  await pool.query("UPDATE staff SET department_id='dp-np-1' WHERE id IN ('st-np-view','st-np-hr') AND tenant_id=?", [T]);
  await pool.query(
    "INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, currency, status, effective_from) VALUES ('ss-np-1', ?, 'st-np-view', 9000, 'EGP', 'APPROVED', '2020-01-01')", [T]);
});

after(async () => {
  if (!ENABLED) return;
  await app.close();
  await pool.end();
});

const department = rows => rows.find(row => row.id === 'dp-np-1');

test('with view_hr alone the departments report shows the headcount and no salary', { skip }, async () => {
  const r = await app.call('GET', '/api/admin/hr/reports/department-stats', { session: viewer });
  assert.equal(r.status, 200, r.text);
  const row = department(r.body);
  assert.equal(row.headcount, 2);
  assert.equal(row.avg_salary, null, 'no average salary');
  assert.equal(row.total_salary, null, 'no total salary');
});

test('the HR manager still sees the salary figures', { skip }, async () => {
  const r = await app.call('GET', '/api/admin/hr/reports/department-stats', { session: manager });
  assert.equal(r.status, 200, r.text);
  assert.equal(Number(department(r.body).total_salary), 9000);
});

test('with view_hr alone the performance report shows the work and no commission or bonus', { skip }, async () => {
  await pool.query("UPDATE staff SET monthly_target=1, monthly_target_type='egp', monthly_bonus=750 WHERE id='st-np-view' AND tenant_id=?", [T]);
  const seen = await app.call('GET', '/api/admin/hr/reports/performance?month=2026-12', { session: viewer });
  assert.equal(seen.status, 200, seen.text);
  const line = seen.body.find(row => row.staff_id === 'st-np-view');
  assert.equal(line.commission, null);
  assert.equal(line.bonus, null);
  assert.equal(line.monthly_bonus, null);
  const full = await app.call('GET', '/api/admin/hr/reports/performance?month=2026-12', { session: manager });
  assert.equal(Number(full.body.find(row => row.staff_id === 'st-np-view').monthly_bonus), 750, 'the HR manager sees it');
});

test('with view_hr alone the payouts (who was paid what) are refused; the HR manager reads them (QA 16)', { skip }, async () => {
  const month = '/api/admin/hr/payouts?year=2026&month=11';
  for (const path of [month, '/api/admin/hr/payouts/due?year=2026&month=11', '/api/admin/hr/payouts/payees?year=2026&month=11']) {
    const refused = await app.call('GET', path, { session: viewer });
    assert.equal(refused.status, 403, `${path}: ${refused.text}`);
  }
  const read = await app.call('GET', month, { session: manager });
  assert.equal(read.status, 200, read.text);
});
