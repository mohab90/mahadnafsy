'use strict';
/**
 * 29 Nov 2026, the owner: «العنوان والمحافظة» is kept on a certificate — a request's or the warehouse sheet's — and «في الشحن» then needs nothing more; and a client's
 * certificates stand together in the list. Over HTTP, real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { cairoToday } = require('../../lib/dates');

const T = 'tenant-cert-addr-it';
const { completeCertificateData } = require('./support/certificateData');
let pool; let app; let desk;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const id of ['sub-ca-1', 'sub-ca-2']) await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, is_active, created_at) VALUES (?, ?, ?, ?, 1, NOW())", [id, T, id, id === 'sub-ca-1' ? '1017800001' : '1017800002']);
  const request = (id, sub, day) => pool.query(
    "INSERT INTO certificate_requests (id, certificate_code, tenant_id, subscriber_id, type, status, price, paid_amount, currency, requested_at) VALUES (?, ?, ?, ?, 'INSTITUTE', 'IN_WAREHOUSE', 100, 100, 'EGP', ?)", [id, id, T, sub, day]);
  await request('cr-ca-1', 'sub-ca-1', '2026-11-01'); await request('cr-ca-2', 'sub-ca-2', '2026-11-02'); await request('cr-ca-3', 'sub-ca-1', '2026-11-03');
  const sheet = (id, row, sub) => pool.query(
    "INSERT INTO warehouse_sheet_certificates (id, tenant_id, sheet, sheet_row, client_name, status, match_status, subscriber_id) VALUES (?, ?, 'LOCAL', ?, ?, 'IN_WAREHOUSE', 'MATCHED', ?)", [id, T, row, id, sub]);
  await sheet('ws-ca-1', 1, 'sub-ca-1'); await sheet('ws-ca-2', 2, 'sub-ca-2'); await sheet('ws-ca-3', 3, 'sub-ca-1');
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-ca', role: 'ADMIN', permissions: null });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const ADDRESS = { address: '12 شارع التحرير الدقي', governorate: 'الجيزة' };
const patch = (path, body) => app.call('PATCH', `/api/admin/${path}`, { session: desk, body });

test('an address with no street or no governorate is refused, and so is a certificate that does not exist', { skip }, async () => {
  for (const kind of ['certificate-requests/cr-ca-1', 'warehouse-certificates/ws-ca-1']) {
    assert.equal((await patch(`${kind}/address`, { ...ADDRESS, address: 'x' })).status, 400);
    assert.equal((await patch(`${kind}/address`, { ...ADDRESS, governorate: 'مش محافظة' })).status, 400);
  }
  assert.equal((await patch('certificate-requests/none/address', ADDRESS)).status, 404);
  assert.equal((await patch('warehouse-certificates/none/address', ADDRESS)).status, 404);
});

test('kept, it does not move the certificate; «في الشحن» then ships it with nothing typed, on today', { skip }, async () => {
  await completeCertificateData(pool, T);
  for (const [kind, table, id] of [['certificate-requests', 'certificate_requests', 'cr-ca-1'], ['warehouse-certificates', 'warehouse_sheet_certificates', 'ws-ca-1']]) {
    const read = async () => (await pool.query(`SELECT status, shipping_governorate AS g, DATE_FORMAT(shipped_at, '%Y-%m-%d') AS d FROM ${table} WHERE id=?`, [id]))[0][0];
    const kept = await patch(`${kind}/${id}/address`, ADDRESS);
    assert.equal(kept.status, 200, kept.text);
    assert.deepEqual({ ...(await read()) }, { status: 'IN_WAREHOUSE', g: 'الجيزة', d: null });
    const shipped = kind === 'certificate-requests'
      ? await patch(`certificate-requests/${id}`, { status: 'shipped', shipping: { date: cairoToday() } })
      : await patch(`${kind}/${id}/status`, { status: 'shipped', shipping: { date: cairoToday() } });
    assert.ok(shipped.status < 300, `${kind}: ${shipped.status} ${shipped.text}`);
    assert.deepEqual({ ...(await read()) }, { status: 'SHIPPED', g: 'الجيزة', d: cairoToday() });
  }
});

test('a client\'s certificates stand together, in the requests and in the sheet', { skip }, async () => {
  const requests = await app.call('GET', '/api/admin/certificate-requests?page=1', { session: desk });
  assert.equal(requests.status, 200, requests.text);
  const list = requests.body.items || requests.body.rows || requests.body.requests;
  assert.deepEqual(list.map(row => row.id), ['cr-ca-3', 'cr-ca-1', 'cr-ca-2']);
  const sheet = await app.call('GET', '/api/admin/warehouse-certificates?page=1', { session: desk });
  assert.deepEqual(sheet.body.rows.map(row => row.id), ['ws-ca-1', 'ws-ca-3', 'ws-ca-2']);
});

test('an institute certificate keeps its address too; delivered by hand it is not on the shipping company\'s sheet, shipped it is', { skip }, async () => {
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ca', ?, 'ك', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status, delivery_status, completed_at) VALUES ('cc-ca', ?, 'sub-ca-2', 'co-ca', 'CC-CA', 'active', 'PRINTED', NOW())", [T]);
  assert.equal((await patch('institute-certificates/cc-ca/address', { ...ADDRESS, governorate: 'x' })).status, 400);
  assert.equal((await patch('institute-certificates/cc-ca/address', ADDRESS)).status, 200);
  const onSheet = async () => {
    const sheet = await app.call('GET', '/api/admin/certificate-requests/shipping?state=all', { session: desk });
    assert.equal(sheet.status, 200, sheet.text);
    return JSON.stringify(sheet.body).includes('cc-ca');
  };
  assert.equal((await patch('institute-certificates/cc-ca/status', { status: 'DELIVERED' })).status, 200);
  assert.equal(await onSheet(), false, 'handed over in the branch: the company never had it');
  assert.equal((await patch('institute-certificates/cc-ca/status', { status: 'SHIPPED', shipping: { date: cairoToday() } })).status, 200);
  assert.equal(await onSheet(), true);
});

test('a warehouse certificate tied to the wrong client is tied to another, or to nobody; the institute list keeps a client\'s certificates together', { skip }, async () => {
  const link = subscriberId => patch('warehouse-certificates/ws-ca-2/link', { subscriberId });
  const read = async () => (await pool.query("SELECT subscriber_id AS s, match_status AS m FROM warehouse_sheet_certificates WHERE id='ws-ca-2'"))[0][0];
  assert.equal((await link('sub-ca-1')).status, 200);
  assert.deepEqual({ ...(await read()) }, { s: 'sub-ca-1', m: 'MATCHED' });
  assert.equal((await link(null)).status, 200);
  assert.deepEqual({ ...(await read()) }, { s: null, m: 'UNMATCHED' });
  for (const [id, sub, day] of [['cc-g1', 'sub-ca-1', '2026-10-01'], ['cc-g2', 'sub-ca-2', '2026-10-02'], ['cc-g3', 'sub-ca-1', '2026-10-03']]) {
    await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status, completed_at) VALUES (?, ?, ?, ?, ?, 'active', ?)", [id, T, sub, id === 'cc-g3' ? 'co-ca-x' : 'co-ca-' + id, id, day]);
  }
  for (const scope of ['online', 'all']) {
    const list = await app.call('GET', '/api/admin/institute-certificates?page=1&scope=' + scope, { session: desk });
    assert.equal(list.status, 200, list.text);
    const people = list.body.rows ? list.body.rows : list.body.items;
    const order = people.map(row => row.subscriberId);
    assert.ok(people.length >= 4, String(people.length));
    assert.equal(order.filter((id, index) => id !== order[index - 1]).length, new Set(order).size, 'nobody appears twice apart: ' + order);
  }
});
