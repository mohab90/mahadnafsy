'use strict';
/**
 * 25 Nov 2026, the owner: «نضيف زر في الشحن جمب كل شهاده معهد اونلاين». An online institute certificate goes to the shipping company the way an additional one does
 * since 439: the detailed address, a governorate of Egypt's 27 and a day not in the future, checked by the server (lib/certificateShipping.js); then it is on
 * «شركة الشحن»'s sheet beside the additional ones, and «تم التسليم» there marks it delivered on the institute desk.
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

const T = 'tenant-inst-ship-it';
let pool; let app; let desk;
const call = (method, route, body) => app.call(method, route, { session: desk, body });
const cairoToday = () => require('../../lib/dates').dateOnlyInTimeZone();
const ADDRESS = '14 شارع التحرير، الدقي، الدور الرابع';

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-is-1', ?, 'دبلومة الإرشاد', 'Counseling Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, name_en, phone, branch, branch_id) VALUES ('sub-is-1', ?, 'منى علي', 'Mona Ali', '01019700031', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, completed_at) VALUES ('cc-is-1', ?, 'sub-is-1', 'co-is-1', 'IS-SHIP-0001', '2026-11-01 10:00:00')", [T]);
  // An additional certificate already on the sheet, so the sheet is shown to hold both kinds.
  await pool.query("INSERT INTO certificate_requests (id, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, name_en, shipping_address, shipping_governorate, shipped_at) VALUES ('cr-is-1', 'sub-is-1', 'co-is-1', 'INSTITUTE', 'SHIPPED', 100, 100, 'EGP', ?, 'Mona Ali', '5 شارع الجمهورية، المنصورة', 'الدقهلية', '2026-11-02')", [T]);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-is-desk', role: 'ADMIN', name: 'المسئولة' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('«في الشحن» on an institute certificate needs the address, the governorate and a real day — nothing is saved without them', { skip }, async () => {
  const route = '/api/admin/institute-certificates/cc-is-1/status';
  assert.equal((await call('PATCH', route, { status: 'SHIPPED' })).body.code, 'SHIPPING_ADDRESS_REQUIRED');
  assert.equal((await call('PATCH', route, { status: 'SHIPPED', shipping: { address: ADDRESS, governorate: 'Giza' } })).body.code, 'SHIPPING_GOVERNORATE_REQUIRED');
  assert.equal((await call('PATCH', route, { status: 'SHIPPED', shipping: { address: ADDRESS, governorate: 'الجيزة', date: '2099-01-01' } })).body.code, 'SHIPPING_DATE_INVALID');
  const [[still]] = await pool.query("SELECT delivery_status, shipping_address FROM course_completions WHERE id='cc-is-1'");
  assert.deepEqual([still.delivery_status, still.shipping_address], ['READY', null]);

  const ok = await call('PATCH', route, { status: 'SHIPPED', shipping: { address: ADDRESS, governorate: 'الجيزة', date: cairoToday() } });
  assert.equal(ok.status, 200, ok.text);
  const list = await call('GET', '/api/admin/institute-certificates?page=1');
  const row = list.body.rows.find(item => item.id === 'cc-is-1');
  assert.deepEqual([row.status, row.governorate, row.shippedAt, row.shippingAddress], ['SHIPPED', 'الجيزة', cairoToday(), ADDRESS]);
  const [events] = await pool.query("SELECT label FROM activity_logs WHERE tenant_id=? AND entity='subscriber' AND entity_id='sub-is-1' AND action='institute_certificate'", [T]);
  assert.ok(events.some(event => /في الشحن — الجيزة/.test(event.label)), 'the client\'s history says where it went');
});

test('the shipping company\'s sheet holds the institute certificate beside the additional one, and «تم التسليم» marks it delivered on its own desk', { skip }, async () => {
  const sheet = await call('GET', '/api/admin/certificate-requests/shipping');
  assert.equal(sheet.status, 200, sheet.text);
  assert.deepEqual(sheet.body.rows.map(item => [item.id, item.kind]).sort(), [['cc-is-1', 'institute'], ['cr-is-1', 'request']]);
  const mine = sheet.body.rows.find(item => item.id === 'cc-is-1');
  assert.deepEqual([mine.clientName, mine.englishName, mine.course, mine.governorate, mine.state], ['منى علي', 'Mona Ali', 'دبلومة الإرشاد', 'الجيزة', 'shipped']);
  assert.equal(sheet.body.counts.shipped, 2);
  // 7 Dec 2026, the owner: one client's things are one parcel on the sheet, on one page, received or returned together.
  assert.deepEqual([sheet.body.parcels, sheet.body.total, new Set(sheet.body.rows.map(item => item.parcel)).size], [1, 2, 1]);
  assert.deepEqual((await call('GET', `/api/admin/certificate-requests/shipping?governorate=${encodeURIComponent('الجيزة')}`)).body.rows.map(item => item.id), ['cc-is-1']);

  const delivered = await call('PATCH', '/api/admin/institute-certificates/cc-is-1/status', { status: 'DELIVERED' });
  assert.equal(delivered.status, 200, delivered.text);
  const [[done]] = await pool.query("SELECT delivery_status, delivered_at FROM course_completions WHERE id='cc-is-1'");
  assert.equal(done.delivery_status, 'DELIVERED');
  assert.ok(done.delivered_at);
  assert.deepEqual((await call('GET', '/api/admin/certificate-requests/shipping?state=delivered')).body.rows.map(item => item.id), ['cc-is-1']);
  assert.deepEqual((await call('GET', '/api/admin/certificate-requests/shipping?state=shipped')).body.rows.map(item => item.id), ['cr-is-1']);
});

test('a certificate the Dokki request sent to the branch (SHIPPED, no governorate) is not on the shipping company\'s sheet', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-is-2', ?, 'عميل الدقي', '01019700032', 'DAQQI', 'branch-daqqi')", [T]);
  await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, delivery_status) VALUES ('cc-is-2', ?, 'sub-is-2', 'co-is-1', 'IS-SHIP-0002', 'SHIPPED')", [T]);
  const sheet = await call('GET', '/api/admin/certificate-requests/shipping?state=all&all=1');
  assert.ok(!sheet.body.rows.some(item => item.id === 'cc-is-2'));
});
