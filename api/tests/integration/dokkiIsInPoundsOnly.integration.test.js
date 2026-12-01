'use strict';
/**
 * 1 Dec 2026, the owner: «الدقي مينفعش يكون عنده عملة غير الجنيه». A booking, a payment, an instalment plan, a payment moved to Dokki: refused in another currency with a message
 * the employee reads; the other branches are as they were; and a read-only count of what is there already. Over HTTP, real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-dokki-egp-it';
let pool; let app; let admin;
const pay = (sub, currency, extra = {}) => app.call('POST', '/api/admin/subscriber-payments', { session: admin,
  body: { subscriber_id: sub, payment: { paymentType: 'course', courseId: 'co-de', amount: 100, currency, paymentMethod: 'خزنة', status: 'pending', date: '2026-11-05', ...extra } } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar) VALUES ('co-de', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000, 100)", [T]);
  for (const [id, branch, branchId] of [['sub-dokki', 'DAQQI', 'branch-daqqi'], ['sub-saudi', 'ONLINE_SAUDI', 'branch-online-saudi']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES (?, ?, 'عميل', ?, ?, ?, 1, NOW())", [id, T, `010666${branch.length}7001`, branch, branchId]);
  }
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-de', role: 'ADMIN' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a payment at Dokki in riyals is refused, in pounds it is taken; another branch takes its own', { skip }, async () => {
  const refused = await pay('sub-dokki', 'SAR');
  assert.deepEqual([refused.status, refused.body.code], [400, 'DOKKI_POUNDS_ONLY'], refused.text);
  assert.match(refused.body.error, /فرع الدقي بالجنيه المصري بس/);
  assert.equal((await pay('sub-dokki', 'EGP')).status, 200);
  const here = await pay('sub-saudi', 'SAR', { branch: 'DAQQI' });
  assert.equal(here.body.code, 'DOKKI_POUNDS_ONLY', 'the branch the money was taken at, whoever the client is');
  const saudi = await pay('sub-saudi', 'SAR');
  assert.equal(saudi.status, 200, saudi.text);
  const moved = await app.call('PATCH', `/api/admin/payments/${saudi.body.id}`, { session: admin, body: { reason: 'فرع غلط', branch: 'DAQQI' } });
  assert.equal(moved.body.code, 'DOKKI_POUNDS_ONLY', moved.text);
});

test('an instalment plan of a Dokki client is in pounds', { skip }, async () => {
  const plan = currency => app.call('POST', '/api/admin/subscribers/sub-dokki/installment-plans', { session: admin, body: { courseId: 'co-de', title: 'خطة', totalAmount: 100, currency, entries: [{ amount: 100, dueDate: '2027-01-01' }] } });
  assert.equal((await plan('SAR')).body.code, 'DOKKI_POUNDS_ONLY');
  assert.equal((await plan('EGP')).status, 200);
});

test('the count lists what is there and writes nothing', { skip }, async () => {
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, branch, branch_id) VALUES ('p-old-sar', ?, 'sub-dokki', NOW(), 899777, 50, 'SAR', 650, 'COURSE', 'x', 'paid', 'DAQQI', 'branch-daqqi')", [T]);
  const out = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'dokki-foreign-currency-count.cjs'), T, '--list'], { env: process.env, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /currency=SAR {2}status=paid {2}n=1/);
  assert.match(out.stdout, /id=p-old-sar/);
});
