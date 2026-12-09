'use strict';
/**
 * «الدفعة المعلّقة أكتر من 3 أيام ليها مسئول» (9 Dec 2026): each active accountant is told by name, once a Cairo day, how many payments have waited more than three
 * days and for how much; a payment waiting two days, a confirmed one and a deleted one are not counted; with no accountant the managers are told.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-stalepending-it';
let pool; let stale;

async function clean() {
  for (const table of ['notifications', 'payments', 'staff', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('sub-x', ?, 'عميلة', '1022000099')", [T]);
}
const payment = (id, amount, status, daysAgo, deleted = false) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, created_at, deleted_at)
   VALUES (?, ?, 'sub-x', ?, ?, 'EGP', ?, 'COURSE', 'انستا باي 6046', DATE(NOW() - INTERVAL ? DAY), NOW() - INTERVAL ? DAY, ?)`,
  [id, T, amount, amount, status, daysAgo, daysAgo, deleted ? new Date() : null]);
const staff = (id, role, active = 1) => pool.query(
  `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, ?, ?, '0100', ?, ?, '2026-01-01')`, [id, T, id, `${id}@it.test`, role, active]);
const toldOf = async () => (await pool.query('SELECT recipient_staff_id AS who, message FROM notifications WHERE tenant_id=? AND title=? ORDER BY who', [T, stale.TITLE]))[0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  stale = require('../../lib/stalePendingPayments');
  await clean();
});
after(async () => { if (ENABLED) { await clean(); await pool.end?.().catch(() => {}); } });

test('each accountant is told once a day of the payments waiting more than three days, and nothing else is counted', { skip }, async () => {
  await staff('st-acc-1', 'accountant'); await staff('st-acc-2', 'accountant'); await staff('st-acc-old', 'accountant', 0); await staff('st-mgr', 'manager');
  await payment('p-old-1', 1000, 'pending', 5); await payment('p-old-2', 500, 'pending', 4);
  await payment('p-new', 700, 'pending', 2); await payment('p-paid', 900, 'paid', 6); await payment('p-gone', 300, 'pending', 6, true);
  const mine = (await stale.stalePendingByTenant(pool)).find(row => row.tenantId === T);
  assert.deepEqual({ count: mine.count, egp: mine.egp }, { count: 2, egp: 1500 });
  await stale.alertStalePendingPayments(pool, { today: '2026-12-09' });
  const told = await toldOf();
  assert.deepEqual(told.map(row => row.who), ['st-acc-1', 'st-acc-2'], 'the accountants only — not one who left, not the manager while there is an accountant');
  assert.match(told[0].message, /^2 دفعة .* مجموعها 1,500 جنيه/);
  await stale.alertStalePendingPayments(pool, { today: '2026-12-09' });
  assert.equal((await toldOf()).length, 2, 'a second run the same day tells nobody again');
  await stale.alertStalePendingPayments(pool, { today: '2026-12-10' });
  assert.equal((await toldOf()).length, 4, 'the next day they are told again');
});

test('with no active accountant the managers answer for them', { skip }, async () => {
  await clean();
  await staff('st-mgr', 'manager'); await staff('st-rep', 'sales');
  await payment('p-old', 800, 'pending', 4);
  await stale.alertStalePendingPayments(pool, { today: '2026-12-09' });
  assert.deepEqual((await toldOf()).map(row => row.who), ['st-mgr']);
});
