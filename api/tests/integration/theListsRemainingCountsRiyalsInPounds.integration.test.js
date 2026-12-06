'use strict';
/**
 * 6 Dec 2026 review (L1): «كل الباقي على عملاء الأونلاين» above the clients list (6.07 M) was below the late list's total (8.98 M) — the list's price list carried
 * no exchange rates, so a riyal or dollar balance counted 0. Real MariaDB, the real app over HTTP: a Saudi client owing riyals is in the list's «الباقي» in
 * pounds at the tenant's rate, the same pounds the late list counts. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-remaining-riyals-it';
let pool; let app; let admin;
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await require('../../lib/tenantSettings').setTenantSetting('content', { 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '50' }, { tenantId: T, actorId: 'it' });
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rr-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar) VALUES ('rr-course', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 6000, 500)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active, created_at) VALUES ('rr-sa', ?, 'RR1', 'عميلة السعودية', '966500000001', 'ONLINE_SAUDI', 1, ?)", [T, daysAgo(200)]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, course_id, course_expected) VALUES ('rr-p', ?, 'rr-sa', 100, 1300, 'SAR', 'COURSE', 'CASH', 'paid', ?, 'rr-course', 500)", [T, daysAgo(60)]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close(); await pool.end().catch(() => {});
});

test('a client owing riyals is in the list\'s «الباقي» in pounds, as on the late list', { skip }, async () => {
  const { lateClients, lateFigures } = require('../../lib/unpaidClients');
  const late = lateFigures(await lateClients(pool, { tenantId: T }), { limit: 0 }).summary;
  assert.deepEqual([late.count, late.byCurrency.EGP], [1, 5200], '400 riyals at 13');
  const list = await app.call('GET', '/api/staff/subscribers?paged=1&limit=24', { session: admin });
  assert.equal(list.status, 200, list.text);
  assert.equal(Math.round(list.body.figures.remaining), 5200);
});
