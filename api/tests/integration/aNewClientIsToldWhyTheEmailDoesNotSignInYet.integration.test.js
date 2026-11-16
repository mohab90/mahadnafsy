'use strict';
/**
 * 16 Nov 2026 full test: a client who signed up on the site could not sign in with the e-mail they had just typed («الإيميل أو كلمة المرور غير صحيحة») because the address was not proven yet,
 * and nothing said so; and three browsers in the first hour locked the account («مسموح جهازين بس»). Now the sign-up says the address is waiting for proof and the number is the way in
 * meanwhile, the sign-in with the right password says the same, and an account in its first week may use more devices. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, ensureTenant } = require('./support/http');

const T = 'tenant-newclient-it';
const PASSWORD = 'Integration-Pass-2026!';
let pool; let app;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const post = (path, body, headers = {}) => app.call('POST', path, { tenantId: T, body, headers: { 'cf-ipcountry': 'EG', ...headers } });

test('the sign-up says the address is waiting for proof and the number is the way in until then', { skip }, async () => {
  const res = await post('/api/auth/register', { email: 'new.client@example.test', password: PASSWORD, name: 'عميل جديد', phone: '01077770001' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.emailVerificationPending, true);
  assert.match(res.body.notice, /برقم الموبايل/);
  assert.match(res.body.notice, /تأكيد/);
});

test('signing in with that e-mail and the right password says why it does not work yet — the wrong password learns nothing', { skip }, async () => {
  const right = await post('/api/auth/login', { email: 'new.client@example.test', password: PASSWORD });
  assert.equal(right.status, 401, right.text);
  assert.equal(right.body.code, 'EMAIL_NOT_VERIFIED');
  assert.match(right.body.error, /ادخل برقم الموبايل/);
  const wrong = await post('/api/auth/login', { email: 'new.client@example.test', password: 'not-the-password-1' });
  assert.equal(wrong.status, 401);
  assert.notEqual(wrong.body.code, 'EMAIL_NOT_VERIFIED', 'a stranger guessing passwords is not told the address exists');
  const stranger = await post('/api/auth/login', { email: 'nobody.at.all@example.test', password: PASSWORD });
  assert.equal(stranger.status, 401);
  assert.equal(stranger.body.error, wrong.body.error, 'the same answer as an unknown address');
});

test('the number signs in, whatever the address\'s state', { skip }, async () => {
  const res = await post('/api/auth/login', { email: '01077770001', password: PASSWORD });
  assert.equal(res.status, 200, res.text);
});

test('an account in its first week may sign in from more devices; an older one keeps two', { skip }, async () => {
  const { registerCustomerDevice, MAX_CUSTOMER_DEVICES, NEW_ACCOUNT_MAX_DEVICES } = require('../../lib/customerDevices');
  assert.ok(NEW_ACCOUNT_MAX_DEVICES > MAX_CUSTOMER_DEVICES, 'a new account has room to try the site from phone, laptop and a friend\'s screen');
  const device = n => ({ headers: { cookie: `mahadDevice=00000000-0000-4000-8000-${String(n).padStart(12, '0')}` }, get: () => 'it', res: { append() {} } });
  await pool.query(
    `INSERT INTO users (id, tenant_id, firebase_uid, email, password_hash, name, role, is_active, session_version, created_at) VALUES
      ('u-dev-new', ?, 'u-dev-new', 'dev.new@example.test', 'x', 'جديد', 'user', 1, 1, UTC_TIMESTAMP()),
      ('u-dev-old', ?, 'u-dev-old', 'dev.old@example.test', 'x', 'قديم', 'user', 1, 1, UTC_TIMESTAMP() - INTERVAL 30 DAY)`, [T, T]);
  for (let n = 1; n <= NEW_ACCOUNT_MAX_DEVICES; n += 1) {
    await registerCustomerDevice(pool, { tenantId: T, userId: 'u-dev-new', req: device(n) });
  }
  await assert.rejects(registerCustomerDevice(pool, { tenantId: T, userId: 'u-dev-new', req: device(99) }), { code: 'DEVICE_LIMIT' });
  for (let n = 1; n <= MAX_CUSTOMER_DEVICES; n += 1) {
    await registerCustomerDevice(pool, { tenantId: T, userId: 'u-dev-old', req: device(100 + n) });
  }
  await assert.rejects(registerCustomerDevice(pool, { tenantId: T, userId: 'u-dev-old', req: device(199) }), { code: 'DEVICE_LIMIT' });
});
