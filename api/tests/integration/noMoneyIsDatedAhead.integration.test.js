'use strict';
/**
 * 18 Dec 2026, the accountant test on a copy of the system: a payment dated on a day that has not come was refused, but an expense, a box withdrawal and an
 * incoming transfer dated 2027-12-30 were taken as they were. One rule now (lib/paymentDateWindow.js moneyDateAhead) for every money row; today still goes through.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-no-money-ahead-it';
let pool; let app; let accountant;
const AHEAD = '2099-12-30';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const table of ['expenses', 'box_withdrawals', 'incoming_transfers', 'payments']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await require('../../lib/tenantSettings').setTenantSetting('content', { 'finance.payment_methods': 'كاش||انستا باي 7720' }, { tenantId: T, actorId: 'it' });
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-nma-1', ?, 'عميلة', '01077722001', 'sub-nma-1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, is_installment, date, branch, branch_id)
     VALUES ('pay-nma-1', ?, 'sub-nma-1', 5000, 'EGP', 5000, 'OTHER', 'كاش', 'paid', 0, UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  app = await startApp(pool);
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-nma-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const post = (path, body) => app.call('POST', path, { session: accountant, body });
const expense = date => post('/api/admin/expenses', { date, description: 'ورق', amount: 50, currency: 'EGP', category: 'SUPPLIES', boxMethod: 'كاش', branchType: 'ONLINE_EGYPT' });
const withdrawal = date => post('/api/admin/finance/boxes/withdraw', { kind: 'transfer', method: 'كاش', toMethod: 'انستا باي 7720', currency: 'EGP', amount: 10, date, force: true, forceReason: 'اختبار' });
const transfer = (receivedOn, reference) => post('/api/admin/incoming-transfers', { amount: 10, currency: 'EGP', method: 'انستا باي 7720', reference, receivedOn });

test('an expense, a box withdrawal and an incoming transfer dated ahead are refused; dated today they are taken', { skip }, async () => {
  for (const [what, ahead, now] of [
    ['expense', () => expense(AHEAD), () => expense(today())],
    ['withdrawal', () => withdrawal(AHEAD), () => withdrawal(today())],
    ['incoming transfer', () => transfer(AHEAD, 'NMA-AHEAD-7'), () => transfer(today(), 'NMA-TODAY-3')],
  ]) {
    const refused = await ahead();
    assert.equal(refused.status, 400, `${what}: ${refused.text}`);
    assert.match(refused.body.error, /لسه ماجاش/, what);
    const taken = await now();
    assert.equal(taken.status, 200, `${what} today: ${taken.text}`);
  }
  const [[rows]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM expenses WHERE tenant_id=? AND date > CURDATE() + INTERVAL 1 DAY)
          + (SELECT COUNT(*) FROM box_withdrawals WHERE tenant_id=? AND withdrawn_on > CURDATE() + INTERVAL 1 DAY)
          + (SELECT COUNT(*) FROM incoming_transfers WHERE tenant_id=? AND reference='NMA-AHEAD-7') AS n`, [T, T, T]);
  assert.equal(Number(rows.n), 0, 'nothing dated ahead was written');
});
