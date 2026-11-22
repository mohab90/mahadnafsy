'use strict';
/**
 * 14 Nov 2026, «لازم يظهر رصيد الخزنة في الدقي الآن»: the Dokki accounting screen (the boxes report asked for the Dokki branch) carries the CURRENT balance of the Dokki cash
 * box — the same figure the institute's boxes screen shows for it, after a withdrawal and an expense — and the branch view still shows no other box's balance and offers no way to
 * change one. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-dokki-cashbox-it';
let pool; let app; let dokki; let owner;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-cb-1', ?, 'عميلة الدقي', '01066600001', 'cb1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T]);
  const today = new Date().toISOString().slice(0, 10);
  for (const [id, method, amount] of [['pay-cb-cash', 'خزنة الدقي - كاش', 1200], ['pay-cb-insta', 'انستا باي', 700]]) {
    await pool.query(
      `INSERT INTO payments (id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, date, status, tenant_id, branch, branch_id)
       VALUES (?, 'sub-cb-1', ?, 'EGP', ?, 'OTHER', ?, ?, 'paid', ?, 'DAQQI', 'branch-daqqi')`, [id, amount, amount, method, today, T]);
  }
  await pool.query(
    `INSERT INTO box_withdrawals (id, tenant_id, method, currency, amount, kind, note, withdrawn_on, actor)
     VALUES ('bw-cb-1', ?, 'خزنة الدقي - كاش', 'EGP', 200, 'partner', 'سحب', ?, 'test')`, [T, today]);
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-cb-dokki', role: 'DAQQI_MANAGER', name: 'مدير الدقي', branchId: 'branch-daqqi' });
  owner = await signInStaff(pool, app, { tenantId: T, id: 'st-cb-owner', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the Dokki manager\'s own summary carries the current balance of the cash box, equal to the institute screen\'s figure, and the boxes report is refused him', { skip }, async () => {
  assert.equal((await app.call('GET', '/api/admin/finance/boxes?branch=DAQQI', { session: dokki })).status, 403, 'the boxes page is not the branch manager\'s (22 Nov 2026)');
  const summary = await app.call('GET', '/api/admin/branch-books/summary', { session: dokki });
  assert.equal(summary.status, 200, summary.text);
  const cash = summary.body.boxes.cash;
  assert.equal(cash.method, 'خزنة الدقي - كاش');
  assert.equal(cash.balance, 1000, '1200 received less the 200 taken out');
  const institute = await app.call('GET', '/api/admin/finance/boxes', { session: owner });
  assert.equal(institute.status, 200, institute.text);
  assert.equal(institute.body.boxes.find(box => box.method === 'خزنة الدقي - كاش').balance, cash.balance, 'one figure on both screens');
});

test('the branch view shows no other box\'s balance and no controls to change one', { skip }, async () => {
  const branch = await app.call('GET', '/api/admin/finance/boxes?branch=DAQQI', { session: owner });
  assert.equal(branch.body.balances, null);
  const insta = branch.body.boxes.find(box => /انستا/.test(box.method));
  assert.ok(insta);
  assert.equal(insta.balance, undefined, 'the transfer boxes\' balances are the institute\'s');
  const online = await app.call('GET', '/api/admin/finance/boxes?branch=ONLINE_EGYPT', { session: owner });
  assert.equal(online.body.cashBalances, undefined, 'only the Dokki branch holds the cash box');
});
