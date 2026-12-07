'use strict';
/**
 * 19 Nov 2026: a client whose payment is confirmed gets a WhatsApp from the branch's own number — Dokki's from the Dokki number,
 * everyone else's from customer service's — once per payment, through the outbox, never to a number that wrote «ستوب». A NEW
 * online client's message carries a personal link that opens their site account, tied to their record, and signs them in.
 * The provider is a fake: nothing leaves the machine. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-paywa-it';
let pool; let app; let admin; let senders;

const waitFor = async (check, ms = 4000) => {
  const until = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > until) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
};
const payloadOf = row => (typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json);
const outboxOf = async paymentId => {
  const [rows] = await pool.query("SELECT * FROM message_outbox WHERE tenant_id=? AND ref_type='payment_confirmed' AND ref_id=?", [T, paymentId]);
  return rows;
};

async function client(id, { branch, phone, email = null }) {
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP())`,
    [id, T, `منى ${id}`, phone, email, branch]);
}
async function pendingPayment(id, subscriberId, branch) {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title)
     VALUES (?, ?, ?, ?, 'co-paywa', 1500, 'EGP', 'COURSE', 'فودافون كاش', NOW(), 'pending', 'كورس العلاج المعرفي')`, [id, T, subscriberId, branch]);
}
const confirm = id => app.call('PATCH', `/api/admin/payments/${id}/status`, { session: admin, body: { status: 'paid' } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  senders = require('../../lib/paymentConfirmedWhatsApp');
  require('../../lib/email').sendEmail = async (to, subject, html) => { mails.push({ to, code: (String(html).match(/otp-box">([0-9]{6})</) || [])[1] }); return { accepted: [to] }; };
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-paywa-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-paywa', ?, 'كورس العلاج المعرفي', '', '', '', '', 'GENERAL', 'RECORDED', 1500)`, [T]);
  for (const [id, label] of [['ch-paywa-cs', 'خدمة العملاء'], ['ch-paywa-dokki', 'الدقي']]) {
    await pool.query(
      `INSERT INTO messaging_channels (id, tenant_id, kind, provider, label, display_number, status, is_active) VALUES (?, ?, 'whatsapp', 'wapilot', ?, '0100000000', 'connected', 1)`,
      [id, T, label]);
  }
  await client('sub-pw-online', { branch: 'ONLINE_EGYPT', phone: '01055550001', email: 'pw-online@example.test' });
  await client('sub-pw-dokki', { branch: 'DAQQI', phone: '01055550002' });
  await client('sub-pw-stop', { branch: 'ONLINE_EGYPT', phone: '01055550003' });
  await client('sub-pw-off', { branch: 'ONLINE_EGYPT', phone: '01055550004' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('nothing is queued until the owner turns it on', { skip }, async () => {
  await pendingPayment('pay-pw-off', 'sub-pw-off', 'ONLINE_EGYPT');
  assert.equal((await confirm('pay-pw-off')).status, 200);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal((await outboxOf('pay-pw-off')).length, 0);
});

test('the admin chooses the two numbers and the message, and only a company number is accepted', { skip }, async () => {
  const wrong = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: { customerServiceChannelId: 'not-ours', paymentConfirmed: { enabled: true } } });
  assert.equal(wrong.status, 400);
  const saved = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: {
    customerServiceChannelId: 'ch-paywa-cs', dokkiChannelId: 'ch-paywa-dokki', paymentConfirmed: { enabled: true },
  } });
  assert.equal(saved.status, 200, saved.text);
  const read = await app.call('GET', '/api/admin/messaging/senders', { session: admin });
  assert.equal(read.body.senders.dokkiChannelId, 'ch-paywa-dokki');
  assert.deepEqual(read.body.channels.map(row => row.id).sort(), ['ch-paywa-cs', 'ch-paywa-dokki']);
  assert.equal(read.body.senders.messages[0].id, 'payment-confirmed');
  assert.match(read.body.senders.messages[0].templates[0].text, /اتأكدت/, 'the default Arabic template');
});

let activationToken;
const mails = [];
test('a new online client\'s confirmed payment queues one message from customer service, with a personal link', { skip }, async () => {
  await pendingPayment('pay-pw-online', 'sub-pw-online', 'ONLINE_EGYPT');
  assert.equal((await confirm('pay-pw-online')).status, 200);
  const rows = await waitFor(async () => { const found = await outboxOf('pay-pw-online'); return found.length ? found : null; });
  assert.ok(rows, 'queued');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channel_id, 'ch-paywa-cs');
  assert.equal(rows[0].status, 'pending', 'queued, never sent inline');
  const payload = payloadOf(rows[0]);
  assert.equal(payload.category, 'payment');
  assert.match(payload.message, /كورس العلاج المعرفي/);
  activationToken = (payload.message.match(/\/activate\?t=([A-Za-z0-9_-]+)/) || [])[1];
  assert.ok(activationToken, payload.message);
  // 7 Dec 2026: an activation link and no code — the page mails one to the email the client writes.
  assert.doesNotMatch(payload.message, /كود التفعيل/);
  const [[link]] = await pool.query('SELECT token_hash, code_hash, expires_at > NOW() AS live FROM site_activation_links WHERE tenant_id=? AND payment_id=?', [T, 'pay-pw-online']);
  assert.notEqual(link.token_hash, activationToken, 'only the hash is kept');
  assert.equal(link.code_hash, null);
  assert.equal(Number(link.live), 1);
  // A second confirmation of the same payment (any path) queues nothing more.
  assert.deepEqual(await senders.queuePaymentConfirmedWhatsApp(T, 'pay-pw-online', pool), { queued: false, reason: 'already' });
  assert.equal((await outboxOf('pay-pw-online')).length, 1);
});

test('the link names the client and their course; the email, its code and a password make the account, tie it to the record and sign them in — once', { skip }, async () => {
  const base = `/api/auth/activation/${activationToken}`;
  const call = (path, body) => app.call('POST', `${base}${path}`, { tenantId: T, body });
  const info = await app.call('GET', base, { tenantId: T });
  assert.equal(info.status, 200, info.text);
  assert.equal(info.body.name, 'منى sub-pw-online');
  assert.deepEqual(info.body.courses, ['كورس العلاج المعرفي']);
  assert.equal(info.body.emailSent, false);
  assert.equal((await call('', { password: 'Activate-2026!', email: 'pw-online@example.test' })).body.code, 'EMAIL_FIRST', 'no account before the email is proven');
  assert.equal((await call('/email', { email: 'not-an-email' })).body.code, 'BAD_EMAIL');
  const asked = await call('/email', { email: 'PW-online@example.test' });
  assert.equal(asked.status, 200, asked.text);
  assert.match(asked.body.sentTo, /^p•+@example\.test$/);
  const code = mails.filter(mail => mail.to === 'pw-online@example.test').pop()?.code;
  assert.ok(/^\d{6}$/.test(code || ''), 'the code went to the email');
  assert.equal((await app.call('GET', base, { tenantId: T })).body.emailSent, true, 'a page opened again picks up at the code');
  assert.equal((await call('', { password: 'Activate-2026!' })).body.code, 'EMAIL_FIRST', 'not before the code is written');
  const wrong = await call('/verify', { code: String((Number(code) + 1) % 1000000).padStart(6, '0') });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.attemptsLeft, 4, 'a wrong code counts');
  assert.equal((await call('/verify', { code })).status, 200);
  assert.equal((await app.call('GET', base, { tenantId: T })).body.emailVerified, true);
  assert.equal((await call('', { password: 'short' })).status, 400);
  const res = await fetch(`${app.base}${base}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': T },
    body: JSON.stringify({ password: 'Activate-2026!', email: 'someone-else@example.test' }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.landing, '/my-account', 'straight to their own dashboard');
  const cookie = (res.headers.getSetCookie?.() || []).map(value => value.split(';')[0]).filter(value => !/=$/.test(value)).join('; ');
  assert.match(cookie, /authToken=/);
  const [[sub]] = await pool.query("SELECT s.firebase_uid, u.phone, u.email, u.email_unverified FROM subscribers s JOIN users u ON u.id=s.firebase_uid WHERE s.id='sub-pw-online' AND s.tenant_id=?", [T]);
  assert.ok(sub, 'the account is tied to the client record');
  assert.equal(sub.email, 'pw-online@example.test', 'the proven email, not one typed at the end');
  assert.equal(Number(sub.email_unverified), 0);
  const me = await app.call('GET', '/api/auth/me', { session: { cookie, tenantId: T } });
  assert.equal(me.status, 200, me.text);
  const again = await app.call('GET', base, { tenantId: T });
  assert.equal(again.status, 410, 'spent');
  assert.equal((await app.call('GET', '/api/auth/activation/not-a-real-token-at-all-000', { tenantId: T })).status, 410);
});

test('a Dokki client is written to from the Dokki number, with no link', { skip }, async () => {
  await pendingPayment('pay-pw-dokki', 'sub-pw-dokki', 'DAQQI');
  assert.equal((await confirm('pay-pw-dokki')).status, 200);
  const rows = await waitFor(async () => { const found = await outboxOf('pay-pw-dokki'); return found.length ? found : null; });
  assert.equal(rows[0].channel_id, 'ch-paywa-dokki');
  assert.doesNotMatch(payloadOf(rows[0]).message, /activate/);
  // the amount reads in Arabic, as the rest of the message («1,500 ج.م», not «1,500 EGP»)
  assert.match(payloadOf(rows[0]).message, /1,500 ج\.م/);
});

test('a number that wrote «ستوب» is not written to', { skip }, async () => {
  const { destinationHash } = require('../../lib/marketingConsent');
  await pool.query(
    `INSERT INTO marketing_suppressions (tenant_id, channel, destination_hash, subject_type, subject_id) VALUES (?, 'whatsapp', ?, 'subscriber', 'sub-pw-stop')`,
    [T, destinationHash('whatsapp', '01055550003')]);
  await pendingPayment('pay-pw-stop', 'sub-pw-stop', 'ONLINE_EGYPT');
  assert.deepEqual(
    await (async () => { await pool.query("UPDATE payments SET status='paid' WHERE id='pay-pw-stop' AND tenant_id=?", [T]); return senders.queuePaymentConfirmedWhatsApp(T, 'pay-pw-stop', pool); })(),
    { queued: false, reason: 'opted_out' });
});

test('delivered by the outbox through a fake provider, and the screen\'s log says what was sent and what failed', { skip }, async () => {
  const outbox = require('../../lib/outbox');
  const seen = [];
  await outbox.drain({
    whatsapp: async message => {
      if (message.tenantId !== T) return { ok: true };
      seen.push(message);
      return message.channelId === 'ch-paywa-dokki' ? { ok: false, reason: 'fake provider refused' } : { ok: true, provider: 'fake' };
    },
  }, 100);
  assert.ok(seen.some(message => message.channelId === 'ch-paywa-cs' && message.category === 'payment'));
  const log = await app.call('GET', '/api/admin/messaging/senders', { session: admin });
  assert.equal(log.body.log.totals.sent, 1, JSON.stringify(log.body.log.totals));
  assert.equal(log.body.log.totals.failed, 1);
  assert.equal(log.body.log.rows.find(row => row.payment_id === 'pay-pw-dokki').last_error, 'fake provider refused');
});
