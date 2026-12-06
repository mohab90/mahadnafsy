'use strict';
/**
 * Saving a payroll line by hand on values nobody changed leaves its net where the run put it. The run's gross includes the
 * weekly day off that was worked (overtime pay); the override used to leave it out and paid that much less than the run. Runs only
 * with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-payroll-override-ot-it';
let pool; let router;

async function clean() {
  for (const table of ['journal_entries', 'financial_audit_log', 'payroll_items', 'payroll_runs', 'payroll_period_locks', 'attendance_logs',
    'employee_bonuses', 'salary_structures', 'audit_logs', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, path, { params = {}, body = {} }) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(method, path)({ params, query: {}, body, headers: {}, tenantId: T, user: { uid: 'hr-x', email: 'hr-x@example.test' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/hr/payroll');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('ot-a', ?, 'أ', 'ot-a@x.t', '1019000001', 'SALES', 1, '2025-01-01')", [T]);
  await pool.query(
    `INSERT INTO salary_structures (id, tenant_id, staff_id, base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed,
       deduction_social_insurance, deduction_tax, currency, status, effective_from) VALUES ('ss-ot', ?, 'ot-a', 9000, 1500, 0, 0, 0, 200, 100, 'EGP', 'APPROVED', '2026-01-01')`, [T]);
  await pool.query(
    `INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, source, overtime_days) VALUES
       ('al-ot-1', ?, 'ot-a', '2026-10-02', 'PRESENT', 'MANUAL_ENTRY', 1), ('al-ot-2', ?, 'ot-a', '2026-10-09', 'PRESENT', 'MANUAL_ENTRY', 1)`, [T, T]);
  await pool.query(
    `INSERT INTO employee_bonuses (id, tenant_id, staff_id, amount, type, status, currency, for_month, for_year) VALUES
       ('bn-ot-1', ?, 'ot-a', 300, 'bonus', 'APPROVED', 'EGP', 10, 2026), ('bn-ot-2', ?, 'ot-a', 50, 'deduction', 'APPROVED', 'EGP', 10, 2026)`, [T, T]);
});

after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a hand override on unchanged values keeps the run\'s net, overtime pay included', { skip }, async () => {
  const run = await call('post', '/api/admin/hr/payroll/calculate', { body: { month: 10, year: 2026, skip_missing_salary: true } });
  assert.equal(run.statusCode, 200, JSON.stringify(run.body));
  const item = run.body.items.find(entry => entry.staff_id === 'ot-a');
  // 9000 + 1500 + 2 days at 300 + 300 bonus - 50 manual deduction - 200 insurance - 100 tax
  assert.equal(Number(item.net_salary), 11050);
  assert.equal(Number(item.other_deductions), 350);
  const same = await call('put', '/api/admin/hr/payroll/items/:itemId', { params: { itemId: item.id }, body: { bonus: 300, other_deductions: 350 } });
  assert.equal(same.statusCode, 200, JSON.stringify(same.body));
  assert.equal(same.body.net_salary, 11050, 'the override on unchanged values is the run\'s net');
  const more = await call('put', '/api/admin/hr/payroll/items/:itemId', { params: { itemId: item.id }, body: { bonus: 400, other_deductions: 350 } });
  assert.equal(more.statusCode, 400, 'a changed bonus needs its reason (S7)');
  assert.equal(more.body.code, 'PAYROLL_OVERRIDE_REASON');
  const reasoned = await call('put', '/api/admin/hr/payroll/items/:itemId', { params: { itemId: item.id }, body: { bonus: 400, bonus_note: 'شغل إضافي', other_deductions: 350 } });
  assert.equal(reasoned.statusCode, 200, JSON.stringify(reasoned.body));
  assert.equal(reasoned.body.net_salary, 11150, 'a changed bonus moves the net by that much and no more');
});
