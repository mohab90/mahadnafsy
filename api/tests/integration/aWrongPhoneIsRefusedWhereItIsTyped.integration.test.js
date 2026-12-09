'use strict';
/**
 * 16 Nov 2026 full test, over HTTP on a real MariaDB: the site's lead form, the public lead capture, «إضافة ليد» and a new client refuse a number that is not a number, in words,
 * before anything is saved; a real number goes through; an existing client with an old bad number can still be edited (the rule is for entry, not a lock on the damage).
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-badphone-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-bp-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const count = async table => Number((await pool.query(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id=?`, [T]))[0][0].n);

test('the site\'s forms refuse «123» before saving anything', { skip }, async () => {
  const leads = await count('leads');
  for (const path of ['/api/registrations', '/api/leads-public']) {
    const res = await app.call('POST', path, { tenantId: T, headers: { 'cf-ipcountry': 'EG' }, body: { name: 'تجربة', phone: '123', source: 'site' } });
    assert.equal(res.status, 400, `${path}: ${res.text}`);
    assert.equal(res.body.code, 'PHONE_INVALID', path);
  }
  assert.equal(await count('leads'), leads, 'no lead was made');
});

test('«إضافة ليد» refuses «0102» and takes a real number', { skip }, async () => {
  const bad = await app.call('POST', '/api/admin/leads', { session: admin, body: { name: 'ليد غلط', phone: '0102', source: 'يدوي', branch: 'ONLINE_EGYPT' } });
  assert.equal(bad.status, 400, bad.text);
  assert.equal(bad.body.code, 'PHONE_INVALID');
  const good = await app.call('POST', '/api/admin/leads', { session: admin, body: { name: 'ليد سليم', phone: '01012340001', source: 'يدوي', branch: 'ONLINE_EGYPT' } });
  assert.equal(good.status, 200, good.text);
});

test('«إضافة ليد» asks where the lead came from (9 Dec 2026: «مصدر الليد إجباري»)', { skip }, async () => {
  const none = await app.call('POST', '/api/admin/leads', { session: admin, body: { name: 'ليد من غير مصدر', phone: '01012340009', branch: 'ONLINE_EGYPT' } });
  assert.equal(none.status, 400, none.text);
  assert.equal(none.body.code, 'LEAD_SOURCE_REQUIRED');
});

test('a new client needs a real number when one is typed; an old client with a bad one stays editable', { skip }, async () => {
  const bad = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { name: 'عميل غلط', phone: '123', branch: 'ONLINE_EGYPT' } });
  assert.equal(bad.status, 400, bad.text);
  assert.equal(bad.body.code, 'PHONE_INVALID');
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-bp-old', ?, 'قديم', '0102', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const edit = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-bp-old', name: 'قديم معدّل', phone: '0102', branch: 'ONLINE_EGYPT' } });
  assert.equal(edit.status, 200, edit.text);
});

test('a new client with a real number is saved', { skip }, async () => {
  const good = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { name: 'عميل سليم', phone: '01012340002', branch: 'ONLINE_EGYPT' } });
  assert.equal(good.status, 200, good.text);
});
