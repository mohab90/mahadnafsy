'use strict';
/**
 * 6 Dec 2026 review (L16): «الطلبات والمدفوعات» said «إيراد الشهر 178,930» while the management page and the accounts said 178,936 — the screen converted each currency's
 * total at today's rate, they add every payment at its own pound value. Real MariaDB, the real app over HTTP: the desk's month and day in pounds are the management page's.
 * Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-orders-month-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await require('../../lib/tenantSettings').setTenantSetting('content', { 'exchange.sar_to_egp': '14', 'exchange.usd_to_egp': '50' }, { tenantId: T, actorId: 'it' });
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-om-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES ('om-s', ?, 'عميل', '01066680001', 'ONLINE_SAUDI', 1, NOW())", [T]);
  // a riyal payment whose pounds were frozen at 13 when it was posted; the rate is 14 today
  await pool.query(`INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, date) VALUES
    ('om-p1', ?, 'om-s', 1000, 'EGP', 1000, 'COURSE', 'cash', 'paid', NOW()), ('om-p2', ?, 'om-s', 100, 'SAR', 1300, 'COURSE', 'cash', 'paid', NOW())`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close(); await pool.end().catch(() => {});
});

test('the desk\'s month and today in pounds are the management page\'s, each payment at its own pound value', { skip }, async () => {
  const desk = await app.call('GET', '/api/admin/orders/page?tab=accepted&page=0&pageSize=10', { session: admin });
  assert.equal(desk.status, 200, desk.text);
  assert.equal(desk.body.stats.month.egp, 2300, '1,000 and the riyals\' frozen 1,300 — not 100 at today\'s 14');
  assert.equal(desk.body.stats.daily.at(-1).egp, 2300);
  const money = await require('../../lib/managementHub').buildSection('money', { tenantId: T, query: { range: 'month' } });
  assert.equal(money.revenue.total, desk.body.stats.month.egp);
});
