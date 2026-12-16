'use strict';
/**
 * 13 Dec 2026, the owner: no client twice by phone, email or client code. «إنشاء حساب» at the desk looked for the
 * client by email alone when it made a new login: a client already on the books under their number with no email (a
 * sheet or desk client) got a second client record, with no client code and no link to their lead.
 * Now the client on the number (first or second, any spelling) is the one, keeps their file and takes the email;
 * a new client is opened with a code (their lead's own, when it is free) and linked to their lead.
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
const make = (email, phone) => app.call('POST', '/api/admin/create-account', { session: admin, body: { email, name: 'من الديسك', phone, password: 'Lab-Only-Pass-9!' } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-desk-acc', role: 'ADMIN' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a client on the books by their number is the client the new login opens', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch) VALUES ('sub-desk-1', ?, 'C9401', 'عميلة من الشيت', '01066640001', 'ONLINE_EGYPT')", [T]);
  const res = await make('desk.one@x.test', '+201066640001');
  assert.equal(res.status, 200, res.text);
  const [rows] = await pool.query("SELECT id, email FROM subscribers WHERE tenant_id=? AND (phone LIKE '%066640001' OR LOWER(email)='desk.one@x.test')", [T]);
  assert.deepEqual(rows.map(r => r.id), ['sub-desk-1'], 'one client, not two');
  assert.equal(rows[0].email, 'desk.one@x.test', 'and their file has the email now');
});

test('a client under their second number is found too', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, phone2, branch) VALUES ('sub-desk-2', ?, 'C9402', 'عميل برقمين', '1066649999', '1066640002', 'ONLINE_EGYPT')", [T]);
  assert.equal((await make('desk.two@x.test', '01066640002')).status, 200);
  const [rows] = await pool.query("SELECT id FROM subscribers WHERE tenant_id=? AND (phone2='1066640002' OR phone LIKE '%066640002' OR LOWER(email)='desk.two@x.test')", [T]);
  assert.deepEqual(rows.map(r => r.id), ['sub-desk-2']);
});

test('a new client gets their lead\'s code and is linked to the lead', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, client_code, name, email, phone, source, status, branch, hidden, created_at) VALUES ('ld-desk-3', ?, 'C9403', 'ليد', '', '1066640003', 'MANUAL', 'new', 'ONLINE_EGYPT', 0, NOW())", [T]);
  assert.equal((await make('desk.three@x.test', '01066640003')).status, 200);
  const [[client]] = await pool.query("SELECT client_code, lead_id FROM subscribers WHERE tenant_id=? AND email='desk.three@x.test'", [T]);
  assert.equal(client.client_code, 'C9403');
  assert.equal(client.lead_id, 'ld-desk-3');
});

test('a new client with no lead still gets a code of their own', { skip }, async () => {
  assert.equal((await make('desk.four@x.test', '01066640004')).status, 200);
  const [[client]] = await pool.query("SELECT client_code FROM subscribers WHERE tenant_id=? AND email='desk.four@x.test'", [T]);
  assert.ok(client.client_code, 'a code');
});

test('a login brought back is still its own record\'s, found by the number under another address (5 Oct)', { skip }, async () => {
  await pool.query("INSERT INTO users (id, tenant_id, email, password_hash, name, role, is_active) VALUES ('u-desk-5', ?, 'desk.five@x.test', 'x', 'قديم', 'user', 0)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, email, phone, branch) VALUES ('sub-desk-5', ?, 'C9405', 'قديم', 'old.five@x.test', '1066640005', 'ONLINE_EGYPT')", [T]);
  const res = await make('desk.five@x.test', '01066640005');
  assert.equal(res.status, 200, res.text);
  const [rows] = await pool.query("SELECT id FROM subscribers WHERE tenant_id=? AND (phone LIKE '%066640005' OR LOWER(email)='desk.five@x.test')", [T]);
  assert.deepEqual(rows.map(r => r.id), ['sub-desk-5']);
});
