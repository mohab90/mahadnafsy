'use strict';
/**
 * QA item 35: a payroll run marked paid takes its net pay out of a box (routes/hr/payroll.js), and that withdrawal books the cost. The run's own
 * «payroll» entry is written only for advances and withholdings. Closing the month counted every paid run with no «payroll» entry as broken,
 * so a month with neither could never close. The withdrawal, or the slips paid out of a box before, now count as the run's entry; a paid run
 * with no entry at all still stops the close. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-payclose-it';
let pool; let finance; let accounting;

async function call(router, path, { email, body = {}, params = {} }) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods.post);
  assert.ok(layer, path);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { params, body, query: {}, headers: {}, tenantId: T, user: { uid: `u-${email}`, email }, staffRecord: null, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const A = 'a-pay@example.test'; const B = 'b-pay@example.test'; const C = 'c-pay@example.test';

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'box_withdrawals', 'salary_payouts', 'payroll_runs', 'accounting_close_requests', 'accounting_periods', 'financial_audit_log', 'tenant_chart_of_accounts', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
async function entry(id, refType, refId, date, amount) {
  await pool.query("INSERT INTO journal_entries (id, tenant_id, ref_type, ref_id, entry_date, description, total_debit, total_credit, posted_by, branch_id) VALUES (?, ?, ?, ?, ?, 'مرتبات', ?, ?, 'x', 'branch-online-egypt')", [id, T, refType, refId, date, amount, amount]);
  await pool.query("INSERT INTO journal_entry_lines (id, entry_id, account_code, account_name, debit, credit) VALUES (UUID(), ?, '5100', 'تكلفة رواتب الموظفين', ?, 0), (UUID(), ?, '1100', 'النقدية', 0, ?)", [id, amount, id, amount]);
}
// A month that was paid out of a box, with no advances or withholdings: what PUT /hr/payroll/:id/status PAID leaves behind.
async function paidRun(id, month, { box = false } = {}) {
  await pool.query("INSERT INTO payroll_runs (id, tenant_id, branch_id, month, year, status, total_amount, employee_count) VALUES (?, ?, 'branch-online-egypt', ?, 2026, 'PAID', 9000, 2)", [id, T, month]);
  if (!box) return;
  const date = `2026-${String(month).padStart(2, '0')}-28`;
  await entry(`je-${id}`, 'box_withdrawal', `bw-${id}`, date, 9000);
  await pool.query("INSERT INTO box_withdrawals (id, tenant_id, method, currency, amount, kind, account_code, account_name, journal_entry_id, note, withdrawn_on, idempotency_key) VALUES (?, ?, 'cash', 'EGP', 9000, 'expense', '5100', 'تكلفة رواتب الموظفين', ?, 'مرتبات', ?, ?)",
    [`bw-${id}`, T, `je-${id}`, date, `payroll-paid-${id}`]);
}
async function closeMonth(label) {
  const period = await call(accounting, '/api/admin/accounting-periods', { email: A, body: { label } });
  assert.equal(period.statusCode, 200, JSON.stringify(period.body));
  const id = period.body.id;
  const asked = await call(finance, '/api/admin/accounting-periods/:id/close-request', { email: A, params: { id }, body: { note: 'جاهزة' } });
  assert.equal(asked.statusCode, 201, JSON.stringify(asked.body));
  const approved = await call(finance, '/api/admin/accounting-periods/:id/close-request/:requestId/review', { email: B, params: { id, requestId: asked.body.id }, body: { decision: 'approve' } });
  assert.equal(approved.statusCode, 200, JSON.stringify(approved.body));
  return call(accounting, '/api/admin/accounting-periods/:id/close', { email: C, params: { id } });
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  finance = require('../../routes/finance-operations');
  accounting = require('../../routes/accounting');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?, '1100', 'النقدية', 'asset', 1), (?, '5100', 'تكلفة رواتب الموظفين', 'expense', 1)", [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a month whose pay went out of a box closes', { skip }, async () => {
  await paidRun('run-oct', 10, { box: true });
  const closed = await closeMonth('2026-10');
  assert.equal(closed.statusCode, 200, JSON.stringify(closed.body));
});

test('a paid run with no entry at all still stops the close', { skip }, async () => {
  await paidRun('run-nov', 11);
  const refused = await closeMonth('2026-11');
  assert.equal(refused.statusCode, 409, JSON.stringify(refused.body));
  assert.equal(Number(refused.body.integrity?.payroll_without_journal), 1);
});
