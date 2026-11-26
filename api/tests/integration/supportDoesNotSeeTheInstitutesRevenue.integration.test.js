'use strict';
/**
 * 25 Nov 2026, the owner (S7): customer service must not see the institute's total revenue. A support account sees every client, so its routes carried the totals; they
 * are refused (a route that is only a total) or answered with the total's fields at 0 and revenueHidden (lib/supportRevenue.js). The admin keeps every figure.
 * Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-default';
let pool; let app; let admin; let support;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-sr-1', ?, 'عميلة', '01066600888', 'sr1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('pay-sr-1', ?, 'sub-sr-1', 750, 750, 'EGP', 'paid', 'COURSE', 'instapay', NOW(), 'branch-online-egypt', NOW())`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-admin', role: 'ADMIN', name: 'المدير' });
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-support', role: 'SUPPORT', name: 'خدمة العملاء' });
});
after(async () => {
  if (!ENABLED) return;
  await pool.query("DELETE FROM payments WHERE id='pay-sr-1'").catch(() => {});
  await app?.close?.(); await pool.end();
});
const get = (session, path) => app.call('GET', path, { session });

test('the overview revenue and the revenue breakdown are refused to customer service and given to the admin', { skip }, async () => {
  for (const path of ['/api/admin/overview/revenue', '/api/admin/finance/revenue-breakdown']) {
    const refused = await get(support, path);
    assert.equal(refused.status, 403, `${path}: ${refused.text}`);
    // The overview revenue is the accounts' since the logic sweep (view_financial), the breakdown says why in its own words.
    assert.ok(!refused.body.totalEgp, 'no figure rides on the refusal');
    assert.equal((await get(admin, path)).status, 200, path);
  }
  assert.ok((await get(admin, '/api/admin/overview/revenue')).body.totalEgp >= 750);
});

test('a page customer service works from keeps its rows but not the institute\'s totals', { skip }, async () => {
  const register = await get(support, '/api/admin/finance/payments-register');
  assert.equal(register.status, 200, register.text);
  assert.equal(register.body.totalEgp, 0);
  assert.equal(register.body.revenueHidden, true);
  assert.ok(register.body.total >= 1, 'the rows are still there');
  assert.ok((await get(admin, '/api/admin/finance/payments-register')).body.totalEgp >= 750, 'the admin keeps the figure');

  const orders = await get(support, '/api/admin/orders/page');
  assert.equal(orders.status, 200, orders.text);
  assert.equal(orders.body.totals.EGP, 0);
  assert.equal(orders.body.stats.revenue.EGP, 0);

  const review = await get(support, '/api/admin/payments/review');
  assert.equal(review.status, 200, review.text);
  assert.ok((review.body.typeSummary || []).every(row => row.totalEGP === 0));

  // The subscriptions summary is the accounts' screen (view_financial) since the logic sweep: customer service is refused it outright.
  const subs = await get(support, '/api/admin/subscriptions-summary');
  assert.equal(subs.status, 403, subs.text);
});
