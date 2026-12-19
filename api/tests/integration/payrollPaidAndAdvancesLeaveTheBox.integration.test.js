'use strict';
/**
 * Review of 15 Nov 2026, finding 1: a payroll run marked PAID, and an advance handed over, posted «cash» in the books but never took a pound out of any cash box
 * (only the new payout and the expense form did), so the boxes screen kept showing money that had left. Both now name the box they are paid from and go through
 * the one withdrawal (lib/boxWithdrawals.js): the box goes down, the entry is posted once, an empty box refuses, and a run that was partly paid out of a box takes
 * only what is left. Real MariaDB, the real handlers. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-payroll-box-it';
const BOX = 'خزنة الدقي - كاش';
const MONTH = 8;
const YEAR = 2026;
let pool; let payroll; let payouts; let records; let currentBalances;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'audit_events', 'activity_logs', 'salary_payouts', 'box_withdrawals', 'box_balance_events', 'box_balances', 'payments', 'subscribers',
    'payroll_items', 'payroll_runs', 'payroll_period_locks', 'salary_advances', 'tenant_chart_of_accounts', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(router, method, path, { actor = 'pb-accountant', params = {}, body = {}, query = {}, branchScoped = false } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, method, path)({
    params, query, body, headers: {}, tenantId: T, user: { uid: actor, email: `${actor}@example.test` },
    staffRecord: branchScoped ? { id: actor, role: 'ACCOUNTANT', branch_id: 'branch-daqqi', permissions: ['manage_financial'] } : null,
    isSuperAdmin: !branchScoped, ip: '1', get: () => undefined,
  }, res);
  return res;
}
const status = (runId, state, body = {}, actor = 'pb-payer') => call(payroll, 'put', '/api/admin/hr/payroll/:runId/status', { actor, params: { runId }, body: { status: state, checksSeen: true, ...body } });
const boxBalance = async () => (await currentBalances(pool, { tenantId: T })).get(`${BOX}|EGP`)?.balance ?? 0;
const cashCredits = async refType => {
  const [[row]] = await pool.query(
    "SELECT COALESCE(SUM(l.credit - l.debit),0) AS net FROM journal_entry_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.tenant_id=? AND l.account_code='1100' AND e.ref_type=?", [T, refType]);
  return Number(row.net);
};
async function approvedRun(month) {
  const calc = await call(payroll, 'post', '/api/admin/hr/payroll/calculate', { actor: 'pb-calc', body: { month, year: YEAR, skip_missing_salary: true } });
  assert.equal(calc.statusCode, 200, JSON.stringify(calc.body));
  assert.equal((await status(calc.body.run.id, 'APPROVED', {}, 'pb-approver')).statusCode, 200);
  return calc.body.run.id;
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payroll = require('../../routes/hr/payroll');
  payouts = require('../../routes/hr/payouts');
  records = require('../../routes/hr/records');
  ({ currentBalances } = require('../../lib/boxBalances'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id) VALUES
       ('pb-sara', ?, 'سارة', 'pb1@x.t', '1019900001', 'SALES', 1, '2025-01-01', '2025-01-01', 6000, 'branch-daqqi'),
       ('pb-omar', ?, 'عمر', 'pb2@x.t', '1019900002', 'SALES', 1, '2025-01-01', '2025-01-01', 4000, 'branch-daqqi')`, [T, T]);
  await pool.query("INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?, '1100', 'نقدية وبنوك', 'asset', 1), (?, '1300', 'سلف', 'asset', 1)", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-pb-1', ?, 'عميل', '1019900010', 'DAQQI', 'branch-daqqi')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('pb-p-1', ?, 'sub-pb-1', 30000, 30000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [T, BOX]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a run is not marked PAID without the box its salaries leave; with one, the box goes down by the net and the cash is booked once', { skip }, async () => {
  const runId = await approvedRun(MONTH);
  const noBox = await status(runId, 'PAID');
  assert.equal(noBox.statusCode, 409, JSON.stringify(noBox.body));
  assert.equal(noBox.body.code, 'PAYROLL_BOX_REQUIRED');
  assert.equal((await pool.query('SELECT status FROM payroll_runs WHERE id=?', [runId]))[0][0].status, 'APPROVED', 'still approved: nothing half done');
  assert.equal(await boxBalance(), 30000);

  const paid = await status(runId, 'PAID', { box: BOX, currency: 'EGP' });
  assert.equal(paid.statusCode, 200, JSON.stringify(paid.body));
  assert.equal(await boxBalance(), 20000, 'the box lost the 10,000 net of the run');
  const cashBooked = (await cashCredits('box_withdrawal')) + (await cashCredits('payroll'));
  assert.equal(cashBooked, 10000, 'cash is credited once, not once by the withdrawal and again by the run');
});

test('an empty box refuses the run and leaves it approved; a run partly paid out of a box takes only what is left', { skip }, async () => {
  await pool.query('DELETE FROM payroll_items WHERE tenant_id=?', [T]);
  await pool.query('DELETE FROM payroll_runs WHERE tenant_id=?', [T]);
  const runId = await approvedRun(MONTH + 1);
  const empty = await status(runId, 'PAID', { box: 'خزنة فاضية', currency: 'EGP' });
  assert.equal(empty.statusCode, 409, JSON.stringify(empty.body));
  assert.equal(empty.body.code, 'BOX_INSUFFICIENT');
  assert.equal((await pool.query('SELECT status FROM payroll_runs WHERE id=?', [runId]))[0][0].status, 'APPROVED');

  const before = await boxBalance();
  const part = await call(payouts, 'post', '/api/admin/hr/payouts', { actor: 'pb-payer', body: { payee: 'employee', staffId: 'pb-sara', month: MONTH + 1, year: YEAR, method: BOX, currency: 'EGP' } });
  assert.equal(part.statusCode, 200, JSON.stringify(part.body));
  assert.equal(await boxBalance(), before - 6000);
  const rest = await status(runId, 'PAID', { box: BOX, currency: 'EGP' });
  assert.equal(rest.statusCode, 200, JSON.stringify(rest.body));
  assert.equal(await boxBalance(), before - 10000, 'Sara was paid 6,000 already: the run takes Omar\'s 4,000 only');
});

test('an advance is handed over from a named box: the box goes down by it, the entry debits 1300 once; without a box, or from an empty one, it is refused', { skip }, async () => {
  await pool.query(
    `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, status, approved_by, deduct_month, deduct_year)
     VALUES ('pb-adv-1', ?, 'pb-omar', 1500, 'EGP', 'APPROVED', 'pb-approver', 11, 2026)`, [T]);
  const advance = body => call(records, 'put', '/api/admin/hr/advances/:advId/disburse', { actor: 'pb-payer', params: { advId: 'pb-adv-1' }, body });
  const noBox = await advance({});
  assert.equal(noBox.statusCode, 409, JSON.stringify(noBox.body));
  assert.equal(noBox.body.code, 'ADVANCE_BOX_REQUIRED');
  const empty = await advance({ box: 'خزنة فاضية', currency: 'EGP' });
  assert.equal(empty.statusCode, 409, JSON.stringify(empty.body));
  assert.equal(empty.body.code, 'BOX_INSUFFICIENT');
  assert.equal((await pool.query("SELECT status FROM salary_advances WHERE id='pb-adv-1'"))[0][0].status, 'APPROVED');

  const before = await boxBalance();
  const done = await advance({ box: BOX, currency: 'EGP' });
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
  assert.equal(await boxBalance(), before - 1500, 'the box lost the advance');
  const [[debit]] = await pool.query("SELECT COALESCE(SUM(l.debit - l.credit),0) AS net FROM journal_entry_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.tenant_id=? AND l.account_code='1300'", [T]);
  assert.equal(Number(debit.net), 1500, 'the receivable is booked once');
  assert.equal((await pool.query("SELECT status FROM salary_advances WHERE id='pb-adv-1'"))[0][0].status, 'DISBURSED');
});
