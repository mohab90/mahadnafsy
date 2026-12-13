'use strict';
/**
 * 13 Dec 2026, the owner (decision 6): «مينفعش أصلا يكون له رصيد بيكون باقي حاجات بسيطه من فرق تحويلات يعني اي فرق اقل من ٢٠٠ جنيه مينحسبش رصيد ، بالنسبه لكورس مشترك فيه
 * يقدر يعمل اعاده شراء بخصم ٥٠٪ من سعره». A leftover under 200 EGP above the price is not the client's credit (lib/smallLeftover.js); the price never rises to
 * what was paid (9 Dec 2026); a course the client holds is bought again with «إعادة» at half its price (lib/courseRetake.js).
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

test('a leftover under 200 EGP above the price is taken, the price stays 1000, and it is not a balance', { skip }, async () => {
  const second = await pay(500);
  assert.equal(second.status, 200, second.text);
  const now = await line();
  assert.equal(now.agreed, 1000, 'the price does not rise to what was paid');
  assert.equal(now.remaining, 0);
  assert.equal(now.credit, undefined, 'a 100 EGP leftover is not the client\'s credit');
});

test('200 EGP or more above the price still shows, as before', { skip }, async () => {
  const third = await pay(200);
  assert.equal(third.status, 200, third.text);
  const now = await line();
  assert.equal(now.agreed, 1000);
  assert.equal(now.credit, 300);
});

test('the course the client holds is bought again with «إعادة» at half its price, and paying more is taken as balance', { skip }, async () => {
  const before = await line();
  const retake = await pay(800, { retake: true, courseExpected: undefined });
  assert.equal(retake.status, 200, retake.text);
  const now = await line();
  assert.equal(now.agreed, before.agreed + 500, 'the price rises by the retake\'s half price only');
  assert.equal(now.credit, (before.credit || 0) + 300, '«اقبلها وتبقي رصيد»: the 300 over is the client\'s balance');
});
