'use strict';
/**
 * 23 Nov 2026, the owner: the additional certificates get «في المخزن» (its own state, with its filter) and «في الشحن» (the client's detailed address, the governorate — one of Egypt's 27 —
 * and the day it was sent, all checked by the server; then the client is on the shipping company's sheet until marked delivered). Every state change leaves an audit row.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cert-ship-it';
const { completeCertificateData } = require('./support/certificateData');
let pool; let app; let desk;

const call = (method, route, body) => app.call(method, route, { session: desk, body });
const today = () => new Date().toISOString().slice(0, 10);
const insert = (id, name) => pool.query(
  `INSERT INTO certificate_requests (id, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, name_en)
   VALUES (?, ?, 'co-cs-1', 'INSTITUTE', 'IN_PROGRESS', 100, 100, 'EGP', ?, ?)`, [id, `sub-${id}`, T, name]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-cs-1', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  for (const [id, phone] of [['cs-a', '01019700021'], ['cs-b', '01019700022']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, 'عميلة كاملة الاسم', ?, 'ONLINE_EGYPT', 'branch-online-egypt')", [`sub-${id}`, T, phone]);
    await insert(id, `Mona Ali ${id}`);
  }
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-cs-desk', role: 'ADMIN', name: 'المسئولة' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('«في المخزن» sets the state and the day, and the list filters by it', { skip }, async () => {
  await completeCertificateData(pool, T);
  const res = await call('PATCH', '/api/admin/certificate-requests/cs-a', { status: 'IN_WAREHOUSE' });
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query("SELECT status, warehouse_at FROM certificate_requests WHERE id = 'cs-a'");
  assert.equal(row.status, 'IN_WAREHOUSE');
  assert.ok(row.warehouse_at);
  const list = await call('GET', '/api/admin/certificate-requests?page=1&era=new&statuses=IN_WAREHOUSE');
  assert.equal(list.status, 200, list.text);
  assert.deepEqual(list.body.rows.map(item => item.id), ['cs-a']);
  assert.equal(list.body.counts.in_warehouse, 1);
});

test('«في الشحن» needs the detailed address, a governorate of the list and a day not in the future — and nothing is saved without them', { skip }, async () => {
  const noAddress = await call('PATCH', '/api/admin/certificate-requests/cs-a', { status: 'SHIPPED', shipping: { address: 'شارع', governorate: 'القاهرة' } });
  assert.equal(noAddress.status, 400);
  assert.equal(noAddress.body.code, 'SHIPPING_ADDRESS_REQUIRED');
  const noGovernorate = await call('PATCH', '/api/admin/certificate-requests/cs-a', { status: 'SHIPPED', shipping: { address: '12 شارع الهرم، الجيزة، الدور الثالث', governorate: 'Cairo' } });
  assert.equal(noGovernorate.body.code, 'SHIPPING_GOVERNORATE_REQUIRED');
  const future = await call('PATCH', '/api/admin/certificate-requests/cs-a', { status: 'SHIPPED', shipping: { address: '12 شارع الهرم، الجيزة، الدور الثالث', governorate: 'الجيزة', date: '2099-01-01' } });
  assert.equal(future.body.code, 'SHIPPING_DATE_INVALID');
  const [[still]] = await pool.query("SELECT status, shipping_address FROM certificate_requests WHERE id = 'cs-a'");
  assert.deepEqual([still.status, still.shipping_address], ['IN_WAREHOUSE', null], 'nothing saved');
  const ok = await call('PATCH', '/api/admin/certificate-requests/cs-a', { status: 'SHIPPED', shipping: { address: '12 شارع الهرم، الجيزة، الدور الثالث', governorate: 'الجيزة', date: today() } });
  assert.equal(ok.status, 200, ok.text);
  const [[row]] = await pool.query("SELECT status, shipping_address, shipping_governorate, shipped_at FROM certificate_requests WHERE id = 'cs-a'");
  assert.equal(row.status, 'SHIPPED');
  assert.equal(row.shipping_governorate, 'الجيزة');
  assert.match(row.shipping_address, /الهرم/);
  assert.ok(row.shipped_at);
  const [audit] = await pool.query("SELECT metadata_json FROM audit_logs WHERE tenant_id = ? AND action = 'certificate.status_changed' AND entity_id = 'cs-a' ORDER BY created_at", [T]);
  assert.equal(audit.length, 2, 'one audit row for each state change');
  assert.ok(audit.some(row => /SHIPPED/.test(JSON.stringify(row.metadata_json))), 'the shipping change is in the trail');
});

test('the shipping company\'s sheet lists the client, the English name, the course, the address, the governorate and the day, filtered and exportable, and a delivery is marked from it', { skip }, async () => {
  await call('PATCH', '/api/admin/certificate-requests/cs-b', { status: 'SHIPPED', shipping: { address: '5 شارع الجمهورية، المنصورة', governorate: 'الدقهلية', date: '2026-01-05' } });
  const sheet = await call('GET', '/api/admin/certificate-requests/shipping');
  assert.equal(sheet.status, 200, sheet.text);
  assert.equal(sheet.body.total, 2);
  const mine = sheet.body.rows.find(row => row.id === 'cs-a');
  assert.deepEqual([mine.clientName, mine.englishName, mine.course, mine.governorate, mine.state], ['عميلة كاملة الاسم', 'Mona Ali cs-a', 'دبلومة', 'الجيزة', 'shipped']);
  assert.ok(mine.address && mine.phone && mine.shippedAt);
  assert.equal(sheet.body.governorates.length, 27);
  const byGovernorate = await call('GET', `/api/admin/certificate-requests/shipping?governorate=${encodeURIComponent('الدقهلية')}`);
  assert.deepEqual(byGovernorate.body.rows.map(row => row.id), ['cs-b']);
  const byDate = await call('GET', '/api/admin/certificate-requests/shipping?from=2026-01-01&to=2026-01-31');
  assert.deepEqual(byDate.body.rows.map(row => row.id), ['cs-b']);
  const delivered = await call('PATCH', '/api/admin/certificate-requests/cs-b', { status: 'DELIVERED' });
  assert.equal(delivered.status, 200, delivered.text);
  assert.deepEqual((await call('GET', '/api/admin/certificate-requests/shipping?state=delivered')).body.rows.map(row => row.id), ['cs-b']);
  assert.deepEqual((await call('GET', '/api/admin/certificate-requests/shipping?state=shipped')).body.rows.map(row => row.id), ['cs-a']);
  const whole = await call('GET', '/api/admin/certificate-requests/shipping?state=all&all=1');
  assert.equal(whole.body.rows.length, 2);
  const [[done]] = await pool.query("SELECT delivered_at FROM certificate_requests WHERE id = 'cs-b'");
  assert.ok(done.delivered_at);
});

test('the governorates list is Egypt\'s 27, the same on the server and in the dialog', { skip: false }, () => {
  const { EGYPT_GOVERNORATES } = require('../../lib/egyptGovernorates');
  assert.equal(EGYPT_GOVERNORATES.length, 27);
  assert.equal(new Set(EGYPT_GOVERNORATES).size, 27);
  const admin = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'admin', 'constants', 'egyptGovernorates.ts'), 'utf8');
  const names = [...admin.slice(admin.indexOf('= [')).matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(names, [...EGYPT_GOVERNORATES]);
});
