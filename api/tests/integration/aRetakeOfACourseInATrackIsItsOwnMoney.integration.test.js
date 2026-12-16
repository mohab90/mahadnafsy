'use strict';
/**
 * «إعادة» of a course the client holds through a paid track (29 Nov 2026: «زر الاعاده مش بيفتح كل الكورسات والمسارات»). The retake is that course's
 * own money, at half the course's price; the track stays as it was paid. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-track-retake-it';
let pool; let app; let admin;
const money = async () => (await app.call('GET', '/api/admin/clients/sub-tr/money', { session: admin })).body;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-tr-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-tr', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 2000)", [T]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('b-tr', ?, 'مسار', 'd', 5000)", [T]);
  await pool.query("INSERT INTO bundle_courses (bundle_id, course_id, tenant_id) VALUES ('b-tr', 'co-tr', ?)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-tr', ?, 'عميل', '01066633773', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a course held through a paid track is retaken at half its own price, and the track shows no balance from it', { skip }, async () => {
  const track = await app.call('POST', '/api/admin/subscriber-payments', { session: admin, body: { subscriber_id: 'sub-tr', payment: { paymentType: 'course', bundleId: 'b-tr', amount: 5000, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'paid', courseExpected: 5000 } } });
  assert.equal(track.status, 200, track.text);
  const retake = await app.call('POST', '/api/admin/subscriber-payments', { session: admin, body: { subscriber_id: 'sub-tr', payment: { paymentType: 'course', courseId: 'co-tr', amount: 1000, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'paid', retake: true } } });
  assert.equal(retake.status, 200, retake.text);
  const { items } = await money();
  const trackLine = items.find(item => item.item === 'bundle:b-tr');
  assert.ok(trackLine, JSON.stringify(items));
  assert.equal(trackLine.paid, 5000, `the track keeps what it was paid: ${JSON.stringify(items)}`);
  assert.ok(!(trackLine.credit > 0), `the retake is no balance on the track: ${JSON.stringify(items)}`);
  const courseLine = items.find(item => item.item === 'co-tr');
  assert.ok(courseLine, `the retake is the course's own line: ${JSON.stringify(items)}`);
  assert.equal(courseLine.agreed, 1000, JSON.stringify(courseLine));
  assert.equal(courseLine.remaining, 0, JSON.stringify(courseLine));
});
