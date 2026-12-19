'use strict';
/**
 * 15 Nov 2026, the owner: a branch's accountant or manager pays the salaries (payout, run PAID, advances) of THEIR branch's employees from THEIR branch's cash box; the main
 * books keep paying everyone. The server enforces it: a Dokki accountant cannot pay a Tagamoa employee, use another branch's box, or move another branch's run. Real MariaDB,
 * the real handlers. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-branch-pay-it';
const DOKKI_BOX = 'خزنة الدقي - كاش';
const TAGAMOA_BOX = 'تحويلات التجمع';
const MONTH = 8; const YEAR = 2026;
let pool; let payroll; let payouts; let records;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'audit_events', 'activity_logs', 'salary_payouts', 'box_withdrawals', 'box_balance_events', 'box_balances', 'payments', 'subscribers',
    'payroll_items', 'payroll_runs', 'payroll_period_locks', 'salary_advances', 'tenant_chart_of_accounts', 'staff']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const handler = (router, method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;
const MAIN = { actor: 'bp-main', staff: null };
const DOKKI = { actor: 'bp-dokki', staff: { id: 'bp-dokki', name: 'محاسب الدقي', role: 'ACCOUNTANT', data_scope: 'branch:DAQQI', permissions_json: '["manage_financial","view_financial"]' } };
async function call(router, method, path, { who = MAIN, params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  await handler(router, method, path)({
    params, query, body, headers: {}, tenantId: T, user: { uid: who.actor, email: `${who.actor}@example.test` },
    staffRecord: who.staff, isSuperAdmin: !who.staff, ip: '1', get: () => undefined,
  }, res);
  return res;
}
const status = (runId, state, who, body = {}) => call(payroll, 'put', '/api/admin/hr/payroll/:runId/status', { who, params: { runId }, body: { status: state, checksSeen: true, ...body } });
const pay = (staffId, method, who = DOKKI) => call(payouts, 'post', '/api/admin/hr/payouts', { who, body: { payee: 'employee', staffId, month: MONTH, year: YEAR, method, currency: 'EGP' } });
let dokkiRun; let tagamoaRun;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  payroll = require('../../routes/hr/payroll'); payouts = require('../../routes/hr/payouts'); records = require('../../routes/hr/records');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, hire_date, base_salary, branch_id) VALUES
       ('bp-emp-d', ?, 'موظفة الدقي', 'bp1@x.t', '1019900201', 'SALES', 1, '2025-01-01', '2025-01-01', 4000, 'branch-daqqi'),
       ('bp-emp-t', ?, 'موظف التجمع', 'bp2@x.t', '1019900202', 'SALES', 1, '2025-01-01', '2025-01-01', 3000, 'branch-tagamoa')`, [T, T]);
  await pool.query("INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?, '1100', 'نقدية وبنوك', 'asset', 1), (?, '1300', 'سلف', 'asset', 1)", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-bp-1', ?, 'عميل', '1019900210', 'DAQQI', 'branch-daqqi')", [T]);
  for (const [id, box] of [['bp-p-1', DOKKI_BOX], ['bp-p-2', TAGAMOA_BOX]]) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
       VALUES (?, ?, 'sub-bp-1', 20000, 20000, 'EGP', 'paid', 'OTHER', ?, NOW(), 'branch-daqqi', NOW())`, [id, T, box]);
  }
  for (const branch of ['branch-daqqi', 'branch-tagamoa']) {
    const calc = await call(payroll, 'post', '/api/admin/hr/payroll/calculate', { who: { actor: 'bp-calc', staff: null }, body: { month: MONTH, year: YEAR, branch_id: branch } });
    assert.equal(calc.statusCode, 200, JSON.stringify(calc.body));
    assert.equal((await status(calc.body.run.id, 'APPROVED', { actor: 'bp-approver', staff: null })).statusCode, 200);
    if (branch === 'branch-daqqi') dokkiRun = calc.body.run.id; else tagamoaRun = calc.body.run.id;
  }
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a Dokki accountant pays a Dokki employee from the Dokki box, and nobody else\'s, from nobody else\'s', { skip }, async () => {
  const other = await pay('bp-emp-t', DOKKI_BOX);
  assert.equal(other.statusCode, 403, JSON.stringify(other.body));
  assert.equal(other.body.code, 'PAY_OTHER_BRANCH');
  const wrongBox = await pay('bp-emp-d', TAGAMOA_BOX);
  assert.equal(wrongBox.statusCode, 403, JSON.stringify(wrongBox.body));
  assert.equal(wrongBox.body.code, 'BOX_OTHER_BRANCH');
  const ok = await pay('bp-emp-d', DOKKI_BOX);
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.amount, 4000);
  assert.equal((await pay('bp-emp-t', TAGAMOA_BOX, MAIN)).statusCode, 200, 'the main books still pay anyone from any box');
});

test('a branch accountant sees only its own people, and takes back only its own payouts', { skip }, async () => {
  const people = await call(payouts, 'get', '/api/admin/hr/payouts/payees', { who: DOKKI, query: { payee: 'employee', month: String(MONTH), year: String(YEAR) } });
  assert.deepEqual(people.body.map(person => person.staffId), ['bp-emp-d']);
  const due = await call(payouts, 'get', '/api/admin/hr/payouts/due', { who: DOKKI, query: { payee: 'employee', staffId: 'bp-emp-t', month: String(MONTH), year: String(YEAR) } });
  assert.equal(due.statusCode, 403);
  const [[theirs]] = await pool.query("SELECT id FROM salary_payouts WHERE tenant_id=? AND staff_id='bp-emp-t'", [T]);
  const voided = await call(payouts, 'post', '/api/admin/hr/payouts/:id/void', { who: DOKKI, params: { id: theirs.id } });
  assert.equal(voided.statusCode, 403, JSON.stringify(voided.body));
});

test('a branch accountant marks its own branch\'s run paid from its own box, not another branch\'s run', { skip }, async () => {
  const other = await status(tagamoaRun, 'PAID', DOKKI, { box: DOKKI_BOX });
  assert.equal(other.statusCode, 403, JSON.stringify(other.body));
  assert.equal((await pool.query('SELECT status FROM payroll_runs WHERE id=?', [dokkiRun]))[0][0].status, 'APPROVED');
  // Her 4,000 was already paid out: the run has nothing left to take from a box, so it needs none to be paid.
  assert.equal((await status(dokkiRun, 'PAID', DOKKI, { box: DOKKI_BOX })).statusCode, 200);
});

test('a branch accountant hands an advance of its own branch from its own box only', { skip }, async () => {
  await pool.query(
    `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, status, approved_by, deduct_month, deduct_year) VALUES
       ('bp-adv-d', ?, 'bp-emp-d', 500, 'EGP', 'APPROVED', 'bp-other', 11, 2026), ('bp-adv-t', ?, 'bp-emp-t', 500, 'EGP', 'APPROVED', 'bp-other', 11, 2026)`, [T, T]);
  const disburse = (id, box) => call(records, 'put', '/api/admin/hr/advances/:advId/disburse', { who: DOKKI, params: { advId: id }, body: { box, currency: 'EGP' } });
  assert.notEqual((await disburse('bp-adv-t', DOKKI_BOX)).statusCode, 200, 'another branch\'s employee');
  const wrongBox = await disburse('bp-adv-d', TAGAMOA_BOX);
  assert.equal(wrongBox.statusCode, 403, JSON.stringify(wrongBox.body));
  const done = await disburse('bp-adv-d', DOKKI_BOX);
  assert.equal(done.statusCode, 200, JSON.stringify(done.body));
});
