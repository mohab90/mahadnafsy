'use strict';
/**
 * kenzymoamen944gmail.com (owner, 2 Dec 2026): the desk typed a client's address without its @; it was saved, and a second, dead login was made on it beside the one the
 * client made herself with the real address — one person, one client code, two names in «حسابات الموقع». A new or changed address must have its @ and its dot; an old bad
 * one on file stays editable; no login is given a password on one; and a lead carrying one is converted without making it a login. Real MariaDB, over HTTP.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-bademail-it';
let pool; let app; let admin;

async function clean() {
  for (const table of ['subscribers', 'leads', 'users', 'client_events']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?${table === 'users' ? " AND role<>'staff'" : ''}`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await clean();
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-be-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  await clean().catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a new client\'s email without its @ is refused in words; a real one is saved', { skip }, async () => {
  const bad = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { name: 'عميلة', phone: '01012345601', email: 'kenzy944gmail.com', branch: 'ONLINE_EGYPT' } });
  assert.equal(bad.status, 400, bad.text);
  assert.equal(bad.body.code, 'EMAIL_INVALID');
  const good = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { name: 'عميلة', phone: '01012345601', email: 'kenzy944@gmail.com', branch: 'ONLINE_EGYPT' } });
  assert.equal(good.status, 200, good.text);
});

test('an old client with a bad address on file stays editable, but cannot be changed to another bad one nor given a login on it', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id) VALUES ('sub-be-old', ?, 'قديمة', '1012345602', 'old944gmail.com', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const edit = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-be-old', name: 'قديمة معدّلة', phone: '01012345602', email: 'old944gmail.com', branch: 'ONLINE_EGYPT' } });
  assert.equal(edit.status, 200, edit.text);
  const worse = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-be-old', name: 'قديمة', phone: '01012345602', email: 'other944gmail', branch: 'ONLINE_EGYPT' } });
  assert.equal(worse.status, 400, worse.text);
  const login = await app.call('POST', '/api/admin/subscribers', {
    session: admin, body: { id: 'sub-be-old', name: 'قديمة', phone: '01012345602', email: 'old944gmail.com', branch: 'ONLINE_EGYPT', credentialUpdate: { newPassword: 'Strong-Pass-2026' } },
  });
  assert.equal(login.status, 400, login.text);
  const [[made]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE tenant_id=? AND email='old944gmail.com'", [T]);
  assert.equal(Number(made.n), 0, 'no login on a bad address');
  const mended = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-be-old', name: 'قديمة', phone: '01012345602', email: 'old944@gmail.com', branch: 'ONLINE_EGYPT' } });
  assert.equal(mended.status, 200, mended.text);
});

test('a lead with a bad address is converted without making it a login or the client\'s email', { skip }, async () => {
  await pool.query(
    `INSERT INTO leads (id, tenant_id, client_code, name, phone, email, source, status, branch, created_at)
     VALUES ('lead-be-1', ?, 'C990001', 'ليد', '1012345603', 'lead944gmail.com', 'يدوي', 'NEW', 'ONLINE_EGYPT', NOW())`, [T]);
  const res = await app.call('POST', '/api/admin/leads/lead-be-1/convert', { session: admin, body: {} });
  assert.equal(res.status, 200, res.text);
  const [[sub]] = await pool.query("SELECT email FROM subscribers WHERE tenant_id=? AND phone LIKE '%1012345603'", [T]);
  assert.equal(sub.email, null);
  const [[bad]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE tenant_id=? AND email='lead944gmail.com'", [T]);
  assert.equal(Number(bad.n), 0);
});

test('a mistyped mailbox or an invented address is refused too (…@gmil.com, …@mahad.com, …@lead.local)', { skip }, async () => {
  for (const email of ['someone@gmil.com', 'someone@mahad.com', 'someone@lead.local', 'someone@gmail.con']) {
    const res = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { name: 'عميلة', phone: '01012345609', email, branch: 'ONLINE_EGYPT' } });
    assert.equal(res.status, 400, `${email}: ${res.text}`);
    assert.equal(res.body.code, 'EMAIL_INVALID');
  }
});
