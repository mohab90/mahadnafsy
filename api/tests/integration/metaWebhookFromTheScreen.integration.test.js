'use strict';
/**
 * 26 Nov 2026, «الواتساب في صندوق الرسايل مش بيستقبل اي رسايل … وكذلك ماسنجر»: the server held neither the Meta app's secret nor a verify
 * token, so Meta could not subscribe the callback and no post could be trusted. lib/metaWebhook.js keeps both where «قنوات المراسلة» sets
 * them. Against a real MariaDB: the verify token is made once and answers Meta's handshake on both addresses; a post signed with the secret
 * typed in the screen is accepted by both webhooks and lands in the inbox; a post signed with anything else is refused. Runs only with DB_*.
 */
const crypto = require('node:crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
for (const name of ['WHATSAPP_APP_SECRET', 'MESSENGER_APP_SECRET', 'FB_APP_SECRET', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', 'MESSENGER_WEBHOOK_VERIFY_TOKEN', 'FB_VERIFY_TOKEN']) delete process.env[name];
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-default';
const SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
let pool; let metaWebhook; let invoke;

// Calls a route's last handler the way Express would, with the raw body the signature is made over.
function makeInvoke() {
  const routers = [require('../../routes/whatsapp-webhook'), require('../../routes/messenger-webhook')];
  return async (method, path, { query = {}, body = null, signWith = null } = {}) => {
    const layer = routers.flatMap(router => router.stack).find(l => l.route?.path === path && l.route.methods[method.toLowerCase()]);
    const raw = Buffer.from(body ? JSON.stringify(body) : '');
    const headers = signWith ? { 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', signWith).update(raw).digest('hex')}` } : {};
    const req = { method, query, body, rawBody: raw, headers, tenantId: T, get: () => '' };
    return new Promise(resolve => {
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(payload) { resolve({ status: this.statusCode, body: payload }); },
        send(payload) { resolve({ status: this.statusCode, body: payload }); },
        sendStatus(code) { resolve({ status: code, body: null }); },
      };
      const stack = layer.route.stack;
      stack[stack.length - 1].handle(req, res, () => resolve({ status: 404 }));
    });
  };
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  metaWebhook = require('../../lib/metaWebhook');
  await pool.query("DELETE FROM tenant_settings WHERE tenant_id=? AND section='meta_webhook'", [T]);
  // The number the test posts to is one of the institute's channels: a message to a number no channel holds is dropped (report-fixes-2, C2).
  await pool.query("DELETE FROM messaging_channels WHERE tenant_id=? AND external_id='pn-test-1'", [T]);
  await require('../../lib/messagingChannels').createChannel({ tenantId: T, kind: 'whatsapp', provider: 'meta', label: 'رقم الاختبار', credentials: { metaPhoneId: 'pn-test-1', metaToken: 'test-token' } });
  invoke = makeInvoke();
});
after(async () => {
  if (!ENABLED) return;
  await pool.query("DELETE FROM tenant_settings WHERE tenant_id=? AND section='meta_webhook'", [T]);
  await pool.query("DELETE FROM messaging_channels WHERE tenant_id=? AND external_id='pn-test-1'", [T]).catch(() => {});
  await pool.query("DELETE FROM communications WHERE tenant_id=? AND content LIKE 'رسالة اختبار الصندوق%'", [T]).catch(() => {});
  await pool.end();
});

test('with nothing known, a post is refused as unconfigured and the handshake as unknown', { skip }, async () => {
  const post = await invoke('POST', '/api/webhooks/whatsapp/meta', { body: { entry: [] }, signWith: SECRET });
  assert.equal(post.status, 503);
  const shake = await invoke('GET', '/api/webhooks/whatsapp/meta', { query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'guess', 'hub.challenge': '42' } });
  assert.equal(shake.status, 403);
});

test('the screen\'s verify token answers Meta on both addresses, and is the same each time', { skip }, async () => {
  const { verifyToken } = await metaWebhook.webhookSettings(T);
  assert.ok(verifyToken.length >= 20);
  assert.equal((await metaWebhook.webhookSettings(T)).verifyToken, verifyToken, 'made once and kept');
  for (const path of ['/api/webhooks/whatsapp/meta', '/api/webhooks/messenger']) {
    const shake = await invoke('GET', path, { query: { 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken, 'hub.challenge': 'ch-77' } });
    assert.deepEqual([shake.status, shake.body], [200, 'ch-77'], path);
  }
});

test('the secret typed in the screen is kept sealed, accepts a signed post, and refuses any other signature', { skip }, async () => {
  await assert.rejects(metaWebhook.saveAppSecret(T, 'not-a-secret'), { statusCode: 400 });
  assert.deepEqual(await metaWebhook.saveAppSecret(T, SECRET), { saved: true, tail: '8f90' });
  const [[row]] = await pool.query("SELECT config_json FROM tenant_settings WHERE tenant_id=? AND section='meta_webhook'", [T]);
  assert.ok(!String(row.config_json).includes(SECRET), 'never stored in clear');

  const body = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn-test-1' },
    contacts: [{ wa_id: '201015559001', profile: { name: 'عميل' } }],
    messages: [{ from: '201015559001', id: `wamid.test.${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'رسالة اختبار الصندوق' } }] } }] }] };
  const forged = await invoke('POST', '/api/webhooks/whatsapp/meta', { body, signWith: 'ffffffffffffffffffffffffffffffff' });
  assert.equal(forged.status, 401);
  const signed = await invoke('POST', '/api/webhooks/whatsapp/meta', { body, signWith: SECRET });
  assert.equal(signed.status, 200, JSON.stringify(signed.body));
  assert.equal(signed.body.inbound, 1, 'the message is in the inbox');

  const page = await invoke('POST', '/api/webhooks/messenger', { body: { object: 'page', entry: [] }, signWith: SECRET });
  assert.equal(page.status, 200, 'the page webhook trusts the same app secret');
  assert.equal((await metaWebhook.saveAppSecret(T, '')).saved, false);
});

// 26 Nov 2026, the first real message: the number belonged to a HIDDEN lead (a login duplicate). The inbound path looked only at visible leads,
// could not create a second lead with the same number, and dropped the message. A hidden lead is the last resort, matched by its digits.
test('a message from a number only a hidden lead holds lands on that lead, not nowhere', { skip }, async () => {
  await metaWebhook.saveAppSecret(T, SECRET);
  await pool.query("DELETE FROM leads WHERE tenant_id=? AND id='lead-hidden-wa'", [T]);
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at) VALUES ('lead-hidden-wa', ?, 'مخفي', '+20 101 555 9002', 'website', 'new', 1, NOW())", [T]);
  const body = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn-test-1' },
    messages: [{ from: '201015559002', id: `wamid.hidden.${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'رسالة اختبار الصندوق 2' } }] } }] }] };
  const signed = await invoke('POST', '/api/webhooks/whatsapp/meta', { body, signWith: SECRET });
  assert.equal(signed.body.inbound, 1, JSON.stringify(signed.body));
  const [[row]] = await pool.query("SELECT lead_id FROM communications WHERE tenant_id=? AND provider_message_id=?", [T, body.entry[0].changes[0].value.messages[0].id]);
  assert.equal(row.lead_id, 'lead-hidden-wa');
  await pool.query("DELETE FROM leads WHERE tenant_id=? AND id='lead-hidden-wa'", [T]).catch(() => {});
  await metaWebhook.saveAppSecret(T, '');
});
