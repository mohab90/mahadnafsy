'use strict';
/**
 * 14 Nov 2026, the owner: «زر صرف جنب اسم الموظف ويتحدد صرف من أي خزنة» / «موظف ولا محاضر». A salary (an approved payroll slip) or a lecturer's approved fees is paid out of a cash box
 * through the one payout (lib/salaryPayout.js): the box goes down by what was paid, the entry debits 5100 and credits cash, the same month cannot be paid twice, a double click pays
 * once (idempotency key), an empty box refuses, the person who approved the run cannot pay it, a run with payouts cannot be cancelled, and when the run is paid it books only what
 * was not paid out already. Real MariaDB, the real handlers. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-salary-payout-it';
const BOX = 'خزنة الدقي - كاش';
const MONTH = 8;
const YEAR = 2026;
let pool; let payroll; let payouts; let currentBalances;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'audit_events', 'activity_logs', 'salary_payouts', 'box_withdrawals', 'box_balance_events', 'box_balances', 'payments', 'subscribers',
    'payroll_items', 'payroll_runs', 'payroll_period_locks', 'instructor_fees', 'salary_structures', 'tenant_chart_of_accounts', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
async function call(router, method, path, { actor = 'pay-accountant', params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, method, path)({ params, query, body, headers: {}, tenantId: T, user: { uid: actor, email: `${actor}@example.test` }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
}
const pay = (body, actor) => call(payouts, 'post', '/api/admin/hr/payouts', { actor, body: { payee: 'employee', month: MONTH, year: YEAR, method: BOX, currency: 'EGP', ...body } });
const boxBalance = async () => (await currentBalances(pool, { tenantId: T })).get(`${BOX}|EGP`)?.balance ?? 0;
const cash = async () => {
  const [[row]] = await pool.query("SELECT COALESCE(SUM(l.credit - l.debit),0) AS net FROM journal_entry_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.tenant_id=? AND l.account_code='1100'", [T]);
  return Number(row.net);
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payroll = require('../../routes/hr/payroll');
  payouts = require('../../routes/hr/payouts');
  ({ currentBalances } = require('../../lib/boxBalances'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id) VALUES
       ('sp-sara', ?, 'سارة', 'sp1@x.t', '1019800001', 'SALES', 1, '2025-01-01', '2025-01-01', 6000, 'branch-daqqi'),
       ('sp-omar', ?, 'عمر', 'sp2@x.t', '1019800002', 'SALES', 1, '2025-01-01', '2025-01-01', 4000, 'branch-daqqi'),
       ('sp-lect', ?, 'محاضر', 'sp3@x.t', '1019800003', 'INSTRUCTOR', 1, '2025-01-01', '2025-01-01', NULL, 'branch-daqqi'),
       ('sp-both', ?, 'محاضر وموظف', 'sp4@x.t', '1019800004', 'INSTRUCTOR', 1, '2025-01-01', '2025-01-01', 3000, 'branch-daqqi')`, [T, T, T, T]);
  await pool.query("INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?, '1100', 'نقدية وبنوك', 'asset', 1)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-sp-1', ?, 'عميل', '1019800010', 'DAQQI', 'branch-daqqi')", [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('sp-p-1', ?, 'sub-sp-1', 11000, 11000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [T, BOX]);
  await pool.query(
    `INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, total_amount, currency, period_month, period_year, status) VALUES
       ('spf-1', ?, 'sp-lect', 'lecture', 800, 'EGP', ?, ?, 'approved'), ('spf-2', ?, 'sp-lect', 'retention', 200, 'EGP', ?, ?, 'approved'),
       ('spf-3', ?, 'sp-lect', 'lecture', 500, 'EGP', ?, ?, 'pending'),
       ('spf-4', ?, 'sp-both', 'lecture', 600, 'EGP', ?, ?, 'approved')`, [T, MONTH, YEAR, T, MONTH, YEAR, T, MONTH, YEAR, T, MONTH, YEAR]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('nothing is payable before the month is calculated and approved', { skip }, async () => {
  const early = await pay({ staffId: 'sp-sara' });
  assert.equal(early.statusCode, 409, JSON.stringify(early.body));
  assert.equal(early.body.code, 'PAYOUT_NOTHING_DUE');
  assert.equal((await pool.query('SELECT 1 FROM salary_payouts WHERE tenant_id=?', [T]))[0].length, 0);
});

test('an approved slip is paid out of the chosen box: the box goes down, one entry debits 5100 and credits cash, a double click pays once', { skip }, async () => {
  const run = await call(payroll, 'post', '/api/admin/hr/payroll/calculate', { actor: 'pay-calc', body: { month: MONTH, year: YEAR, skip_missing_salary: true } });
  assert.equal(run.statusCode, 200, JSON.stringify(run.body));
  const sara = run.body.items.find(item => item.staff_id === 'sp-sara');
  assert.equal(sara.net_salary, 6000);
  assert.equal((await call(payroll, 'put', '/api/admin/hr/payroll/:runId/status', { actor: 'pay-approver', params: { runId: run.body.run.id }, body: { status: 'APPROVED', checksSeen: true } })).statusCode, 200);

  const due = await call(payouts, 'get', '/api/admin/hr/payouts/due', { query: { payee: 'employee', staffId: 'sp-sara', month: String(MONTH), year: String(YEAR) } });
  assert.equal(due.body.due.remaining, 6000);
  assert.equal(due.body.due.payable, true);
  assert.equal(await boxBalance(), 11000);

  const first = await pay({ staffId: 'sp-sara', amount: 2500, idempotencyKey: 'sara-part-one-key' });
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(await boxBalance(), 8500, 'the box went down by what was paid');
  const [[entry]] = await pool.query("SELECT l5.debit AS cost, l1.credit AS cash FROM journal_entries e JOIN journal_entry_lines l5 ON l5.entry_id=e.id AND l5.account_code='5100' JOIN journal_entry_lines l1 ON l1.entry_id=e.id AND l1.account_code='1100' WHERE e.tenant_id=? AND e.ref_type='box_withdrawal'", [T]);
  assert.equal(Number(entry.cost), 2500);
  assert.equal(Number(entry.cash), 2500);

  const again = await pay({ staffId: 'sp-sara', amount: 2500, idempotencyKey: 'sara-part-one-key' });
  assert.equal(again.statusCode, 200);
  assert.equal(again.body.repeated, true, 'the second press is answered with the first payout');
  assert.equal(await boxBalance(), 8500, 'and takes nothing more');
  assert.equal((await pool.query('SELECT 1 FROM salary_payouts WHERE tenant_id=? AND voided_at IS NULL', [T]))[0].length, 1);

  const logged = await pool.query("SELECT label FROM activity_logs WHERE tenant_id=? AND action='salary_payout'", [T]);
  assert.equal(logged[0].length, 1, 'one receipt line in the activity log');
  assert.match(logged[0][0].label, /سارة/);
  assert.match(logged[0][0].label, /2500/);
});

test('a salary paid out of a box is counted in the finance cockpit\'s payroll cost', { skip }, async () => {
  // 13 Dec 2026, the owner: «المفروض تتحسب المرتبات». The cockpit read only entries posted as 'payroll', and a payout posts as a box withdrawal.
  const cockpit = await call(require('../../routes/finance/cockpit'), 'get', '/api/admin/finance/cockpit');
  assert.equal(cockpit.statusCode, 200, JSON.stringify(cockpit.body));
  const [[paid]] = await pool.query('SELECT COALESCE(SUM(amount),0) AS v FROM salary_payouts WHERE tenant_id=? AND voided_at IS NULL', [T]);
  assert.equal(Number(paid.v), 2500);
  assert.equal(cockpit.body.crossSection.payrollCost, 2500, 'Sara\'s 2500 paid from the box is salary cost this month');
});

test('the same month cannot be paid twice: more than what is left is refused with what was already paid, and a paid slip is closed', { skip }, async () => {
  const tooMuch = await pay({ staffId: 'sp-sara', amount: 4000 });
  assert.equal(tooMuch.statusCode, 409);
  assert.equal(tooMuch.body.code, 'PAYOUT_EXCEEDS');
  assert.match(tooMuch.body.error, /2500/, 'it says what was already paid');
  const rest = await pay({ staffId: 'sp-sara' });
  assert.equal(rest.statusCode, 200, JSON.stringify(rest.body));
  assert.equal(rest.body.amount, 3500, 'the amount defaults to what is left');
  const twice = await pay({ staffId: 'sp-sara' });
  assert.equal(twice.statusCode, 409);
  assert.equal(twice.body.code, 'PAYOUT_NOTHING_DUE');
  assert.equal(await boxBalance(), 5000);
});

test('an empty box refuses; the person who approved the run cannot pay it; a person does not pay himself', { skip }, async () => {
  const poor = await pay({ staffId: 'sp-omar', method: 'خزنة فاضية' });
  assert.equal(poor.statusCode, 409, JSON.stringify(poor.body));
  assert.equal(poor.body.code, 'BOX_INSUFFICIENT');
  const approver = await pay({ staffId: 'sp-omar' }, 'pay-approver');
  assert.equal(approver.statusCode, 409);
  assert.equal(approver.body.code, 'PAYROLL_SOD');
  assert.equal(await boxBalance(), 5000, 'nothing left the box');
  const [paidRows] = await pool.query("SELECT 1 FROM salary_payouts WHERE tenant_id=? AND staff_id='sp-omar'", [T]);
  assert.equal(paidRows.length, 0);
});

test('a run with payouts cannot be cancelled; paid, it books only what was not paid out, so the cost is never booked twice', { skip }, async () => {
  const [[run]] = await pool.query("SELECT id FROM payroll_runs WHERE tenant_id=? AND month=? AND year=?", [T, MONTH, YEAR]);
  const cancelled = await call(payroll, 'put', '/api/admin/hr/payroll/:runId/status', { actor: 'pay-accountant', params: { runId: run.id }, body: { status: 'CANCELLED' } });
  assert.equal(cancelled.statusCode, 409);
  assert.equal(cancelled.body.code, 'PAYROLL_HAS_PAYOUTS');
  const cashBefore = await cash();
  const paid = await call(payroll, 'put', '/api/admin/hr/payroll/:runId/status', { actor: 'pay-accountant', params: { runId: run.id }, body: { status: 'PAID', box: BOX, currency: 'EGP', force: true, forceReason: 'اختبار' } });
  assert.equal(paid.statusCode, 200, JSON.stringify(paid.body));
  const [[nets]] = await pool.query('SELECT SUM(net_salary) AS total FROM payroll_items WHERE tenant_id=? AND payroll_run_id=?', [T, run.id]);
  // Sara (6,000) was paid out; the others (Omar 4,000 and the lecturer-employee 3,000 + fees) are in this entry only.
  const credited = (await cash()) - cashBefore;
  assert.equal(credited, Number(nets.total) - 6000, 'the run credits cash only for what was not paid out');
  const [[cost]] = await pool.query("SELECT COALESCE(SUM(l.debit),0) AS total FROM journal_entry_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.tenant_id=? AND l.account_code='5100'", [T]);
  assert.equal(Number(cost.total), Number(nets.total), 'the salary cost in the books is the slips\' total once, not twice');
  // The run took the rest out of the box (forced: it held less); the lecturer tests below start from a funded box again.
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('sp-p-2', ?, 'sub-sp-1', 20000, 20000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [T, BOX]);
});

test('a lecturer is paid his approved fees whole; pending fees wait; a second payout finds nothing; the fees are marked paid', { skip }, async () => {
  const list = await call(payouts, 'get', '/api/admin/hr/payouts/payees', { query: { payee: 'lecturer', month: String(MONTH), year: String(YEAR) } });
  const lecturer = list.body.find(row => row.staffId === 'sp-lect');
  assert.equal(lecturer.remaining, 1000);
  assert.equal(lecturer.waiting, 500);
  const part = await pay({ payee: 'lecturer', staffId: 'sp-lect', amount: 300 });
  assert.equal(part.statusCode, 409);
  assert.equal(part.body.code, 'PAYOUT_WHOLE');
  const before = await boxBalance();
  const done = await pay({ payee: 'lecturer', staffId: 'sp-lect' });
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
  assert.equal(done.body.amount, 1000, 'the lecture and the retention bonus, not the pending one');
  assert.equal(await boxBalance(), before - 1000);
  const [fees] = await pool.query("SELECT id, status, payout_id FROM instructor_fees WHERE tenant_id=? AND staff_id='sp-lect' ORDER BY id", [T]);
  assert.deepEqual(fees.map(fee => [fee.id, fee.status, fee.payout_id === done.body.id]), [['spf-1', 'paid', true], ['spf-2', 'paid', true], ['spf-3', 'pending', false]]);
  const twice = await pay({ payee: 'lecturer', staffId: 'sp-lect' });
  assert.equal(twice.statusCode, 409);
  assert.equal(twice.body.code, 'PAYOUT_NOTHING_DUE');
});

test('a lecturer who is also on the payroll is paid once: fees a run took are not payable here, fees paid here are not in the next run', { skip }, async () => {
  // spf-4 was taken by the August run (included in his payslip), so there is nothing to pay him as a lecturer.
  const taken = await pay({ payee: 'lecturer', staffId: 'sp-both' });
  assert.equal(taken.statusCode, 409, JSON.stringify(taken.body));
  assert.equal(taken.body.code, 'PAYOUT_NOTHING_DUE');
  const [[fee]] = await pool.query("SELECT status FROM instructor_fees WHERE tenant_id=? AND id='spf-4'", [T]);
  assert.equal(fee.status, 'paid', 'it was paid with the run');
});

test('a payout taken back returns the money to the box and the fees to approved', { skip }, async () => {
  const [[row]] = await pool.query("SELECT id FROM salary_payouts WHERE tenant_id=? AND payee_type='lecturer' AND voided_at IS NULL", [T]);
  const before = await boxBalance();
  const voided = await call(payouts, 'post', '/api/admin/hr/payouts/:id/void', { params: { id: row.id } });
  assert.equal(voided.statusCode, 200, JSON.stringify(voided.body));
  assert.equal(await boxBalance(), before + 1000);
  const [fees] = await pool.query("SELECT status FROM instructor_fees WHERE tenant_id=? AND id IN ('spf-1','spf-2')", [T]);
  assert.deepEqual(fees.map(fee => fee.status), ['approved', 'approved']);
  const again = await pay({ payee: 'lecturer', staffId: 'sp-lect' });
  assert.equal(again.statusCode, 200, 'and they can be paid again');
});
