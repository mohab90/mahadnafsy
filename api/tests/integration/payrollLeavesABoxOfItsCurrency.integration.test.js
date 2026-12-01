'use strict';
/** Review of 1 Dec 2026: the payslips' pounds are never taken out of a box of another currency. Real MariaDB. Only with DB_* (or TEST_DB_*). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-payroll-box-it';
let pool; let app; let admin;
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-pb', role: 'ADMIN' });
  await pool.query("INSERT INTO payroll_runs (id, tenant_id, branch_id, month, year, status, total_amount, currency, calculated_by, approved_by, calculated_at) VALUES ('run-pb', ?, 'branch-all', 10, 2026, 'APPROVED', 6000, 'EGP', 'x', 'y', NOW())", [T]);
  await pool.query("INSERT INTO payroll_items (id, tenant_id, branch_id, payroll_run_id, staff_id, base_salary, net_salary) VALUES ('item-pb', ?, 'branch-all', 'run-pb', 'st-pb', 6000, 6000)", [T]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });
test('paid out of a riyal box: refused, and nothing is taken', { skip }, async () => {
  const res = await app.call('PUT', '/api/admin/hr/payroll/run-pb/status', { session: admin, body: { status: 'PAID', box: 'خزنة الريال', currency: 'SAR', force: true } });
  assert.deepEqual([res.status, res.body.code], [409, 'PAYROLL_BOX_CURRENCY'], res.text);
  const [[run]] = await pool.query("SELECT status FROM payroll_runs WHERE id='run-pb'");
  assert.equal(run.status, 'APPROVED');
});
