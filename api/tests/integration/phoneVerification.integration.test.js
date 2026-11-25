'use strict';
/**
 * 25 Nov 2026, the owner: «خليه فعلا يتاكد ان هو الرقم بتاعه بكود واتس». An account that typed an old client's number sees nothing of that
 * client — not through the per-request lookup (lib/subscriberIdentity.js) nor the sweep (lib/autoLinkAccounts.js) — until a WhatsApp code
 * sent to that number proves it (lib/phoneVerification.js); then it is that client. Runs only with DB_*.
 */
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';

// The provider: records the code that would have gone out.
const sent = [];
const whatsappPath = path.join(__dirname, '..', '..', 'lib', 'whatsapp.js');
const real = ENABLED ? require(whatsappPath) : {};
require.cache[whatsappPath] = {
  id: whatsappPath, filename: whatsappPath, loaded: true,
  exports: { ...real, sendWhatsApp: async (to, message) => { sent.push({ to, code: (message.match(/\d{6}/) || [])[0] }); return { ok: true }; } },
};

const T = 'tenant-phone-verify-it';
const USER = 'pv-user-1';
const CLIENT = 'pv-sub-1';
let pool; let verification; let resolveSubscriberRow;

async function clean() {
  await pool.query('DELETE FROM otp_codes WHERE tenant_id=?', [T]);
  for (const table of ['subscribers', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]);
}
const lookup = () => resolveSubscriberRow({ tenantId: T, user: { uid: USER, email: 'newcomer@x.test' } }, ['id'], pool);
const owner = async () => (await pool.query('SELECT firebase_uid FROM subscribers WHERE id=? AND tenant_id=?', [CLIENT, T]))[0][0].firebase_uid;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  verification = require('../../lib/phoneVerification');
  ({ resolveSubscriberRow } = require('../../lib/subscriberIdentity'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  // An old client, and a new site account that typed their number (its e-mail is unproven, as at sign-up).
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, is_active) VALUES (?, ?, 'PV1', 'عميل قديم', '01015552001', 'ONLINE_EGYPT', 1)", [CLIENT, T]);
  await pool.query("INSERT INTO users (id, tenant_id, email, email_unverified, phone, password_hash, name, role, is_active) VALUES (?, ?, 'newcomer@x.test', 1, '201015552001', 'x', 'جديد', 'user', 1)", [USER, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('an unproven number reaches no client, by the lookup or the sweep', { skip }, async () => {
  assert.equal(await lookup(), null, 'the account sees no client record');
  await require('../../lib/autoLinkAccounts').autoLinkAccounts(pool, { tenantId: T, userIds: [USER] });
  assert.equal(await owner(), null, 'and is not linked to one');
  assert.deepEqual(await verification.phoneStatus({ tenantId: T, userId: USER }), { phone: '201015552001', verified: false });
});

test('a wrong code proves nothing; the code sent on WhatsApp proves the number and links the client', { skip }, async () => {
  const asked = await verification.requestPhoneCode({ tenantId: T, userId: USER });
  assert.equal(asked.sent, true);
  const { to, code } = sent.at(-1);
  assert.equal(to, '201015552001', 'the code goes to the number on the account');
  const wrong = code === '000000' ? '111111' : '000000';
  await assert.rejects(verification.verifyPhoneCode({ tenantId: T, userId: USER, code: wrong }), { code: 'BAD_CODE' });
  assert.equal(await owner(), null);
  await assert.rejects(verification.requestPhoneCode({ tenantId: T, userId: USER }), { code: 'TOO_SOON' }, 'no second code within the minute');
  const done = await verification.verifyPhoneCode({ tenantId: T, userId: USER, code });
  assert.deepEqual(done, { ok: true, verified: true, linked: true });
  assert.equal(await owner(), USER);
  assert.equal((await lookup())?.id, CLIENT, 'the account now sees the client record');
  await assert.rejects(verification.verifyPhoneCode({ tenantId: T, userId: 'pv-nobody', code }), { statusCode: 401 });
});

test('a code is tied to its own account: another account cannot use it', { skip }, async () => {
  await pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active) VALUES ('pv-user-2', ?, 'other@x.test', '201015552002', 'x', 'تاني', 'user', 1)", [T]);
  await verification.requestPhoneCode({ tenantId: T, userId: 'pv-user-2' });
  const { code } = sent.at(-1);
  await pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active) VALUES ('pv-user-3', ?, 'third@x.test', '201015552003', 'x', 'تالت', 'user', 1)", [T]);
  await assert.rejects(verification.verifyPhoneCode({ tenantId: T, userId: 'pv-user-3', code }), { code: 'BAD_CODE' });
});
