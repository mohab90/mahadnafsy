'use strict';
/**
 * 9 Dec 2026, the owner: a payment above what is left on a course «تتسجل رصيد». The price used to rise to what was paid and the extra vanished.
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

const T = 'tenant-credit-it';
let pool; let app; let admin;
const pay = (amount, extra = {}) => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin, body: { subscriber_id: 'sub-cr', payment: { paymentType: 'course', courseId: 'co-cr', amount, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'paid', courseExpected: 1000, ...extra } } });
const line = async () => (await app.call('GET', '/api/admin/clients/sub-cr/money', { session: admin })).body.items.find(item => item.item === 'co-cr');

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-cr-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-cr', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-cr', ?, 'عميل', '01066633771', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('paid in part: the price stays as booked and there is no credit', { skip }, async () => {
  const first = await pay(600);
  assert.equal(first.status, 200, first.text);
  const now = await line();
  assert.equal(now.remaining, 400);
  assert.equal(now.credit, undefined);
});

test('paid above what is left: the price stays 1000 and the extra 100 is the client\'s credit', { skip }, async () => {
  const second = await pay(500);
  assert.equal(second.status, 200, second.text);
  const now = await line();
  assert.equal(now.agreed, 1000, 'the price does not rise to what was paid');
  assert.equal(now.remaining, 0);
  assert.equal(now.credit, 100);
});
