'use strict';
/**
 * 9 Dec 2026 report, item 38: an account made for a person who was an «أونلاين دولي» lead opened their client record as «أونلاين مصر».
 * Real MariaDB, over HTTP. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff } = require('./support/http');
const T = 'tenant-default';
let pool; let app; let admin;
const make = (email, phone) => app.call('POST', '/api/admin/create-account', { session: admin, body: { email, name: 'تجربة الفرع', phone, password: 'Lab-Only-Pass-9!' } });
const branchOf = async email => (await pool.query('SELECT branch FROM subscribers WHERE tenant_id=? AND email=?', [T, email]))[0][0]?.branch;
const lead = (id, email, phone, branch) => pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES (?,?,'تجربة',?,?,'MANUAL','new',?,0,NOW())", [id, T, email, phone, branch]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-branch-admin', role: 'ADMIN' });
  await lead('ld-abroad', 'abroad@x.test', '971500000011', 'ONLINE_ABROAD');
  await lead('ld-stopped', 'stopped@x.test', '1066611055', 'TAGAMOA');
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('the new client takes the lead\'s branch', { skip }, async () => {
  const res = await make('abroad@x.test', '+971500000011');
  assert.equal(res.status, 200, res.text);
  assert.equal(await branchOf('abroad@x.test'), 'ONLINE_ABROAD');
});

test('never a stopped branch, and a person with no lead is online Egypt as before', { skip }, async () => {
  assert.equal((await make('stopped@x.test', '01066611055')).status, 200);
  assert.equal(await branchOf('stopped@x.test'), 'ONLINE_EGYPT');
  assert.equal((await make('nobody@x.test', '01066611066')).status, 200);
  assert.equal(await branchOf('nobody@x.test'), 'ONLINE_EGYPT');
});
