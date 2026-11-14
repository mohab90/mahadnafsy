'use strict';
/**
 * 14 Nov 2026, «واي جدول في كل السيستم خليني اقدر اتحكم في مساحة الأعمدة ... وتتثبت عند الكل»: the column widths the management approves
 * (routes/table-layouts.js). Any signed-in staff reads them; only the management (admin / manager roles, or the owner) saves or resets one table's;
 * what is refused is refused whole; a save leaves an audit row and is on the next read. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-table-layouts-it';
let pool; let app; let admin; let manager; let sales; let other; let customer;

const URL = '/api/admin/table-layouts';
const READ = '/api/staff/table-layouts';
const tableUrl = id => `${URL}/${encodeURIComponent(id)}`;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-tl-admin', role: 'ADMIN', name: 'مدير' });
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-tl-mgr', role: 'MANAGER', name: 'مدير عام' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-tl-sales', role: 'SALES', name: 'مبيعات' });
  other = await signInStaff(pool, app, { tenantId: T, id: 'st-tl-acc', role: 'ACCOUNTANT', name: 'محاسب' });
  customer = await signInCustomer(pool, app, { tenantId: T, id: 'cu-tl-1' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('anyone signed in as staff reads the layouts; nobody else does', { skip }, async () => {
  const read = await app.call('GET', READ, { session: sales });
  assert.equal(read.status, 200, read.text);
  assert.deepEqual(read.body, {}, 'nothing approved yet is an empty map');
  assert.equal((await app.call('GET', READ, { tenantId: T })).status, 401, 'without a session there is nothing to read');
});

test('only the management saves or resets a table', { skip }, async () => {
  for (const who of [sales, other]) {
    const put = await app.call('PUT', tableUrl('overview:0'), { session: who, body: { columns: { 'الاسم': 200 } } });
    assert.equal(put.status, 403, `${who.staffId} must not be able to save sizes for everybody`);
    const del = await app.call('DELETE', tableUrl('overview:0'), { session: who });
    assert.equal(del.status, 403);
  }
  assert.deepEqual((await app.call('GET', READ, { session: sales })).body, {}, 'a refused save changed nothing');
});

test('the admin saves, everybody reads it back, and a reset brings the table back to its defaults', { skip }, async () => {
  const columns = { 'الاسم': 220, 'الدورة': 310, '2': 90 };
  const put = await app.call('PUT', tableUrl('daqqi-schedule:0'), { session: admin, body: { columns } });
  assert.equal(put.status, 200, put.text);
  assert.deepEqual(put.body, { 'daqqi-schedule:0': columns });

  const seen = await app.call('GET', READ, { session: sales });
  assert.deepEqual(seen.body['daqqi-schedule:0'], columns, 'the very next read by another member of staff has the saved sizes');

  assert.deepEqual((await app.call('GET', READ, { session: customer })).body, {}, 'a signed-in client who is not staff is shown nothing');
  assert.equal((await app.call('PUT', tableUrl('daqqi-schedule:0'), { session: customer, body: { columns: { a: 100 } } })).status, 403, 'nor may he save');

  const second = await app.call('PUT', tableUrl('leads:1'), { session: manager, body: { columns: { 'الهاتف': 140 } } });
  assert.equal(second.status, 200, second.text);
  const both = (await app.call('GET', READ, { session: other })).body;
  assert.deepEqual(Object.keys(both).sort(), ['daqqi-schedule:0', 'leads:1'], 'a second table is added beside the first');

  const replaced = await app.call('PUT', tableUrl('daqqi-schedule:0'), { session: admin, body: { columns: { 'الاسم': 150 } } });
  assert.equal(replaced.status, 200);
  assert.deepEqual((await app.call('GET', READ, { session: sales })).body['daqqi-schedule:0'], { 'الاسم': 150 }, 'a save replaces that table\'s sizes');

  const del = await app.call('DELETE', tableUrl('daqqi-schedule:0'), { session: admin });
  assert.equal(del.status, 200, del.text);
  const after = (await app.call('GET', READ, { session: sales })).body;
  assert.equal(after['daqqi-schedule:0'], undefined, 'a reset removes the table');
  assert.deepEqual(after['leads:1'], { 'الهاتف': 140 }, 'and only that table');
});

test('what is not a table id, a column key or a sensible width is refused whole', { skip }, async () => {
  const before = (await app.call('GET', READ, { session: sales })).body;
  const bad = [
    [tableUrl('a b'), { 'x': 100 }, 'a space in the table id'],
    [tableUrl('x'.repeat(81)), { 'x': 100 }, 'a table id too long'],
    [tableUrl('t:0'), { 'a/b': 100 }, 'a slash in a column key'],
    [tableUrl('t:0'), { 'x': 39 }, 'narrower than 40'],
    [tableUrl('t:0'), { 'x': 801 }, 'wider than 800'],
    [tableUrl('t:0'), { 'x': 100.5 }, 'not a whole number'],
    [tableUrl('t:0'), { 'x': '100' }, 'a string width'],
    [tableUrl('t:0'), {}, 'no column at all'],
    [tableUrl('t:0'), Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`c${i}`, 100])), 'more than 60 columns'],
  ];
  for (const [url, columns, why] of bad) {
    const put = await app.call('PUT', url, { session: admin, body: { columns } });
    assert.equal(put.status, 400, `${why}: ${put.text}`);
  }
  assert.equal((await app.call('PUT', tableUrl('t:0'), { session: admin, body: { columns: [100] } })).status, 400, 'an array is not a column map');
  assert.equal((await app.call('PUT', tableUrl('t:0'), { session: admin, body: {} })).status, 400, 'no columns key');
  assert.deepEqual((await app.call('GET', READ, { session: sales })).body, before, 'none of them was stored');
});

test('a save is in the audit log under the one who made it', { skip }, async () => {
  await app.call('PUT', tableUrl('audit:0'), { session: admin, body: { columns: { 'الاسم': 100 } } });
  let row;
  for (let attempt = 0; attempt < 20 && !row; attempt++) {
    [[row]] = await pool.query(
      "SELECT label, actor, details FROM activity_logs WHERE tenant_id=? AND entity='table-layouts' AND details LIKE 'PUT %audit%' LIMIT 1", [T]);
    if (!row) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(row, 'an audit row for the save');
  assert.equal(row.actor, admin.email);
  assert.match(row.label, /مقاسات/, 'in words a person reads');
});
