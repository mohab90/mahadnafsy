'use strict';
/**
 * «حالة الحساب» and «ابعت رابط تفعيل تاني» (9 Dec 2026): a client is active, link sent, link expired or none; a resend renews the latest unused link (a new token,
 * a new expiry) and queues it on WhatsApp once a Cairo day; one with an account, no phone or no paid payment is refused. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-siteaccount-it';
let pool; let lib;

async function clean() {
  for (const table of ['message_outbox', 'site_activation_links', 'payments', 'users', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}
const client = (id, phone, uid = null) => pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, firebase_uid) VALUES (?, ?, ?, ?, ?)', [id, T, `عميلة ${id}`, phone, uid]);
const paid = (id, sub) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date) VALUES (?, ?, ?, 1000, 1000, 'EGP', 'paid', 'COURSE', 'انستا باي 6046', NOW())`, [id, T, sub]);
const link = (id, sub, pay, days) => pool.query(
  `INSERT INTO site_activation_links (id, tenant_id, subscriber_id, payment_id, token_hash, expires_at) VALUES (?, ?, ?, ?, ?, NOW() + INTERVAL ? DAY)`, [id, T, sub, pay, id.padEnd(64, '0'), days]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  lib = require('../../lib/clientSiteAccount');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end?.().catch(() => {}); } });

test('each client reads as active, link sent, link expired or none', { skip }, async () => {
  await pool.query("INSERT INTO users (id, tenant_id, email, password_hash, is_active) VALUES ('u-sa-1', ?, 'sa1@it.test', 'x', 1)", [T]);
  await client('sa-active', '01011110001', 'u-sa-1');
  await client('sa-sent', '01011110002'); await paid('p-sa-2', 'sa-sent'); await link('l-sa-2', 'sa-sent', 'p-sa-2', 5);
  await client('sa-expired', '01011110003'); await paid('p-sa-3', 'sa-expired'); await link('l-sa-3', 'sa-expired', 'p-sa-3', -1);
  await client('sa-none', '01011110004');
  const status = await lib.siteAccountStatus(pool, T, ['sa-active', 'sa-sent', 'sa-expired', 'sa-none']);
  assert.deepEqual(Object.fromEntries(status), { 'sa-active': 'active', 'sa-sent': 'link_sent', 'sa-expired': 'link_expired', 'sa-none': 'none' });
});

test('a resend renews the expired link and queues it once a day; an account, no phone or no payment is refused', { skip }, async () => {
  const before = (await pool.query("SELECT token_hash FROM site_activation_links WHERE id='l-sa-3'"))[0][0].token_hash;
  assert.deepEqual(await lib.resendActivationLink(pool, { tenantId: T, subscriberId: 'sa-expired' }), { queued: true });
  const [[renewed]] = await pool.query("SELECT token_hash, expires_at > NOW() AS open FROM site_activation_links WHERE id='l-sa-3'");
  assert.notEqual(renewed.token_hash, before);
  assert.equal(Number(renewed.open), 1);
  assert.equal((await lib.siteAccountStatus(pool, T, ['sa-expired'])).get('sa-expired'), 'link_sent');
  const [[queued]] = await pool.query("SELECT recipient, payload_json AS payload FROM message_outbox WHERE tenant_id=? AND ref_id='sa-expired'", [T]);
  assert.match(typeof queued.payload === 'string' ? queued.payload : JSON.stringify(queued.payload), /\/activate\?t=/);
  await assert.rejects(lib.resendActivationLink(pool, { tenantId: T, subscriberId: 'sa-expired' }), { code: 'ALREADY_TODAY' });
  await assert.rejects(lib.resendActivationLink(pool, { tenantId: T, subscriberId: 'sa-active' }), { code: 'HAS_ACCOUNT' });
  await assert.rejects(lib.resendActivationLink(pool, { tenantId: T, subscriberId: 'sa-none' }), { code: 'NO_PAYMENT' });
  await client('sa-nophone', '');
  await assert.rejects(lib.resendActivationLink(pool, { tenantId: T, subscriberId: 'sa-nophone' }), { code: 'NO_PHONE' });
});

test('a client with a paid payment and no link gets one made on it', { skip }, async () => {
  await paid('p-sa-4', 'sa-none');
  assert.deepEqual(await lib.resendActivationLink(pool, { tenantId: T, subscriberId: 'sa-none' }), { queued: true });
  const [[made]] = await pool.query("SELECT payment_id FROM site_activation_links WHERE tenant_id=? AND subscriber_id='sa-none'", [T]);
  assert.equal(made.payment_id, 'p-sa-4');
});
