'use strict';
/** Review of 15 Nov 2026, the findings that were not money-moving fixes: a payment whose fee a payroll run holds is not voided; an instructor fee needs a convertible currency and a month; a bonus approved into a closed month says so; the approver of a lecturer's fees does not pay them. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-leftovers-it';
const BOX = 'خزنة الدقي - كاش';
let pool; let comp; let payouts; let corrections;
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(router, method, path, { actor = 'lo-acc', params = {}, body = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, method, path)({ params, query: {}, body, headers: {}, tenantId: T, user: { uid: actor, email: `${actor}@example.test` }, staffRecord: { id: actor, name: actor }, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'audit_events', 'activity_logs', 'salary_payouts', 'box_withdrawals', 'box_balance_events', 'payments', 'subscribers', 'instructor_fees', 'employee_bonuses', 'payroll_items', 'payroll_runs', 'payroll_period_locks', 'tenant_chart_of_accounts', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  comp = require('../../routes/hr/compensation'); payouts = require('../../routes/hr/payouts'); corrections = require('../../lib/paymentCorrections');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id) VALUES
       ('lo-lect', ?, 'محاضر', 'lo1@x.t', '1019800101', 'INSTRUCTOR', 1, '2025-01-01', '2025-01-01', NULL, 'branch-daqqi'),
       ('lo-emp', ?, 'موظف', 'lo2@x.t', '1019800102', 'SALES', 1, '2025-01-01', '2025-01-01', 3000, 'branch-daqqi')`, [T, T]);
  await pool.query("INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?, '1100', 'نقدية وبنوك', 'asset', 1)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-lo-1', ?, 'عميل', '1019800110', 'DAQQI', 'branch-daqqi')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('lo-p-1', ?, 'sub-lo-1', 5000, 5000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [T, BOX]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('an instructor fee refuses a currency payroll cannot convert, and gets this month when none is given', { skip }, async () => {
  const bad = await call(comp, 'post', '/api/admin/hr/instructor-fees', { body: { staff_id: 'lo-lect', fixed_amount: 100, currency: 'XYZ' } });
  assert.equal(bad.statusCode, 400);
  const ok = await call(comp, 'post', '/api/admin/hr/instructor-fees', { body: { staff_id: 'lo-lect', fixed_amount: 100, currency: 'egp' } });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.period_month >= 1 && ok.body.period_year >= 2026, 'filed in a month');
  assert.equal(ok.body.currency, 'EGP');
});

test('whoever approved a lecturer\'s fees cannot pay them out; someone else can', { skip }, async () => {
  await pool.query("INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, total_amount, currency, period_month, period_year, status, approved_by) VALUES ('lo-f1', ?, 'lo-lect', 'lecture', 400, 'EGP', 7, 2026, 'approved', 'lo-approver')", [T]);
  const body = { payee: 'lecturer', staffId: 'lo-lect', month: 7, year: 2026, method: BOX, currency: 'EGP' };
  const same = await call(payouts, 'post', '/api/admin/hr/payouts', { actor: 'lo-approver', body });
  assert.equal(same.statusCode, 409, JSON.stringify(same.body));
  assert.equal(same.body.code, 'PAYROLL_SOD');
  assert.equal((await call(payouts, 'post', '/api/admin/hr/payouts', { actor: 'lo-other', body })).statusCode, 200);
});

test('a bonus approved into a month whose run is approved moves to the next open month and says so (QA 43)', { skip }, async () => {
  await pool.query("INSERT INTO payroll_runs (id, tenant_id, branch_id, month, year, status) VALUES ('lo-run', ?, 'branch-all', 6, 2026, 'APPROVED')", [T]);
  await pool.query("INSERT INTO employee_bonuses (id, tenant_id, staff_id, type, amount, currency, status, for_month, for_year, created_by) VALUES ('lo-b1', ?, 'lo-emp', 'bonus', 200, 'EGP', 'PENDING', 6, 2026, 'lo-hr')", [T]);
  const done = await call(comp, 'put', '/api/admin/hr/bonuses/:id/status', { actor: 'lo-fin', params: { id: 'lo-b1' }, body: { status: 'APPROVED' } });
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
  assert.equal(done.body.code, 'PAYROLL_ALREADY_CLOSED');
  assert.deepEqual(done.body.movedTo, { month: 7, year: 2026 });
  const [[moved]] = await pool.query("SELECT for_month, for_year FROM employee_bonuses WHERE id='lo-b1'");
  assert.deepEqual([moved.for_month, moved.for_year], [7, 2026]);
});

test('a payment whose fee a payroll run already holds is not voided until the run is cancelled', { skip }, async () => {
  await pool.query("INSERT INTO payroll_runs (id, tenant_id, branch_id, month, year, status) VALUES ('lo-run2', ?, 'branch-daqqi', 8, 2026, 'CALCULATED')", [T]);
  await pool.query("INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, total_amount, currency, period_month, period_year, status, source_payment_id, payroll_run_id) VALUES ('lo-f2', ?, 'lo-lect', 'retention', 90, 'EGP', 8, 2026, 'included_in_payroll', 'lo-p-1', 'lo-run2')", [T]);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await assert.rejects(corrections.voidPayment(conn, { tenantId: T, paymentId: 'lo-p-1', actor: 'x', reason: 'غلط' }), error => error.code === 'IN_PAYROLL_RUN' && error.message.includes('8/2026'));
  } finally { await conn.rollback().catch(() => {}); conn.release(); }
  assert.equal((await pool.query("SELECT deleted_at FROM payments WHERE id='lo-p-1'"))[0][0].deleted_at, null);
});
