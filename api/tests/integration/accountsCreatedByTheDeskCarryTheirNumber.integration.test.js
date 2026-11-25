'use strict';
/**
 * 25 Nov 2026 (review of the comparison report, S11): a login the desk creates for a client — «حجز» (POST /api/staff/enrollment-welcome) —
 * was written without users.phone, so the client could not sign in with the number the temporary password was sent to
 * (sign-in by number reads users.phone). Against a real MariaDB over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-desk-phone-it';
let pool; let app; let admin;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  require('../../lib/email').mailer.sendMail = async () => ({ accepted: [], messageId: 'm1' }); // nothing leaves the test
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-deskphone-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => { if (ENABLED) { await pool.query('DELETE FROM users WHERE tenant_id=? AND email LIKE ?', [T, '%@desk-phone.test']).catch(() => {}); await app?.close?.(); await pool.end(); } });

const welcome = body => app.call('POST', '/api/staff/enrollment-welcome', { session: admin, body });

test('the login created at booking holds the number it was sent to, in the form sign-in reads', { skip }, async () => {
  const res = await welcome({ email: 'first@desk-phone.test', name: 'عميلة أولى', phone: '01012345678', branch: 'ONLINE_EGYPT', courseIds: [] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query('SELECT phone FROM users WHERE tenant_id=? AND email=?', [T, 'first@desk-phone.test']);
  assert.equal(row.phone, '1012345678');
});

test('a number another login already holds is left off, and the booking still goes through', { skip }, async () => {
  const res = await welcome({ email: 'second@desk-phone.test', name: 'عميلة تانية', phone: '01012345678', branch: 'ONLINE_EGYPT', courseIds: [] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query('SELECT phone FROM users WHERE tenant_id=? AND email=?', [T, 'second@desk-phone.test']);
  assert.equal(row.phone, null);
});

test('no number at all: the login is created without one, as before', { skip }, async () => {
  const res = await welcome({ email: 'third@desk-phone.test', name: 'عميلة تالتة', branch: 'ONLINE_EGYPT', courseIds: [] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [[row]] = await pool.query('SELECT phone FROM users WHERE tenant_id=? AND email=?', [T, 'third@desk-phone.test']);
  assert.equal(row.phone, null);
});
