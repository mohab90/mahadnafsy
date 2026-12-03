'use strict';
/**
 * 3 Dec 2026, the owner: «تاب … اسمها الشحن تجمع فيها كل شغل الشحن … مرتبطه بردو بصفحات الشحن الداخليه … وكل مرة نعمل شحن بتكون دفعه محددة بتاريخ ومحددين مين شركة الشحن».
 * One sheet of everything shipped — a desk's certificate and a row from the old shipping sheet side by side — each run a batch with a day and a company,
 * filtered by run, company and kind; a row of the old sheet is tied to its client («ربط بالعميل») and marked delivered, and a change on a desk shows here.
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

const T = 'tenant-ship-run-it';
let pool; let app; let desk;
const call = (method, route, body) => app.call(method, route, { session: desk, body });
const sheet = async (query = '') => (await call('GET', `/api/admin/certificate-requests/shipping?state=all${query}`)).body;
const today = () => require('../../lib/dates').dateOnlyInTimeZone();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-sr-1', ?, 'دبلومة التخاطب', 'Speech Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, client_code) VALUES ('sub-sr-1', ?, 'سلمى حسن', '01019700041', 'ONLINE_EGYPT', 'branch-online-egypt', 'C-SR1')", [T]);
  await pool.query("INSERT INTO certificate_requests (id, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, name_en, shipping_address, shipping_governorate, shipped_at) VALUES ('cr-sr-1', 'sub-sr-1', 'co-sr-1', 'INSTITUTE', 'SHIPPED', 100, 100, 'EGP', ?, 'Salma Hassan', '5 شارع الجمهورية، المنصورة', 'الدقهلية', '2026-11-02')", [T]);
  await pool.query("INSERT INTO imported_shipments (id, tenant_id, source, source_row, client_name, phone, item, address, governorate, status, shipped_at) VALUES ('im-sr-1', ?, 'cs_sheet', 9001, 'سلمي حسن', '01019700041', 'كارنيه معهد', '3 شارع النصر', 'الجيزة', 'SHIPPED', '2026-11-28')", [T]);
  await pool.query("INSERT INTO imported_shipments (id, tenant_id, source, source_row, client_name, phone, item, address, country, status, shipped_at) VALUES ('im-sr-2', ?, 'international', 9002, 'ريم علي', '966500000001', 'تضامن 25', 'الرياض حي النسيم', 'السعودية', 'DELIVERED', '2026-08-23')", [T]);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-desk', role: 'ADMIN', name: 'المسئولة' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the sheet holds a desk\'s certificate and the old sheet\'s rows together, filtered by kind; an untied row says so', { skip }, async () => {
  const all = await sheet();
  assert.deepEqual(all.rows.map(row => [row.id, row.kind]).sort(), [['cr-sr-1', 'request'], ['im-sr-1', 'imported'], ['im-sr-2', 'imported']]);
  assert.equal(all.rows.find(row => row.id === 'im-sr-1').subscriberId, null);
  assert.deepEqual((await sheet('&kind=imported')).rows.map(row => row.id).sort(), ['im-sr-1', 'im-sr-2']);
  assert.deepEqual((await sheet('&kind=international')).rows.map(row => [row.id, row.country]), [['im-sr-2', 'السعودية']]);
  assert.deepEqual((await sheet('&unlinked=1')).rows.map(row => row.id).sort(), ['im-sr-1', 'im-sr-2']);
  assert.deepEqual((await sheet('&q=C-SR1')).rows.map(row => row.id), ['cr-sr-1']);
});

test('a run needs its day and its company; it holds what was put in it, and the sheet filters by run and company', { skip }, async () => {
  assert.equal((await call('POST', '/api/admin/shipment-batches', { day: today() })).body.code, 'BATCH_COMPANY_REQUIRED');
  assert.equal((await call('POST', '/api/admin/shipment-batches', { day: '2099-01-01', company: 'بوسطة' })).body.code, 'BATCH_DAY_INVALID');
  const made = await call('POST', '/api/admin/shipment-batches', { day: today(), company: 'بوسطة', items: [{ kind: 'request', id: 'cr-sr-1' }, { kind: 'imported', id: 'im-sr-1' }, { kind: 'request', id: 'not-on-the-sheet' }] });
  assert.equal(made.status, 201, made.text);
  assert.equal(made.body.added, 2);
  const run = (await sheet(`&batch=${made.body.id}`)).rows;
  assert.deepEqual(run.map(row => row.id).sort(), ['cr-sr-1', 'im-sr-1']);
  assert.deepEqual([run[0].company, run[0].batchDay], ['بوسطة', today()]);
  assert.deepEqual((await sheet(`&company=${encodeURIComponent('بوسطة')}`)).rows.length, 2);
  assert.deepEqual((await sheet('&batch=none')).rows.map(row => row.id), ['im-sr-2']);
  const list = (await call('GET', '/api/admin/shipment-batches')).body;
  assert.deepEqual([list.batches[0].items, list.companies], [2, ['بوسطة']]);

  // Its day and company are put right later (the old sheet's runs came without one); the same checks hold.
  assert.equal((await call('PATCH', `/api/admin/shipment-batches/${made.body.id}`, { day: today(), company: '' })).body.code, 'BATCH_COMPANY_REQUIRED');
  assert.equal((await call('PATCH', `/api/admin/shipment-batches/${made.body.id}`, { day: today(), company: 'بوسطة إكسبريس' })).status, 200);
  assert.equal((await sheet(`&batch=${made.body.id}`)).rows[0].company, 'بوسطة إكسبريس');
  await call('PATCH', `/api/admin/shipment-batches/${made.body.id}`, { day: today(), company: 'بوسطة' });

  // Moved to another run, it leaves the first; taken out, it is in none.
  const second = await call('POST', '/api/admin/shipment-batches', { day: today(), company: 'أرامكس', items: [{ kind: 'imported', id: 'im-sr-1' }] });
  assert.deepEqual((await sheet(`&batch=${made.body.id}`)).rows.map(row => row.id), ['cr-sr-1']);
  await call('POST', `/api/admin/shipment-batches/${second.body.id}/items`, { remove: true, items: [{ kind: 'imported', id: 'im-sr-1' }] });
  assert.equal((await sheet('&batch=none')).rows.length, 2);
});

test('«ربط بالعميل» ties an old sheet\'s row to the client, who then shows on it, and the client\'s history says so; «تم التسليم» marks it', { skip }, async () => {
  const found = await call('GET', '/api/admin/imported-shipments/clients?q=01019700041');
  assert.deepEqual(found.body.map(row => row.id), ['sub-sr-1']);
  assert.equal((await call('PATCH', '/api/admin/imported-shipments/im-sr-1', { subscriberId: 'nobody' })).body.code, 'CLIENT_NOT_FOUND');
  assert.equal((await call('PATCH', '/api/admin/imported-shipments/im-sr-1', { subscriberId: 'sub-sr-1' })).status, 200);
  const row = (await sheet()).rows.find(item => item.id === 'im-sr-1');
  assert.deepEqual([row.subscriberId, row.clientName, row.clientCode], ['sub-sr-1', 'سلمى حسن', 'C-SR1']);
  const [events] = await pool.query("SELECT label FROM activity_logs WHERE tenant_id=? AND entity_id='sub-sr-1' AND action='shipment_linked'", [T]);
  assert.equal(events.length, 1);

  assert.equal((await call('PATCH', '/api/admin/imported-shipments/im-sr-1', { status: 'DELIVERED' })).status, 200);
  assert.ok((await call('GET', '/api/admin/certificate-requests/shipping?state=delivered')).body.rows.some(item => item.id === 'im-sr-1'));
});

test('a change on the certificate\'s own desk shows on «الشحن» — the sheet reads the desk, it keeps no copy', { skip }, async () => {
  await pool.query("UPDATE certificate_requests SET status='DELIVERED', delivered_at=NOW() WHERE tenant_id=? AND id='cr-sr-1'", [T]);
  const row = (await call('GET', '/api/admin/certificate-requests/shipping?state=delivered')).body.rows.find(item => item.id === 'cr-sr-1');
  assert.equal(row.state, 'delivered');
  assert.equal(row.company, 'بوسطة', 'it keeps its run');
});

test('«مرتجع» from the sheet goes to the row\'s own desk: a delivered certificate and an old sheet\'s row both come back as returned', { skip }, async () => {
  const request = await call('PATCH', '/api/admin/certificate-requests/cr-sr-1', { status: 'returned' });
  assert.equal(request.status, 200, request.text);
  assert.equal((await call('PATCH', '/api/admin/imported-shipments/im-sr-2', { status: 'RETURNED' })).status, 200);
  const [[desk]] = await pool.query("SELECT status FROM certificate_requests WHERE tenant_id=? AND id='cr-sr-1'", [T]);
  assert.equal(desk.status, 'RETURNED');
  const returned = (await call('GET', '/api/admin/certificate-requests/shipping?state=returned')).body;
  assert.deepEqual(returned.rows.map(row => row.id).sort(), ['cr-sr-1', 'im-sr-2']);
  assert.equal(returned.counts.returned, 2);
});
