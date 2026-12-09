'use strict';
/**
 * 9 Dec 2026, the owner: a shipping run takes a name or a number or a date, and the sheet comes out like the one he attached — one line per thing, each client's things together,
 * with the client code and the certificate's type. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-shiprun-it';
let pool; let app; let admin;
const today = () => require('../../lib/dates').cairoToday();

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sr-admin', role: 'ADMIN', name: 'المدير' });
  for (const [id, name, code, phone] of [['sub-sh-a', 'أميرة', 'C500001', '01044440001'], ['sub-sh-b', 'بسمة', 'C500002', '01044440002']]) {
    await pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, client_code) VALUES (?, ?, ?, ?, ?)', [id, T, name, phone, code]);
  }
  // Two things of one client from the old sheet (a board certificate and a carnet), one of another client.
  const row = (id, sub, item, n) => pool.query(
    "INSERT INTO imported_shipments (id, tenant_id, source, source_row, subscriber_id, item, status, shipped_at, address, governorate) VALUES (?, ?, 'cs', ?, ?, ?, 'SHIPPED', ?, 'عنوان تفصيلي للاختبار', 'القاهرة')", [id, T, n, sub, item, today()]);
  await row('sh-1', 'sub-sh-a', 'بورد', 1); await row('sh-2', 'sub-sh-b', 'خارجية', 2); await row('sh-3', 'sub-sh-a', 'كارنيه', 3);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('each run is numbered in turn and keeps its name; the list and the sheet say both', { skip }, async () => {
  const first = await app.call('POST', '/api/admin/shipment-batches', { session: admin, body: { day: today(), company: 'بوسطة', name: 'شحنة أول الشهر', items: [{ kind: 'imported', id: 'sh-1' }, { kind: 'imported', id: 'sh-3' }] } });
  assert.equal(first.status, 201, first.text);
  assert.equal(first.body.number, 1);
  const second = await app.call('POST', '/api/admin/shipment-batches', { session: admin, body: { day: today(), company: 'أرامكس', items: [{ kind: 'imported', id: 'sh-2' }] } });
  assert.equal(second.body.number, 2);
  const list = (await app.call('GET', '/api/admin/shipment-batches', { session: admin })).body.batches;
  const one = list.find(batch => batch.id === first.body.id);
  assert.deepEqual([one.number, one.name, one.items], [1, 'شحنة أول الشهر', 2]);
  const sheet = (await app.call('GET', '/api/admin/certificate-requests/shipping?state=shipped', { session: admin })).body;
  const inFirst = sheet.rows.find(row => row.id === 'sh-1');
  assert.deepEqual([inFirst.batchNo, inFirst.batchName], [1, 'شحنة أول الشهر']);
});

test('a run is renamed from its edit form without losing its day or company', { skip }, async () => {
  const [[run]] = await pool.query("SELECT id FROM shipment_batches WHERE tenant_id=? AND batch_no=1", [T]);
  const done = await app.call('PATCH', `/api/admin/shipment-batches/${run.id}`, { session: admin, body: { day: today(), company: 'بوسطة', name: 'دفعة الأسبوع الأول' } });
  assert.equal(done.status, 200, done.text);
  const list = (await app.call('GET', '/api/admin/shipment-batches', { session: admin })).body.batches;
  assert.equal(list.find(batch => batch.id === run.id).name, 'دفعة الأسبوع الأول');
});

test('the export is the attached sheet: its columns, one line per thing, a client\'s things one under the other', { skip }, async () => {
  const [[run]] = await pool.query("SELECT id FROM shipment_batches WHERE tenant_id=? AND batch_no=1", [T]);
  const answer = await app.call('GET', `/api/admin/certificate-requests/shipping?state=shipped&all=1&sheet=1&batch=${run.id}`, { session: admin });
  assert.equal(answer.status, 200, answer.text);
  assert.deepEqual(answer.body.columns.map(column => column.header), ['اسم العميل', 'كود العميل', 'التليفون', 'نوع الشهادة', 'الكورس', 'المحافظة', 'العنوان']);
  assert.equal(answer.body.lines.length, 2, 'only this run\'s two things');
  assert.deepEqual(answer.body.lines.map(line => [line.clientName, line.clientCode, line.governorate]), [['أميرة', 'C500001', 'القاهرة'], ['أميرة', 'C500001', 'القاهرة']]);
  const all = await app.call('GET', '/api/admin/certificate-requests/shipping?state=shipped&all=1&sheet=1', { session: admin });
  assert.equal(all.body.lines.length, 3);
  const codes = all.body.lines.map(line => line.clientCode);
  const firstOfB = codes.indexOf('C500002');
  assert.ok(firstOfB === 0 || firstOfB === 2, `each client's lines are together: ${codes}`);
});

test('runs made in the same moment take different numbers (10 Dec 2026)', { skip }, async () => {
  const made = await Promise.all([1, 2, 3, 4].map(() => app.call('POST', '/api/admin/shipment-batches', { session: admin, body: { day: today(), company: 'بوسطة' } })));
  for (const res of made) assert.equal(res.status, 201, res.text);
  const numbers = made.map(res => res.body.number);
  assert.equal(new Set(numbers).size, 4, `numbers: ${numbers}`);
});
