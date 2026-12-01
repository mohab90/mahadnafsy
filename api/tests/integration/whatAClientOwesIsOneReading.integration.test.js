'use strict';
/**
 * 1 Dec 2026, the owner: what a client owes is read from one function, the client page's, everywhere. «أرصدة مستحقة», the reminders, the statement and the weekly branch report read
 * payments.course_expected: a holder who never paid owed nothing, and a price changed on the client did not count. Real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-owes-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  for (const id of ['co-ow-1', 'co-ow-2']) await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar) VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 2000, 300)", [id, T]);
  for (const [id, branch] of [['ow-never', 'DAQQI'], ['ow-price', 'DAQQI'], ['ow-prior', 'DAQQI'], ['ow-riyal', 'ONLINE_SAUDI'], ['ow-done', 'DAQQI']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, '2026-06-01')", [id, T, id, `0106668${id.charCodeAt(5)}${id.charCodeAt(6)}`, branch, branch === 'DAQQI' ? 'branch-daqqi' : 'branch-online-saudi']);
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (?, ?, ?, 'co-ow-1', 'active', 'full', '2026-06-10')", [`en-${id}`, T, id]);
  }
  let no = 899500;
  const pay = (id, sub, amount, currency, expected, course = 'co-ow-1') => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, fx_rate_to_egp, payment_type, payment_method, status, course_expected, branch, branch_id)
     VALUES (?, ?, ?, ?, '2026-09-01', ?, ?, ?, ?, ?, 'COURSE', 'خزنة', 'paid', ?, 'DAQQI', 'branch-daqqi')`, [id, T, sub, course, no++, amount, currency, currency === 'EGP' ? amount : amount * 10, currency === 'EGP' ? 1 : 10, expected]);
  await pay('p-ow-1', 'ow-price', 500, 'EGP', 2000);
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price) VALUES (?, 'ow-price', 'co-ow-1', 1500)", [T]);
  await pay('p-ow-2', 'ow-prior', 1000, 'EGP', 2000);
  // paid before the system on ANOTHER course: it does not come off this one
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, prior_paid) VALUES (?, 'ow-prior', 'co-ow-2', 2000)", [T]);
  await pay('p-ow-3', 'ow-riyal', 100, 'SAR', 300);
  await pay('p-ow-4', 'ow-done', 2000, 'EGP', 2000);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

const pageOwes = async id => {
  const { clientMoney } = require('../../lib/clientMoney');
  return (await clientMoney(pool, { tenantId: T, subscriberId: id })).items.reduce((sum, item) => sum + item.remaining, 0);
};

test('the debts list says what each client\'s page says, holders who never paid included', { skip }, async () => {
  const { loadOutstandingBalances } = require('../../lib/outstandingBalances');
  const rows = await loadOutstandingBalances(T, null);
  const owed = Object.fromEntries(rows.map(row => [row.id, row.outstanding]));
  assert.deepEqual([owed['ow-never'], owed['ow-price'], owed['ow-prior'], owed['ow-done']], [2000, 1000, 1000, undefined]);
  for (const id of ['ow-never', 'ow-price', 'ow-prior']) assert.equal(owed[id], await pageOwes(id), id);
  const riyal = rows.find(row => row.id === 'ow-riyal');
  assert.deepEqual([riyal.outstanding, riyal.unconverted], [0, { SAR: 200 }], 'riyals with no rate set are not pounds, and are said');
});

test('the weekly report\'s aging is the same debts; the total of the statement is everybody\'s', { skip }, async () => {
  const { buildWeeklyBranchReport } = require('../../lib/weeklyBranchReport');
  const report = await buildWeeklyBranchReport({ tenantId: T, week: '2026-10-07' }, pool);
  assert.equal(report.branches.find(row => row.branch === 'DAQQI').owedEgp, 4000);
  assert.ok(report.unconverted.some(row => row.kind === 'owed' && row.currency === 'SAR' && row.amount === 200));
  const { buildFinanceStatement } = require('../../lib/financeStatement');
  const statement = await buildFinanceStatement(pool, { tenantId: T, from: '2026-10-01', to: '2026-10-31', scope: null, rates: { EGP: 1 } });
  assert.equal(statement.receivables.total, 4000);
});
