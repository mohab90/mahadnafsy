'use strict';
/**
 * A payment that takes a course above its price is the client's balance (9 Dec 2026, the owner: «تتسجل رصيد»; 13 Dec 2026: «اقبلها وتبقي رصيد»),
 * also when part of the course was paid before the system («مدفوع قبل السيستم»). The price was kept only when the payments in the system alone
 * went over it, so a client who had paid 500 before the system and 850 in it read as a 1350 course with no balance.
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

const T = 'tenant-prior-credit-it';
let pool; let app; let admin;
const pay = amount => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin, body: { subscriber_id: 'sub-ppc', payment: { paymentType: 'course', courseId: 'co-ppc', amount, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'paid', courseExpected: 1000 } } });
const line = async () => (await app.call('GET', '/api/admin/clients/sub-ppc/money', { session: admin })).body.items.find(item => item.item === 'co-ppc');

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ppc-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ppc', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-ppc', ?, 'عميل', '01066633772', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a course part paid before the system, then paid above its price, keeps its price and the extra is balance', { skip }, async () => {
  const first = await pay(400);
  assert.equal(first.status, 200, first.text);
  await require('../../lib/agreedPrice').setPriorPaid(pool, { tenantId: T, subscriberId: 'sub-ppc', courseId: 'co-ppc', amount: 500 });
  const mid = await line();
  assert.equal(mid.agreed, 1000, JSON.stringify(mid));
  assert.equal(mid.remaining, 100, JSON.stringify(mid));
  const over = await pay(450);
  assert.equal(over.status, 200, over.text);
  const now = await line();
  assert.equal(now.agreed, 1000, `the price stays 1000: ${JSON.stringify(now)}`);
  assert.equal(now.credit, 350, `500 before the system and 850 in it, on a 1000 course, is 350 of balance: ${JSON.stringify(now)}`);
});
