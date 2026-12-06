'use strict';
/**
 * 19 Nov 2026, «خدمة العملاء ← اللايفات»: customer service makes a live for a course; the course's clients are told on the site
 * and on WhatsApp from their branch's number (customer service's, Dokki's for a Dokki client); «كل العملاء» puts the notice on
 * every client's site while the WhatsApp still goes to the course's clients only; a cancelled live is kept, its reminders are
 * dropped, whoever was told hears it is off, and it is gone from the clients' list. Nothing leaves the machine: the messages are
 * only queued. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, signInCustomer, ensureTenant } = require('./support/http');

const T = 'tenant-cslives-it';
const COURSE = 'co-cslives';
let pool; let app; let support; let sales; let online;

const inTwoDays = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16).replace('T', ' ');
const notices = async streamId => {
  const [rows] = await pool.query("SELECT subscriber_id, data_json FROM notifications WHERE tenant_id=? AND type='client_live' AND data_json LIKE ?", [T, `%${streamId}%`]);
  return rows;
};
const queued = async (streamId, refType = 'live_stream') => {
  const [rows] = await pool.query('SELECT recipient, channel_id, status, send_at_hint FROM (SELECT recipient, channel_id, status, next_attempt_at AS send_at_hint, ref_type, ref_id, tenant_id FROM message_outbox) o WHERE tenant_id=? AND ref_type=? AND ref_id=?', [T, refType, streamId]);
  return rows;
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-cslives-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-cslives-sales', role: 'SALES', name: 'سيلز' });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس الإرشاد', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [COURSE, T]);
  for (const [id, label] of [['ch-cslives-cs', 'خدمة العملاء'], ['ch-cslives-dokki', 'الدقي']]) {
    await pool.query(`INSERT INTO messaging_channels (id, tenant_id, kind, provider, label, status, is_active) VALUES (?, ?, 'whatsapp', 'wapilot', ?, 'connected', 1)`, [id, T, label]);
  }
  await pool.query(`INSERT INTO tenant_settings (id, tenant_id, section, config_json) VALUES ('ts-cslives', ?, 'whatsapp_senders', ?)`,
    [T, JSON.stringify({ customerServiceChannelId: 'ch-cslives-cs', dokkiChannelId: 'ch-cslives-dokki' })]);
  online = await signInCustomer(pool, app, { tenantId: T, id: 'sub-csl-online', name: 'منى', phone: '01066660001' });
  await pool.query("UPDATE subscribers SET branch='ONLINE_EGYPT' WHERE id='sub-csl-online' AND tenant_id=?", [T]);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES ('sub-csl-dokki', ?, 'سارة', '01066660002', 'DAQQI', 1, UTC_TIMESTAMP()), ('sub-csl-other', ?, 'هدى', '01066660003', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP())`, [T, T]);
  for (const sub of ['sub-csl-online', 'sub-csl-dokki']) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, date, status)
       VALUES (?, ?, ?, ?, 1000, 'EGP', 'COURSE', 'كاش', NOW(), 'paid')`, [`pay-${sub}`, T, sub, COURSE]);
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const create = (session, over = {}) => app.call('POST', '/api/admin/live-streams', { session, body: {
  title: 'لايف الإرشاد', instructorName: 'د. أحمد', scheduledAt: inTwoDays(), durationMinutes: 60, streamUrl: 'https://zoom.us/j/123',
  visibility: 'COURSE_SUBSCRIBERS', targetCourseIds: [COURSE], status: 'UPCOMING', ...over,
} });

test('only customer service and course management make lives', { skip }, async () => {
  assert.equal((await create(sales)).status, 403);
  assert.equal((await app.call('GET', '/api/admin/live-streams', { session: support })).status, 200);
});

let courseLive;
test('a live for a course tells its clients on the site and on WhatsApp from their branch\'s number', { skip }, async () => {
  const res = await create(support);
  assert.equal(res.status, 200, res.text);
  courseLive = res.body.id;
  assert.equal(res.body.announced.clients, 2);
  assert.deepEqual((await notices(courseLive)).map(row => row.subscriber_id).sort(), ['sub-csl-dokki', 'sub-csl-online']);
  const messages = await queued(courseLive);
  const byPhone = Object.fromEntries(messages.map(row => [row.recipient, row.channel_id]));
  assert.equal(Object.keys(byPhone).length, 2, JSON.stringify(messages));
  assert.ok(Object.entries(byPhone).some(([phone, channel]) => phone.endsWith('1066660002') && channel === 'ch-cslives-dokki'));
  assert.ok(Object.entries(byPhone).some(([phone, channel]) => phone.endsWith('1066660001') && channel === 'ch-cslives-cs'));
  assert.ok(messages.every(row => row.status === 'pending'), 'queued, never sent here');
  // Announcing again tells nobody twice.
  await app.call('POST', `/api/admin/live-streams/${courseLive}/announce`, { session: support });
  assert.equal((await notices(courseLive)).length, 2);
  const seen = await app.call('GET', '/api/notifications/broadcasts', { session: online });
  assert.ok(seen.body.notifications.some(item => /لايف الإرشاد/.test(item.title) && item.link === 'live'), JSON.stringify(seen.body));
});

// 6 Dec 2026 (U11): a save with no time used to take «now», so every live saved without one read the moment of the save. A new live without one is refused; an edit
// that sends none keeps the live's own.
test('a live with no time is refused, and an edit that sends none keeps its time', { skip }, async () => {
  const missing = await create(support, { scheduledAt: undefined });
  assert.equal(missing.status, 400, missing.text);
  const [[was]] = await pool.query('SELECT scheduled_at FROM live_streams WHERE id=?', [courseLive]);
  const edit = await create(support, { id: courseLive, scheduledAt: undefined, title: 'لايف الإرشاد' });
  assert.equal(edit.status, 200, edit.text);
  const [[now]] = await pool.query('SELECT scheduled_at FROM live_streams WHERE id=?', [courseLive]);
  assert.equal(new Date(now.scheduled_at).getTime(), new Date(was.scheduled_at).getTime(), 'the edit moved the live to the moment of the save');
});

test('«كل العملاء»: the notice reaches every client\'s site, the WhatsApp only the course\'s', { skip }, async () => {
  const res = await create(support, { title: 'لايف مفتوح', visibility: 'ALL_SUBSCRIBERS' });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual((await notices(res.body.id)).map(row => row.subscriber_id).sort(), ['sub-csl-dokki', 'sub-csl-online', 'sub-csl-other']);
  assert.equal(new Set((await queued(res.body.id)).map(row => row.recipient)).size, 2);
});

test('a cancelled live is kept, its reminders dropped, its clients told, and gone from their list', { skip }, async () => {
  const res = await app.call('POST', `/api/admin/live-streams/${courseLive}/cancel`, { session: support, body: { reason: 'الدكتور اعتذر' } });
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query('SELECT status, cancel_reason FROM live_streams WHERE id=? AND tenant_id=?', [courseLive, T]);
  assert.deepEqual([row.status, row.cancel_reason], ['CANCELLED', 'الدكتور اعتذر']);
  assert.ok((await queued(courseLive)).every(item => item.status === 'dead'), 'nothing about it still goes out');
  const told = await queued(courseLive, 'live_stream_cancel');
  assert.equal(told.length, 2);
  assert.ok((await notices(courseLive)).some(item => /cancelled/.test(item.data_json)));
  const list = await app.call('GET', '/api/live-streams', { session: online });
  assert.ok(!list.body.some(item => item.id === courseLive));
  assert.equal((await app.call('POST', `/api/admin/live-streams/${courseLive}/cancel`, { session: support, body: {} })).status, 409);
  assert.equal((await create(support, { id: courseLive })).status, 409, 'a cancelled live is not edited back');
  const admin = await app.call('GET', '/api/admin/live-streams', { session: support });
  assert.equal(admin.body.find(item => item.id === courseLive).cancelReason, 'الدكتور اعتذر');
});
