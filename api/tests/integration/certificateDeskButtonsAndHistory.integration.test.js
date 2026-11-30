'use strict';
/**
 * 29 Nov 2026, the owner, on «الشهادات الخارجية»: five buttons move a paid certificate (في الجهة، في المخزن، في الشحن، العميل استلم، مرتجع), «موجودة في الشركة» and
 * «في الفرع» are gone, every press is kept with who and when, each status has its tab (the tabs' counts), and the row shows the last contact with the client.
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

const T = 'tenant-cert-desk-buttons-it';
const { completeCertificateData } = require('./support/certificateData');
let pool; let app; let desk; let sales;
const call = (method, route, body, session = desk) => app.call(method, route, { session, body });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-cb-1', ?, 'منى أحمد علي', '01019800001', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const insert = (id, status, requestedAt) => pool.query(
    `INSERT INTO certificate_requests (id, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at)
     VALUES (?, 'sub-cb-1', ?, ?, 900, 900, 'EGP', ?, ?)`, [id, id === 'cb-old' ? 'NATIONAL_COUNCIL' : id === 'cb-b' ? 'AIN_SHAMS' : 'AMERICAN_BOARD', status, T, requestedAt]);
  await insert('cb-a', 'IN_PROGRESS', '2026-11-20 10:00:00');
  await insert('cb-b', 'DELIVERED', '2026-11-21 10:00:00');
  await insert('cb-old', 'PAID', '2026-08-01 10:00:00');
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-cb-desk', role: 'OTHER', name: 'روضة الشهادات', permissions: ['manage_certificates', 'view_client_db'] });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-cb-sales', role: 'OTHER', name: 'سيلز', permissions: ['view_dashboard'] });
  await pool.query(
    "INSERT INTO communications (id, tenant_id, subscriber_id, type, date, notes, outcome, staff_id, direction) VALUES ('cm-cb-1', ?, 'sub-cb-1', 'CALL', '2026-11-27 12:00:00', 'هتستلم من الفرع', 'رد ومحتاج متابعة', 'st-cb-desk', 'OUT')", [T]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a button moves the certificate and keeps who pressed it and when; the history lists every press', { skip }, async () => {
  await completeCertificateData(pool, T);
  const toWarehouse = await call('PATCH', '/api/admin/certificate-requests/cb-a', { status: 'IN_WAREHOUSE' });
  assert.equal(toWarehouse.status, 200, toWarehouse.text);
  const received = await call('PATCH', '/api/admin/certificate-requests/cb-a', { status: 'DELIVERED' });
  assert.equal(received.status, 200, received.text);
  const same = await call('PATCH', '/api/admin/certificate-requests/cb-a', { status: 'DELIVERED' });
  assert.equal(same.status, 200, 'pressing the lit one again changes nothing');
  const history = await call('GET', '/api/admin/certificate-status-history?kind=request&id=cb-a');
  assert.equal(history.status, 200, history.text);
  assert.deepEqual(history.body.changes.map(change => [change.from, change.status, change.by]), [
    ['in_warehouse', 'delivered', 'روضة الشهادات'],
    ['in_progress', 'in_warehouse', 'روضة الشهادات'],
  ], 'newest first, a repeated press not counted');
  assert.ok(history.body.changes.every(change => change.at), 'each with its time');
});

test('«موجودة في الشركة» and «في الفرع» are gone: nothing moves into them', { skip }, async () => {
  for (const status of ['ISSUED', 'AT_BRANCH']) {
    const res = await call('PATCH', '/api/admin/certificate-requests/cb-b', { status });
    assert.equal(res.status, 400, status);
    assert.equal(res.body.code, 'STATUS_RETIRED');
  }
  const [[row]] = await pool.query("SELECT status FROM certificate_requests WHERE id = 'cb-b'");
  assert.equal(row.status, 'DELIVERED');
});

test('each tab counts its statuses — «جديدة» and «قديمة» split by the day the old system ended — and a tab lists only its own', { skip }, async () => {
  const counts = await call('GET', '/api/admin/certificate-requests/tab-counts');
  assert.equal(counts.status, 200, counts.text);
  assert.deepEqual(counts.body.counts, { new: 0, warehouse: 0, shipping: 0, delivered: 2, returned: 0, old: 1, all: 3 });
  assert.deepEqual(counts.body.sheetCounts, { new: 0, warehouse: 0, shipping: 0, delivered: 0, returned: 0, old: 0, all: 0 });
  const delivered = await call('GET', '/api/admin/certificate-requests?page=1&era=all&statuses=delivered');
  assert.equal(delivered.status, 200, delivered.text);
  assert.deepEqual(delivered.body.rows.map(row => row.id).sort(), ['cb-a', 'cb-b']);
  const old = await call('GET', '/api/admin/certificate-requests?page=1&era=old&statuses=pending,priced,paid,not_sent,in_progress');
  assert.deepEqual(old.body.rows.map(row => row.id), ['cb-old']);
});

test('the row carries its last move and the last contact with the client', { skip }, async () => {
  const list = await call('GET', '/api/admin/certificate-requests?page=1&era=all');
  const a = list.body.rows.find(row => row.id === 'cb-a');
  assert.deepEqual([a.lastChange.status, a.lastChange.by], ['delivered', 'روضة الشهادات']);
  assert.deepEqual([a.lastContact.notes, a.lastContact.outcome, a.lastContact.by], ['هتستلم من الفرع', 'رد ومحتاج متابعة', 'روضة الشهادات']);
  const b = list.body.rows.find(row => row.id === 'cb-b');
  assert.equal(b.lastChange, null, 'never moved by a button');
});

test('only the certificates desk reads the counts and the history', { skip }, async () => {
  assert.equal((await call('GET', '/api/admin/certificate-requests/tab-counts', undefined, sales)).status, 403);
  assert.equal((await call('GET', '/api/admin/certificate-status-history?kind=request&id=cb-a', undefined, sales)).status, 403);
});
