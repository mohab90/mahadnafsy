'use strict';
/**
 * 25 Nov 2026 (comparison report, S5): a salary structure of 99,999,999 for a staff member paid nothing was accepted, and allowances were not checked at all.
 * Against a real MariaDB over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-salary-bound-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sal-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query(
    "INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-sal-emp', ?, 'موظف', 'emp@salary-bound.test', '', 'SUPPORT', 1, CURDATE()) ON DUPLICATE KEY UPDATE is_active=1", [T]);
});
after(async () => { if (ENABLED) { await pool.query('DELETE FROM salary_structures WHERE tenant_id=?', [T]).catch(() => {}); await app?.close?.(); await pool.end(); } });

const save = body => app.call('POST', '/api/admin/hr/salary', { session: admin, body: { staff_id: 'st-sal-emp', ...body } });
const count = async () => (await pool.query('SELECT COUNT(*) AS n FROM salary_structures WHERE tenant_id=?', [T]))[0][0].n;

test('an absurd base salary, a negative allowance and an allowance past the ceiling are refused and nothing is saved', { skip }, async () => {
  for (const body of [{ base_salary: 99999999 }, { base_salary: 5000, housing_allowance: -1 }, { base_salary: 5000, transport_allowance: 10000001 }, { base_salary: 'abc' }]) {
    const res = await save(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal(Number(await count()), 0);
});

test('a normal structure is saved', { skip }, async () => {
  const res = await save({ base_salary: 12000, housing_allowance: 500, currency: 'EGP' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(Number(await count()), 1);
});
