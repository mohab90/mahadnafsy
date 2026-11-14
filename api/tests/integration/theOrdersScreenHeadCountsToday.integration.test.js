'use strict';
/**
 * 14 Nov 2026, QA of the merged code: the head of «الطلبات والمدفوعات» (إيراد اليوم, إيراد الشهر, the seven-day chart) was always 0. GET /api/admin/orders/page asks the database for
 * the day cells in the SELECT list, and the helper that runs the question on both halves put the values of those placeholders AFTER the tenant's — so the tenant was compared
 * with a date and nothing matched. Money paid today must show in today's cell, the last cell of the chart and the month. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-head-today-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-ht-1', ?, 'عميلة', '01055500001', 'ht1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, created_at)
     VALUES ('ord-ht-1', ?, 'course', 'it-1', 'كورس', 1234, 'EGP', 'cash', 'عميلة', 'paid', 'sub-ht-1', UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ht-admin', role: 'ADMIN', name: 'مدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('money paid today is in today\'s cell, the last day of the chart and the month', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/orders/page', { session: admin });
  assert.equal(res.status, 200, res.text);
  const { stats } = res.body;
  assert.equal(stats.today.EGP, 1234, 'إيراد اليوم');
  assert.equal(stats.month.EGP, 1234, 'إيراد الشهر');
  assert.equal(stats.daily.length, 7);
  assert.equal(stats.daily[6].EGP, 1234, 'the last bar of the chart is today');
  assert.equal(stats.daily.slice(0, 6).reduce((sum, day) => sum + Number(day.EGP || 0), 0), 0, 'the six days before it are empty');
});
