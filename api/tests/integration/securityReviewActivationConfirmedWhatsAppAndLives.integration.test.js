'use strict';
/**
 * Review of the 19 Nov 2026 customer-service work, property by property, on a real MariaDB over HTTP:
 *  - the activation link (single use under concurrency, expiry, nothing leaked for a dead link, one client only, opens the device rule);
 *  - the payment-confirmed WhatsApp (once per payment however many paths and however fast, never for a refund, always the outbox,
 *    never able to fail the payment, a failed queueing leaves nothing that blocks the retry);
 *  - «اللايفات» (manage_lives): who may make, edit, announce, cancel; who is told what, and nothing of another client in it.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-a2-sec';
let pool; let app; let admin; let csDesk; let nobody; let wa;

const payloadOf = row => (typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json);
const outboxOf = async (paymentId, refType = 'payment_confirmed') => {
  const [rows] = await pool.query('SELECT * FROM message_outbox WHERE tenant_id=? AND ref_type=? AND ref_id=?', [T, refType, paymentId]);
  return rows;
};
// The code (OTP) sent with each link (6 Dec 2026), by token.
const codes = new Map();
const tokenOf = async paymentId => {
  const [row] = await outboxOf(paymentId);
  const { message } = payloadOf(row);
  const token = (message.match(/\/activate\?t=([A-Za-z0-9_-]+)/) || [])[1];
  if (token) codes.set(token, (message.match(/كود التفعيل: (\d{6})/) || [])[1]);
  return token;
};
async function client(id, { branch = 'ONLINE_EGYPT', phone, email = null }) {
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP())`,
    [id, T, `عميلة ${id}`, phone, email, branch]);
}
async function payment(id, subscriberId, { branch = 'ONLINE_EGYPT', status = 'paid', amount = 1500, type = 'COURSE' } = {}) {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title)
     VALUES (?, ?, ?, ?, 'co-a2', ?, 'EGP', ?, 'فودافون كاش', NOW(), ?, 'كورس الأمان')`, [id, T, subscriberId, branch, amount, type, status]);
}
let mailSeq = 0;
const activate = (token, password = 'Activate-2026!', extra = {}) => fetch(`${app.base}/api/auth/activation/${token}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': T },
  body: JSON.stringify({ password, code: codes.get(token), email: `a2-${++mailSeq}@example.test`, ...extra }),
});
const read = token => app.call('GET', `/api/auth/activation/${token}`, { tenantId: T });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  wa = require('../../lib/paymentConfirmedWhatsApp');
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-a2-admin', role: 'ADMIN', name: 'المدير' });
  csDesk = await signInStaff(pool, app, { tenantId: T, id: 'st-a2-cs', role: 'SUPPORT', name: 'خدمة', permissions: ['manage_lives'] });
  nobody = await signInStaff(pool, app, { tenantId: T, id: 'st-a2-none', role: 'SUPPORT', name: 'بلا صلاحية', permissions: ['view_dashboard'] });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-a2', ?, 'كورس الأمان', '', '', '', '', 'GENERAL', 'RECORDED', 1500), ('co-a2-other', ?, 'كورس تاني', '', '', '', '', 'GENERAL', 'RECORDED', 900)`, [T, T]);
  await pool.query(
    `INSERT INTO messaging_channels (id, tenant_id, kind, provider, label, display_number, status, is_active) VALUES ('ch-a2-cs', ?, 'whatsapp', 'wapilot', 'خدمة العملاء', '0100000000', 'connected', 1)`, [T]);
  const saved = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: { customerServiceChannelId: 'ch-a2-cs', paymentConfirmed: { enabled: true } } });
  assert.equal(saved.status, 200, saved.text);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

// ── The activation link ─────────────────────────────────────────────────────────────────────────────────────────────────

test('two people opening the same link at the same moment: one account is made, the other is told the link is gone', { skip }, async () => {
  await client('sub-a2-race', { phone: '01066660001', email: 'a2-race@example.test' });
  await payment('pay-a2-race', 'sub-a2-race');
  assert.equal((await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-race', pool)).kind, 'onlineNew');
  const token = await tokenOf('pay-a2-race');
  assert.ok(token && token.length >= 32, 'a token of at least 192 random bits');
  const answers = await Promise.all([1, 2, 3, 4].map(n => activate(token, `Race-password-${n}!`, { email: 'a2-race@example.test' })));
  const statuses = answers.map(res => res.status).sort();
  assert.deepEqual(statuses, [200, 410, 410, 410], statuses.join(','));
  const [users] = await pool.query("SELECT id FROM users WHERE tenant_id=? AND email='a2-race@example.test'", [T]);
  assert.equal(users.length, 1);
  const [[link]] = await pool.query('SELECT used_at, user_id FROM site_activation_links WHERE tenant_id=? AND payment_id=?', [T, 'pay-a2-race']);
  assert.ok(link.used_at);
  assert.equal(link.user_id, users[0].id);
});

test('a client opened by the link is registered on the device rule like any sign-in', { skip }, async () => {
  const [[users]] = await pool.query("SELECT id FROM users WHERE tenant_id=? AND email='a2-race@example.test'", [T]);
  const [devices] = await pool.query('SELECT 1 FROM customer_devices WHERE tenant_id=? AND user_id=?', [T, users.id]);
  assert.equal(devices.length, 1, 'the device the link was opened on is the first');
  const [[active]] = await pool.query('SELECT active_session_id FROM users WHERE id=?', [users.id]);
  assert.ok(active.active_session_id, 'one session, as a normal sign-in');
});

test('an expired link is refused on the server, for the page and for the password', { skip }, async () => {
  await client('sub-a2-old', { phone: '01066660002', email: 'a2-old@example.test' });
  await payment('pay-a2-old', 'sub-a2-old');
  await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-old', pool);
  const token = await tokenOf('pay-a2-old');
  const [[days]] = await pool.query('SELECT TIMESTAMPDIFF(HOUR, NOW(), expires_at) AS hours FROM site_activation_links WHERE tenant_id=? AND payment_id=?', [T, 'pay-a2-old']);
  assert.ok(days.hours >= 166 && days.hours <= 168, `seven days, got ${days.hours}h`);
  await pool.query("UPDATE site_activation_links SET expires_at = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE tenant_id=? AND payment_id='pay-a2-old'", [T]);
  assert.equal((await read(token)).status, 410);
  assert.equal((await activate(token)).status, 410);
  const [users] = await pool.query("SELECT id FROM users WHERE tenant_id=? AND email='a2-old@example.test'", [T]);
  assert.equal(users.length, 0);
});

test('an unknown, an expired and a spent link answer alike and show nothing of any client', { skip }, async () => {
  const [spent] = await Promise.all([tokenOf('pay-a2-race'), tokenOf('pay-a2-old')]);
  const unknown = await read('x'.repeat(32));
  const malformed = await read("1'%20OR%201=1--aaaaaaaaaaaaaaaaaa");
  const expired = await read(await tokenOf('pay-a2-old'));
  const used = await read(spent);
  for (const res of [unknown, malformed, expired, used]) {
    assert.equal(res.status, 410);
    assert.deepEqual(res.body, unknown.body);
    assert.doesNotMatch(res.text, /عميلة|01066|example\.test|كورس/);
  }
});

test('a live link shows the holder only their own client, and a password never reaches any other account', { skip }, async () => {
  await client('sub-a2-me', { phone: '01066660003', email: 'a2-me@example.test' });
  await client('sub-a2-other', { phone: '01066660004', email: 'a2-other@example.test' });
  await payment('pay-a2-me', 'sub-a2-me');
  await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-me', pool);
  const token = await tokenOf('pay-a2-me');
  const info = await read(token);
  assert.equal(info.status, 200);
  assert.equal(info.body.name, 'عميلة sub-a2-me');
  assert.doesNotMatch(info.text, /a2-other|01066660004/);
  assert.match(info.body.phone, /^•+\d{4}$/, 'the number is masked');
  // The body names nobody: a user id or subscriber id in it is ignored, the row of the token decides.
  const hacked = await fetch(`${app.base}/api/auth/activation/${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': T },
    body: JSON.stringify({ password: 'Activate-2026!', code: codes.get(token), email: 'a2-me@example.test', subscriberId: 'sub-a2-other', userId: 'u-st-a2-admin', phone: '01066660004' }),
  });
  assert.equal(hacked.status, 200);
  const [[mine]] = await pool.query("SELECT firebase_uid FROM subscribers WHERE id='sub-a2-me' AND tenant_id=?", [T]);
  const [[theirs]] = await pool.query("SELECT firebase_uid FROM subscribers WHERE id='sub-a2-other' AND tenant_id=?", [T]);
  assert.ok(mine.firebase_uid);
  assert.equal(theirs.firebase_uid, null);
  const [[user]] = await pool.query('SELECT email, phone FROM users WHERE id=? AND tenant_id=?', [mine.firebase_uid, T]);
  assert.equal(user.email, 'a2-me@example.test');
  const [[adminUser]] = await pool.query("SELECT email FROM users WHERE id='u-st-a2-admin'");
  assert.equal(adminUser.email, 'st-a2-admin@example.test', 'the staff account was not touched');
});

test('a client who already has a site account is sent to sign in, and the link is not spent', { skip }, async () => {
  await client('sub-a2-has', { phone: '01066660005', email: 'a2-has@example.test' });
  await payment('pay-a2-has', 'sub-a2-has');
  await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-has', pool);
  const token = await tokenOf('pay-a2-has');
  await pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active) VALUES ('u-a2-has', ?, NULL, ?, 'x', 'قديم', 'user', 1)", [T, require('../../lib/whatsappOtp').normalizeWhatsAppNumber('01066660005')]);
  const res = await activate(token);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'ACCOUNT_EXISTS');
  const [[link]] = await pool.query('SELECT used_at FROM site_activation_links WHERE tenant_id=? AND payment_id=?', [T, 'pay-a2-has']);
  assert.equal(link.used_at, null);
});

// ── The payment-confirmed WhatsApp ──────────────────────────────────────────────────────────────────────────────────────

test('a payment is messaged once however many paths confirm it, at once or later', { skip }, async () => {
  await client('sub-a2-once', { phone: '01066660011', email: 'a2-once@example.test' });
  await payment('pay-a2-once', 'sub-a2-once');
  const { queuePaymentReceipt } = require('../../lib/paymentReceipt');
  await Promise.all([
    wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-once', pool),
    wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-once', pool),
    queuePaymentReceipt(T, 'pay-a2-once'),
    wa.confirmPaymentByWhatsApp(T, 'pay-a2-once', () => { throw new Error('the plain message must not be used while this is on'); }),
  ]);
  await wa.confirmPaymentByWhatsApp(T, 'pay-a2-once', () => { throw new Error('plain'); });
  const rows = await outboxOf('pay-a2-once');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'pending', 'queued in the outbox, never sent inline');
  const [links] = await pool.query('SELECT id FROM site_activation_links WHERE tenant_id=? AND payment_id=?', [T, 'pay-a2-once']);
  assert.equal(links.length, 1, 'one link, the one in the message');
  assert.ok(payloadOf(rows[0]).message.includes(`t=${await tokenOf('pay-a2-once')}`));
});

test('confirming the same payment twice through the route queues one message', { skip }, async () => {
  await client('sub-a2-route', { phone: '01066660012' });
  await payment('pay-a2-route', 'sub-a2-route', { status: 'pending' });
  const confirm = () => app.call('PATCH', '/api/admin/payments/pay-a2-route/status', { session: admin, body: { status: 'paid' } });
  assert.equal((await confirm()).status, 200);
  const until = Date.now() + 4000;
  while (!(await outboxOf('pay-a2-route')).length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
  await confirm();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal((await outboxOf('pay-a2-route')).length, 1);
  const [any] = await pool.query("SELECT id FROM message_outbox WHERE tenant_id=? AND dedupe_key=?", [T, wa.dedupeKeyOf('pay-a2-route')]);
  assert.equal(any.length, 1);
});

test('a number that wrote «ستوب» is not written to, a refund or a pending payment is not confirmed', { skip }, async () => {
  const { destinationHash } = require('../../lib/marketingConsent');
  await client('sub-a2-stop', { phone: '01066660013' });
  await pool.query(
    `INSERT INTO marketing_suppressions (tenant_id, channel, destination_hash, subject_type, subject_id) VALUES (?, 'whatsapp', ?, 'subscriber', 'sub-a2-stop')`,
    [T, destinationHash('whatsapp', '01066660013')]);
  await payment('pay-a2-stop', 'sub-a2-stop');
  assert.deepEqual(await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-stop', pool), { queued: false, reason: 'opted_out' });
  assert.deepEqual(await wa.confirmPaymentByWhatsApp(T, 'pay-a2-stop', () => { throw new Error('plain'); }), { queued: false, reason: 'opted_out' });
  await client('sub-a2-refund', { phone: '01066660014' });
  await payment('pay-a2-refunded', 'sub-a2-refund', { status: 'refunded' });
  await payment('pay-a2-negative', 'sub-a2-refund', { amount: -500 });
  await payment('pay-a2-pending', 'sub-a2-refund', { status: 'pending' });
  for (const id of ['pay-a2-refunded', 'pay-a2-negative', 'pay-a2-pending']) {
    assert.deepEqual(await wa.queuePaymentConfirmedWhatsApp(T, id, pool), { queued: false, reason: 'not_paid' }, id);
  }
  assert.equal((await outboxOf('pay-a2-stop')).length, 0);
});

test('a failure while queueing neither fails the payment nor leaves a link that blocks the retry', { skip }, async () => {
  const outbox = require('../../lib/outbox');
  await client('sub-a2-fail', { phone: '01066660015', email: 'a2-fail@example.test' });
  await payment('pay-a2-fail', 'sub-a2-fail', { status: 'pending' });
  const original = outbox.enqueue;
  outbox.enqueue = async () => { throw new Error('outbox is down'); };
  try {
    const res = await app.call('PATCH', '/api/admin/payments/pay-a2-fail/status', { session: admin, body: { status: 'paid' } });
    assert.equal(res.status, 200, res.text);
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.deepEqual(await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-fail', pool), { queued: false, reason: 'error' });
  } finally { outbox.enqueue = original; }
  const [[paid]] = await pool.query("SELECT status FROM payments WHERE id='pay-a2-fail' AND tenant_id=?", [T]);
  assert.equal(paid.status, 'paid');
  assert.equal((await outboxOf('pay-a2-fail')).length, 0);
  const retry = await wa.queuePaymentConfirmedWhatsApp(T, 'pay-a2-fail', pool);
  assert.deepEqual(retry, { queued: true, kind: 'onlineNew' }, 'the retry is not blocked by the link of the failed attempt');
  assert.equal((await outboxOf('pay-a2-fail')).length, 1);
});

test('a client with no e-mail is told of a payment recorded paid, like one with an e-mail', { skip }, async () => {
  await client('sub-a2-noemail', { branch: 'DAQQI', phone: '01066660016' });
  const res = await app.call('POST', '/api/admin/subscriber-payments', {
    session: admin,
    body: { subscriber_id: 'sub-a2-noemail', payment: { amount: 700, currency: 'EGP', paymentType: 'COURSE', courseId: 'co-a2', status: 'paid', paymentMethod: 'كاش', note: 'a2' } },
  });
  assert.equal(res.status, 200, res.text);
  const id = res.body.id || res.body.payment?.id;
  assert.ok(id, res.text);
  assert.equal(res.body.status, 'paid', res.text);
  const until = Date.now() + 4000;
  while (!(await outboxOf(id)).length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await outboxOf(id)).length, 1);
});

// ── «اللايفات» ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const liveBody = (over = {}) => ({
  title: 'لايف المراجعة', scheduledAt: new Date(Date.now() + 5 * 86400000).toISOString(), durationMinutes: 60,
  streamUrl: 'https://meet.example.test/room', platform: 'ZOOM', visibility: 'COURSE_SUBSCRIBERS', targetCourseIds: ['co-a2'], ...over,
});

test('customer service (manage_lives only) makes, edits, announces and cancels lives; nobody else may, and nobody but the course desk deletes', { skip }, async () => {
  assert.equal((await app.call('GET', '/api/admin/live-streams', { session: nobody })).status, 403);
  assert.equal((await app.call('POST', '/api/admin/live-streams', { session: nobody, body: liveBody() })).status, 403);
  assert.equal((await app.call('GET', '/api/admin/live-streams', { session: csDesk })).status, 200);
  const made = await app.call('POST', '/api/admin/live-streams', { session: csDesk, body: liveBody({ id: 'live-a2-1' }) });
  assert.equal(made.status, 200, made.text);
  assert.equal((await app.call('POST', '/api/admin/live-streams', { session: csDesk, body: liveBody({ id: 'live-a2-1', title: 'لايف معدّل' }) })).status, 200);
  assert.equal((await app.call('POST', '/api/admin/live-streams/live-a2-1/announce', { session: nobody })).status, 403);
  assert.equal((await app.call('POST', '/api/admin/live-streams/live-a2-1/announce', { session: csDesk })).status, 200);
  assert.equal((await app.call('GET', '/api/admin/live-streams/live-a2-1/audience', { session: nobody })).status, 403);
  assert.equal((await app.call('GET', '/api/admin/live-streams/live-a2-1/audience', { session: csDesk })).status, 200);
  assert.equal((await app.call('POST', '/api/admin/live-streams/live-a2-1/cancel', { session: nobody, body: {} })).status, 403);
  assert.equal((await app.call('POST', '/api/admin/live-streams/live-a2-1/cancel', { session: csDesk, body: { reason: 'تعارض' } })).status, 200);
  assert.equal((await app.call('DELETE', '/api/admin/live-streams/live-a2-1', { session: csDesk })).status, 403, 'removing a live stays with course management');
  assert.equal((await app.call('DELETE', '/api/admin/live-streams/live-a2-1', { session: admin })).status, 200);
});

test('a live for everyone: the site notice reaches every client with only the live in it; the WhatsApp reaches only the course\'s paid clients, each with their own link', { skip }, async () => {
  await pool.query("DELETE FROM notifications WHERE tenant_id=? AND type='client_live'", [T]);
  await client('sub-a2-in', { phone: '01066660021' });
  await client('sub-a2-out', { phone: '01066660022' });
  await payment('pay-a2-in', 'sub-a2-in', { branch: 'ONLINE_EGYPT' });
  await payment('pay-a2-out', 'sub-a2-out');
  await pool.query("UPDATE payments SET course_id='co-a2-other' WHERE id='pay-a2-out' AND tenant_id=?", [T]);
  const made = await app.call('POST', '/api/admin/live-streams', { session: csDesk, body: liveBody({ id: 'live-a2-all', visibility: 'ALL_SUBSCRIBERS' }) });
  assert.equal(made.status, 200, made.text);
  const [[count]] = await pool.query('SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL', [T]);
  const [notices] = await pool.query("SELECT subscriber_id, title, message, data_json FROM notifications WHERE tenant_id=? AND type='client_live'", [T]);
  assert.equal(notices.length, Number(count.n), 'a site notice to every client');
  for (const row of notices) {
    assert.deepEqual(Object.keys(typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json).sort(), ['marker', 'streamId']);
    assert.doesNotMatch(`${row.title}${row.message}`, /عميلة|0106666|example\.test/);
  }
  const [texts] = await pool.query("SELECT recipient, payload_json FROM message_outbox WHERE tenant_id=? AND ref_type='live_stream' AND ref_id='live-a2-all'", [T]);
  const recipients = new Set(texts.map(row => row.recipient));
  assert.ok([...recipients].some(r => r.endsWith('1066660021')), 'the paid course client is written to');
  assert.ok(![...recipients].some(r => r.endsWith('1066660022')), 'a client of another course is not');
  for (const row of texts) {
    const message = payloadOf(row).message;
    for (const other of texts.filter(x => x.recipient !== row.recipient)) {
      assert.ok(!message.includes(other.recipient), 'no other client\'s number in a message');
    }
    const [[owner]] = await pool.query('SELECT id FROM subscribers WHERE tenant_id=? AND phone=?', [T, row.recipient.replace(/^20?/, '0')]);
    assert.ok(owner && message.includes(`s=${owner.id}&`), 'each message carries its own recipient\'s link');
  }
});

test('a live moved to another hour drops the reminder queued for the old hour', { skip }, async () => {
  const first = new Date(Date.now() + 6 * 86400000);
  const second = new Date(Date.now() + 7 * 86400000);
  await app.call('POST', '/api/admin/live-streams', { session: csDesk, body: liveBody({ id: 'live-a2-moved', scheduledAt: first.toISOString() }) });
  const before = await outboxOf('live-a2-moved', 'live_stream');
  const oldReminders = before.filter(row => /:reminder$/.test(row.dedupe_key));
  assert.ok(oldReminders.length >= 1, 'a reminder is queued for the first hour');
  const moved = await app.call('POST', '/api/admin/live-streams', { session: csDesk, body: liveBody({ id: 'live-a2-moved', scheduledAt: second.toISOString() }) });
  assert.equal(moved.status, 200, moved.text);
  const after = await outboxOf('live-a2-moved', 'live_stream');
  for (const row of oldReminders) {
    const now = after.find(x => x.id === row.id);
    assert.equal(now.status, 'dead', 'the old hour\'s reminder will not be sent');
  }
  assert.ok(after.some(row => /:reminder$/.test(row.dedupe_key) && row.status === 'pending' && !oldReminders.some(old => old.id === row.id)), 'a reminder for the new hour');
});

test('a live with an audience or a state the table does not hold is refused in Arabic, not answered with a 500', { skip }, async () => {
  for (const over of [{ visibility: 'EVERYONE_PLEASE' }, { status: 'MAYBE' }]) {
    const res = await app.call('POST', '/api/admin/live-streams', { session: csDesk, body: liveBody({ id: `live-a2-bad-${Object.keys(over)[0]}`, ...over }) });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.match(String(res.body.error), /[؀-ۿ]/);
  }
});
