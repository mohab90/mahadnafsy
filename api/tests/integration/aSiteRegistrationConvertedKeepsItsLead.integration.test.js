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

// QA 58: «قاعدة العملاء»'s buttons named ONLINE_EGYPT for everyone and the client had no owner, so a rep who converted one could not open it.
test('the client keeps the lead\'s rep, and with no branch named takes the lead\'s branch', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, assigned_sales_name, hidden, created_at) VALUES ('ld-conv-3', ?, 'ليد سعودي', '', '966501234567', 'site', 'new', 'ONLINE_SAUDI', 'st-rep-lead', 'مندوب الليد', 0, NOW())", [T]);
  await account('u-conv-3', 'conv.three@x.test', '+966501234567');
  const res = await app.call('POST', '/api/admin/registrations/u-conv-3/convert-online', { session: admin, body: {} });
  assert.equal(res.status, 200, res.text);
  const [[client]] = await pool.query('SELECT branch, assigned_sales_id, assigned_sales_name FROM subscribers WHERE id=?', [res.body.subscriberId]);
  assert.deepEqual({ ...client }, { branch: 'ONLINE_SAUDI', assigned_sales_id: 'st-rep-lead', assigned_sales_name: 'مندوب الليد' });
});

test('with no lead and no branch, the number decides the branch, and the rep converting it owns it and can open it', { skip }, async () => {
  const rep = await signInStaff(pool, app, { tenantId: T, id: 'st-conv-rep', role: 'sales', name: 'مندوب', permissions: ['manage_leads', 'view_subscribers'] });
  await account('u-conv-4', 'conv.four@x.test', '+97150123456');
  const res = await app.call('POST', '/api/admin/registrations/u-conv-4/convert-online', { session: rep, body: {} });
  assert.equal(res.status, 200, res.text);
  const [[client]] = await pool.query('SELECT branch, assigned_sales_id FROM subscribers WHERE id=?', [res.body.subscriberId]);
  assert.deepEqual({ ...client }, { branch: 'ONLINE_ABROAD', assigned_sales_id: 'st-conv-rep' });
  const opened = await app.call('GET', `/api/staff/subscribers?ids=${res.body.subscriberId}&limit=5`, { session: rep });
  assert.equal(opened.status, 200, opened.text);
  assert.equal(opened.body.length, 1, 'the rep finds the client they just opened');
});
