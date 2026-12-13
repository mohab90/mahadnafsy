'use strict';
/**
 * 13 Dec 2026, the owner: one person, one client code, linked across the system. «تحويل لعميل أونلاين» from the site's
 * registrations opened the client with a new code and left the person's lead open and unlinked: the lead kept
 * showing them as someone to sell to, under a code the client no longer had.
 * Now the client takes the lead's own code when no client holds it, is linked to the lead, and the lead is converted.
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

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-conv-online', role: 'ADMIN' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

const account = (id, email, phone) => pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active) VALUES (?,?,?,?,'x','من الموقع','user',1)", [id, T, email, phone]);
const convert = id => app.call('POST', `/api/admin/registrations/${id}/convert-online`, { session: admin, body: { branch: 'ONLINE_EGYPT' } });

test('the client takes the lead\'s code, is linked to it, and the lead is converted', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, client_code, name, email, phone, source, status, branch, hidden, created_at) VALUES ('ld-conv-1', ?, 'C9501', 'ليد', '', '1066650001', 'site', 'new', 'ONLINE_EGYPT', 0, NOW())", [T]);
  await account('u-conv-1', 'conv.one@x.test', '01066650001');
  const res = await convert('u-conv-1');
  assert.equal(res.status, 200, res.text);
  const [[client]] = await pool.query('SELECT client_code, lead_id FROM subscribers WHERE id=?', [res.body.subscriberId]);
  assert.equal(client.client_code, 'C9501');
  assert.equal(client.lead_id, 'ld-conv-1');
  const [[lead]] = await pool.query("SELECT status FROM leads WHERE id='ld-conv-1'");
  assert.equal(lead.status, 'converted');
});

test('someone with no lead is a client with a new code as before', { skip }, async () => {
  await account('u-conv-2', 'conv.two@x.test', '01066650002');
  const res = await convert('u-conv-2');
  assert.equal(res.status, 200, res.text);
  const [[client]] = await pool.query('SELECT client_code, lead_id FROM subscribers WHERE id=?', [res.body.subscriberId]);
  assert.ok(client.client_code);
  assert.equal(client.lead_id, null);
});
