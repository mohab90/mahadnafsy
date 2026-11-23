'use strict';
/**
 * 23 Nov 2026, the owner: «في صفحة اللايفات عايز اختيارات أكتر: أبعت للعملاء إشعار بس من غير رسايل». Announcing (and re-announcing, and cancelling)
 * a live takes what goes out: the site's notice only, the notice and WhatsApp (today's, the default), or WhatsApp only; whether the «two hours
 * before» reminder is queued; whether the lecturer is told. «Site only» writes no message to any client, the notices are never doubled when
 * WhatsApp is added later, and the live keeps which channels were used. Nothing leaves the machine: messages are only queued. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-livechannels-it';
const COURSE = 'co-lvch';
let pool; let app; let support; let sales;

const inDays = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 16).replace('T', ' ');
const notices = async streamId => (await pool.query("SELECT subscriber_id FROM notifications WHERE tenant_id=? AND type='client_live' AND data_json LIKE ?", [T, `%${streamId}%`]))[0];
const clientMessages = async (streamId, refType = 'live_stream') =>
  (await pool.query("SELECT recipient, dedupe_key FROM message_outbox WHERE tenant_id=? AND ref_type=? AND ref_id=? AND status='pending'", [T, refType, streamId]))[0];
const lecturerNotices = async streamId => (await pool.query("SELECT id FROM notifications WHERE tenant_id=? AND type='live' AND recipient_staff_id='st-lvch-doc' AND data_json LIKE ?", [T, `%${streamId}%`]))[0];
const announce = (id, notice) => app.call('POST', `/api/admin/live-streams/${id}/announce`, { session: support, body: notice === undefined ? {} : { notice } });
const create = (over = {}, notice) => app.call('POST', '/api/admin/live-streams', { session: support, body: {
  title: 'لايف القنوات', instructorId: 'st-lvch-doc', instructorName: 'د. هبة', scheduledAt: inDays(3), durationMinutes: 60, streamUrl: 'https://zoom.us/j/456',
  visibility: 'COURSE_SUBSCRIBERS', targetCourseIds: [COURSE], status: 'UPCOMING', ...(notice === undefined ? {} : { notice }), ...over,
} });
const stored = async id => (await pool.query('SELECT announced_at, announced_channels FROM live_streams WHERE id=? AND tenant_id=?', [id, T]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-lvch-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-lvch-sales', role: 'SALES', name: 'سيلز' });
  await signInStaff(pool, app, { tenantId: T, id: 'st-lvch-doc', role: 'INSTRUCTOR', name: 'هبة' });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس القنوات', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [COURSE, T]);
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES
    ('sub-lvch-1', ?, 'منى', '01077770001', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP()), ('sub-lvch-2', ?, 'سارة', '01077770002', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP()),
    ('sub-lvch-3', ?, 'هدى', NULL, 'ONLINE_EGYPT', 1, UTC_TIMESTAMP()), ('sub-lvch-out', ?, 'بعيد', '01077770004', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP())`, [T, T, T, T]);
  for (const sub of ['sub-lvch-1', 'sub-lvch-2', 'sub-lvch-3']) {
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

let siteOnly;
test('site only: the notices go out, no message is written for any client, the lecturer follows his own option', { skip }, async () => {
  const res = await create({}, { channels: 'site', lecturer: false });
  assert.equal(res.status, 200, res.text);
  siteOnly = res.body.id;
  assert.equal(res.body.announced.channels, 'site');
  assert.deepEqual((await notices(siteOnly)).map(row => row.subscriber_id).sort(), ['sub-lvch-1', 'sub-lvch-2', 'sub-lvch-3']);
  assert.deepEqual(await clientMessages(siteOnly), [], 'no WhatsApp and no reminder for a client');
  assert.deepEqual(await lecturerNotices(siteOnly), [], 'the lecturer was switched off');
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM message_outbox WHERE tenant_id=? AND ref_id=?", [T, siteOnly]))[0][0].n, 0, 'not even the lecturer\'s WhatsApp');
  const row = await stored(siteOnly);
  assert.ok(row.announced_at);
  assert.equal(row.announced_channels, 'site');
  const list = await app.call('GET', '/api/admin/live-streams', { session: support });
  assert.equal(list.body.find(item => item.id === siteOnly).announcedChannels, 'site');
});

test('adding WhatsApp afterwards queues the messages and never doubles the site notices', { skip }, async () => {
  const res = await announce(siteOnly, { channels: 'both' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.siteNotices, 0, 'the notices were already written');
  assert.equal((await notices(siteOnly)).length, 3);
  const messages = await clientMessages(siteOnly);
  assert.equal(messages.filter(row => !/:reminder$/.test(row.dedupe_key) && !/:lecturer$/.test(row.dedupe_key)).length, 2, 'the client with no number gets none');
  assert.equal(messages.filter(row => /:reminder$/.test(row.dedupe_key)).length, 2, 'the reminder follows the default');
  assert.equal((await stored(siteOnly)).announced_channels, 'both');
  // saying it again changes nothing
  await announce(siteOnly, { channels: 'both' });
  assert.equal((await notices(siteOnly)).length, 3);
  assert.equal((await clientMessages(siteOnly)).length, messages.length);
});

test('both (the default, nothing sent): as before, the lecturer told on the site and on WhatsApp', { skip }, async () => {
  const res = await create({ title: 'لايف الاتنين' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.announced.channels, 'both');
  assert.equal((await notices(res.body.id)).length, 3);
  const messages = await clientMessages(res.body.id);
  assert.equal(messages.length, 2 + 2 + 1, 'two clients, their reminders, the lecturer');
  assert.equal((await lecturerNotices(res.body.id)).length, 1);
});

test('WhatsApp only: messages and no site notice; the reminder can be left out', { skip }, async () => {
  const res = await create({ title: 'لايف واتساب' }, { channels: 'whatsapp', reminder: false });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(await notices(res.body.id), []);
  const messages = await clientMessages(res.body.id);
  assert.equal(messages.filter(row => /:reminder$/.test(row.dedupe_key)).length, 0);
  assert.equal(messages.length, 2 + 1, 'two clients and the lecturer');
  assert.equal((await stored(res.body.id)).announced_channels, 'whatsapp');
});

test('site only without the reminder asked for still queues nothing; a moved time with site only writes new notices and no message', { skip }, async () => {
  const res = await create({ title: 'لايف هيتحرك' }, { channels: 'site' });
  const id = res.body.id;
  assert.equal((await clientMessages(id)).length, 1, 'only the lecturer (on by default)');
  const moved = await create({ id, title: 'لايف هيتحرك', scheduledAt: inDays(5) }, { channels: 'site' });
  assert.equal(moved.status, 200, moved.text);
  assert.equal((await notices(id)).length, 6, 'a new moment: a new notice for each of three clients');
  assert.ok((await clientMessages(id)).every(row => /:lecturer$/.test(row.dedupe_key)));
});

test('cancel with site only: the notices go out, no message is queued, and what was queued is dropped', { skip }, async () => {
  const res = await announce(siteOnly, { channels: 'both' });
  assert.equal(res.status, 200);
  const lecturerBefore = (await lecturerNotices(siteOnly)).length;
  const done = await app.call('POST', `/api/admin/live-streams/${siteOnly}/cancel`, { session: support, body: { reason: 'تعارض', notice: { channels: 'site', lecturer: false } } });
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.siteNotices, 3);
  assert.deepEqual(await clientMessages(siteOnly, 'live_stream_cancel'), []);
  assert.deepEqual(await clientMessages(siteOnly), [], 'the reminders still queued are dropped whatever was chosen');
  assert.equal((await lecturerNotices(siteOnly)).length, lecturerBefore, 'the lecturer was switched off');
});

test('cancel with both tells the clients on WhatsApp too', { skip }, async () => {
  const res = await create({ title: 'لايف هيتلغي' });
  const done = await app.call('POST', `/api/admin/live-streams/${res.body.id}/cancel`, { session: support, body: { reason: 'اعتذار' } });
  assert.equal(done.status, 200, done.text);
  assert.equal((await clientMessages(res.body.id, 'live_stream_cancel')).length, 2);
  assert.equal(done.body.siteNotices, 3);
});

test('a wrong choice is refused and nothing is saved or sent', { skip }, async () => {
  const bad = await create({ title: 'لايف غلط' }, { channels: 'sms' });
  assert.equal(bad.status, 400);
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM live_streams WHERE tenant_id=? AND title='لايف غلط'", [T]))[0][0].n, 0);
  assert.equal((await announce(siteOnly, { channels: 'both', reminder: 'yes' })).status, 400);
  const fresh = await create({ title: 'لايف جديد للرفض' }, { channels: 'site' });
  assert.equal((await app.call('POST', `/api/admin/live-streams/${fresh.body.id}/cancel`, { session: support, body: { notice: { channels: 'x' } } })).status, 400);
  assert.equal((await pool.query('SELECT status FROM live_streams WHERE id=?', [fresh.body.id]))[0][0].status, 'UPCOMING');
});

test('the reach before sending: the site and WhatsApp counts, for a saved live and for the form', { skip }, async () => {
  const fresh = await create({ title: 'لايف العدد' }, { channels: 'site', lecturer: false });
  const saved = await app.call('GET', `/api/admin/live-streams/${fresh.body.id}/audience`, { session: support });
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.body.reach.site, saved.body.reach.whatsapp, saved.body.reach.noPhone], [3, 2, 1]);
  assert.equal(saved.body.announcedChannels, 'site');
  const form = await app.call('GET', `/api/admin/live-streams/reach?courseId=${COURSE}`, { session: support });
  assert.equal(form.status, 200, form.text);
  assert.deepEqual([form.body.site, form.body.whatsapp, form.body.noPhone], [3, 2, 1]);
  const everyone = await app.call('GET', `/api/admin/live-streams/reach?courseId=${COURSE}&everyone=1`, { session: support });
  assert.ok(everyone.body.site >= 4, 'every client of the tenant, the one outside the course included');
  assert.equal(everyone.body.whatsapp, 2);
});

test('permissions are those of the live: manage_lives; others are refused', { skip }, async () => {
  assert.equal((await app.call('POST', `/api/admin/live-streams/${siteOnly}/announce`, { session: sales, body: { notice: { channels: 'site' } } })).status, 403);
  assert.equal((await app.call('POST', `/api/admin/live-streams/${siteOnly}/cancel`, { session: sales, body: { notice: { channels: 'site' } } })).status, 403);
  assert.equal((await app.call('GET', '/api/admin/live-streams/reach', { session: sales })).status, 403);
});
