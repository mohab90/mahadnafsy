'use strict';
// 14 Dec 2026, the owner on insurance and tax: «خليه مانيول لان معظمهم مش عاوز يتامن عليه اللي أتامن عليه بنسجل في حسابه انه متامن ومبلغ خصم التأمين».
// A salary structure says whether the employee is insured; only an insured employee has insurance taken off, by the amount HR typed.
// And a change made from the staff page sends the base salary alone: it used to save every allowance and deduction as zero.
// Runs only with DB_* (or TEST_DB_*).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-insured-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ins-admin', role: 'ADMIN', name: 'المدير' });
  for (const id of ['st-ins-a', 'st-ins-b']) {
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, 'موظف', ?, '', 'SUPPORT', 1, '2026-01-01')", [id, T, `${id}@insured.test`]);
  }
  // In force: insured at 990 a month, tax 410, housing 500.
  await pool.query(`INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed,
      deduction_social_insurance, deduction_tax, currency, effective_from, status, is_insured)
    VALUES ('ss-ins-a', ?, 'st-ins-a', 9000, 500, 0, 0, 0, 990, 410, 'EGP', '2026-01-01', 'APPROVED', 1)`, [T]);
});
after(async () => { if (ENABLED) { await app?.close?.(); await pool.end(); } });

const save = body => app.call('POST', '/api/admin/hr/salary', { session: admin, body });
const latestPending = async staffId => (await pool.query(
  "SELECT * FROM salary_structures WHERE tenant_id=? AND staff_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 1", [T, staffId]))[0][0];

test('a new base salary alone keeps the allowances, the insurance and the tax of the structure in force', { skip }, async () => {
  const res = await save({ staff_id: 'st-ins-a', base_salary: 10000 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const row = await latestPending('st-ins-a');
  assert.equal(Number(row.base_salary), 10000);
  assert.equal(Number(row.housing_allowance), 500);
  assert.equal(Number(row.deduction_social_insurance), 990);
  assert.equal(Number(row.deduction_tax), 410);
  assert.equal(Number(row.is_insured), 1);
});

test('an employee marked not insured has no insurance amount; insured with no amount is refused', { skip }, async () => {
  await pool.query("DELETE FROM salary_structures WHERE tenant_id=? AND status='PENDING'", [T]);
  const off = await save({ staff_id: 'st-ins-a', is_insured: false, deduction_social_insurance: 990 });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const row = await latestPending('st-ins-a');
  assert.equal(Number(row.is_insured), 0);
  assert.equal(Number(row.deduction_social_insurance), 0);
  assert.equal(Number(row.base_salary), 9000, 'the base salary of the structure in force stays');

  const missing = await save({ staff_id: 'st-ins-b', base_salary: 7000, is_insured: true });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, 'SALARY_INSURANCE_AMOUNT_REQUIRED');
});

test('the employee file shows whether they are insured, with the insurance and the tax', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/hr/employees/st-ins-a', { session: admin });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(Number(res.body.salary.is_insured), 1);
  assert.equal(Number(res.body.salary.deduction_social_insurance), 990);
  assert.equal(Number(res.body.salary.deduction_tax), 410);
});
