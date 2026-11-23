'use strict';
/**
 * 23 Nov 2026, «الإرسال التلقائي»: the automatic WhatsApp messages are a list — each with its trigger, the number it goes from and one or more
 * templates; the old single «تأكيد الدفع» setting is read as the list's first message, unchanged. A message that is off sends nothing; the senders the
 * code uses (payment confirmed, the live's announcement, reminder and cancellation, the instalment reminder) read the list. A campaign goes from a
 * company number only: the one it names, else customer service's (Dokki's for Dokki's branch). Nothing leaves the machine: messages are only queued.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-automsg-it';
const COURSE = 'co-automsg';
let pool; let app; let admin; let senders; let campaigns; let handlers;

const payloadOf = row => (typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json);
const queuedOf = async (refType, refId) => {
  const [rows] = await pool.query('SELECT * FROM message_outbox WHERE tenant_id=? AND ref_type=? AND ref_id=? ORDER BY recipient, created_at', [T, refType, refId]);
  return rows;
};
const save = async body => {
  const res = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: { customerServiceChannelId: 'ch-am-cs', dokkiChannelId: 'ch-am-dokki', ...body } });
  assert.equal(res.status, 200, res.text);
  return res.body.senders;
};
const message = (trigger, over = {}) => ({
  id: `m-${trigger}-${over.audience || 'all'}`, name: trigger, trigger, enabled: true, audience: 'all', sender: 'branch',
  templates: [{ id: 't1', variant: trigger === 'payment_confirmed' ? 'confirmed' : 'main', text: `نص ${trigger}` }], ...over,
});
const builtin = enabled => ({ id: 'payment-confirmed', name: 'تأكيد دفعة', trigger: 'payment_confirmed', enabled, audience: 'all', sender: 'branch', templates: [] });
const inTwoDays = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16).replace('T', ' ');

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  senders = require('../../lib/paymentConfirmedWhatsApp');
  campaigns = require('../../lib/whatsappCampaigns');
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-am-admin', role: 'ADMIN', name: 'المدير' });
  handlers = require('../../lib/scheduledJobHandlers').createScheduledJobHandlers({ pool, logger: require('../../lib/logger') });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس الرسائل', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [COURSE, T]);
  for (const [id, label, status, owner] of [
    ['ch-am-cs', 'خدمة العملاء', 'connected', null], ['ch-am-dokki', 'الدقي', 'connected', null], ['ch-am-other', 'رقم تاني للشركة', 'connected', null],
    ['ch-am-down', 'رقم مفصول', 'disconnected', null], ['ch-am-rep', 'رقم موظف', 'connected', 'st-am-admin'],
  ]) {
    await pool.query(
      `INSERT INTO messaging_channels (id, tenant_id, kind, provider, owner_staff_id, label, display_number, status, is_active) VALUES (?, ?, 'whatsapp', 'wapilot', ?, ?, '0100000000', ?, 1)`,
      [id, T, owner, label, status]);
  }
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES
       ('sub-am-online', ?, 'منى علي', '01077770001', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP()),
       ('sub-am-dokki', ?, 'سارة حسن', '01077770002', 'DAQQI', 1, UTC_TIMESTAMP())`, [T, T]);
  for (const sub of ['sub-am-online', 'sub-am-dokki']) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title)
       VALUES (?, ?, ?, ?, ?, 1000, 'EGP', 'COURSE', 'كاش', NOW(), 'paid', 'كورس الرسائل')`, [`pay-first-${sub}`, T, sub, sub === 'sub-am-dokki' ? 'DAQQI' : 'ONLINE_EGYPT', COURSE]);
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the old single setting is read as the list\'s first message, exactly as it was', { skip }, async () => {
  await pool.query(`INSERT INTO tenant_settings (id, tenant_id, section, config_json) VALUES ('ts-am', ?, 'whatsapp_senders', ?)`,
    [T, JSON.stringify({ customerServiceChannelId: 'ch-am-cs', dokkiChannelId: 'ch-am-dokki', paymentConfirmed: { enabled: true, template: 'قديمة {الاسم}', onlineNewTemplate: 'قديمة جديد {الرابط}' } })]);
  const read = await app.call('GET', '/api/admin/messaging/senders', { session: admin });
  assert.equal(read.status, 200, read.text);
  const { messages } = read.body.senders;
  assert.equal(messages.length, 1);
  assert.deepEqual([messages[0].id, messages[0].trigger, messages[0].enabled, messages[0].sender, messages[0].audience], ['payment-confirmed', 'payment_confirmed', true, 'branch', 'all']);
  assert.deepEqual(messages[0].templates.map(item => [item.variant, item.text]), [['confirmed', 'قديمة {الاسم}'], ['onlineNew', 'قديمة جديد {الرابط}']]);
  assert.ok(read.body.triggers.live_announce && read.body.samples['الاسم'], 'the screen gets the triggers and the sample values');
  assert.ok(read.body.channels.every(row => 'failedWeek' in row && 'lastSent' in row), 'each number carries its state');
});

test('the list is saved with the built-in payment message kept first, whatever is sent', { skip }, async () => {
  const saved = await save({ messages: [message('live_announce')] });
  assert.equal(saved.messages[0].id, 'payment-confirmed');
  assert.equal(saved.messages[0].trigger, 'payment_confirmed');
  assert.equal(saved.messages[1].trigger, 'live_announce');
  assert.equal(saved.version, 2);
  const unknown = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: { customerServiceChannelId: 'ch-am-cs', messages: [message('made_up_trigger')] } });
  assert.equal(unknown.body.senders.messages.length, 1, 'a trigger the code does not fire is dropped');
});

test('a payment is told by the message that covers its branch, from that message\'s number and template; a switched-off one sends nothing', { skip }, async () => {
  await save({ messages: [builtin(true), message('payment_confirmed', { audience: 'dokki', sender: 'customerService', templates: [{ id: 'a', variant: 'confirmed', text: 'للدقي {الاسم} دفعت {المبلغ}' }] })] });
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title) VALUES ('pay-am-dokki', ?, 'sub-am-dokki', 'DAQQI', ?, 1500, 'EGP', 'COURSE', 'كاش', NOW(), 'paid', 'كورس الرسائل')", [T, COURSE]);
  assert.deepEqual(await senders.queuePaymentConfirmedWhatsApp(T, 'pay-am-dokki', pool), { queued: true, kind: 'confirmed' });
  const [row] = await queuedOf('payment_confirmed', 'pay-am-dokki');
  assert.equal(row.channel_id, 'ch-am-cs', 'the message names customer service, not the branch\'s own Dokki number');
  assert.equal(payloadOf(row).message, 'للدقي سارة دفعت 1,500 ج.م');

  // The online client is not Dokki's: the built-in message, from its branch's number (customer service's), with the built-in wording.
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title) VALUES ('pay-am-online', ?, 'sub-am-online', 'ONLINE_EGYPT', ?, 1500, 'EGP', 'COURSE', 'كاش', NOW(), 'paid', 'كورس الرسائل')", [T, COURSE]);
  await pool.query("INSERT INTO users (id, tenant_id, email, is_active) VALUES ('u-am-online', ?, 'am-online@example.test', 1)", [T]).catch(() => {});
  await pool.query("UPDATE subscribers SET firebase_uid='u-am-online' WHERE id='sub-am-online' AND tenant_id=?", [T]);
  assert.equal((await senders.queuePaymentConfirmedWhatsApp(T, 'pay-am-online', pool)).queued, true);
  const [online] = await queuedOf('payment_confirmed', 'pay-am-online');
  assert.equal(online.channel_id, 'ch-am-cs');
  assert.match(payloadOf(online).message, /اتأكدت/);

  // Everything switched off: nothing is queued by the list (the route's own plain message stands, as when it was off before).
  await save({ messages: [builtin(false), message('payment_confirmed', { audience: 'dokki', enabled: false })] });
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title) VALUES ('pay-am-off', ?, 'sub-am-dokki', 'DAQQI', ?, 700, 'EGP', 'COURSE', 'كاش', NOW(), 'paid', 'كورس الرسائل')", [T, COURSE]);
  assert.deepEqual(await senders.queuePaymentConfirmedWhatsApp(T, 'pay-am-off', pool), { queued: false, reason: 'off' });
  assert.equal((await queuedOf('payment_confirmed', 'pay-am-off')).length, 0);
});

test('a live is announced, reminded and cancelled by its messages: their number and template, and a switched-off one sends nothing', { skip }, async () => {
  await save({ messages: [
    builtin(false),
    message('live_announce', { sender: 'dokki', templates: [{ id: 'a', variant: 'main', text: 'أ) {الاسم}: {اللايف} مع {المحاضر}' }, { id: 'b', variant: 'main', text: 'ب) {الاسم}: {اللايف} مع {المحاضر}' }] }),
    message('live_reminder', { sender: 'customerService', templates: [{ id: 'r', variant: 'main', text: 'تذكير {اللايف}' }] }),
    message('live_cancel', { enabled: false }),
  ] });
  const res = await app.call('POST', '/api/admin/live-streams', { session: admin, body: {
    title: 'لايف الرسائل', instructorName: 'د. أحمد', scheduledAt: inTwoDays(), durationMinutes: 60, streamUrl: 'https://zoom.us/j/9',
    visibility: 'COURSE_SUBSCRIBERS', targetCourseIds: [COURSE], status: 'UPCOMING',
  } });
  assert.equal(res.status, 200, res.text);
  const rows = await queuedOf('live_stream', res.body.id);
  const announce = rows.filter(row => !/:reminder$/.test(row.dedupe_key));
  const reminder = rows.filter(row => /:reminder$/.test(row.dedupe_key));
  assert.equal(announce.length, 2);
  assert.ok(announce.every(row => row.channel_id === 'ch-am-dokki' && row.status === 'pending'), 'both from the Dokki number the message names, queued only');
  assert.ok(announce.every(row => /^(أ|ب)\) (منى|سارة): لايف الرسائل مع د\. أحمد$/.test(payloadOf(row).message)), JSON.stringify(announce.map(payloadOf)));
  assert.equal(reminder.length, 2);
  assert.ok(reminder.every(row => row.channel_id === 'ch-am-cs' && payloadOf(row).message === 'تذكير لايف الرسائل'));
  // Announcing again queues nothing twice, and the same client keeps the same template.
  await app.call('POST', `/api/admin/live-streams/${res.body.id}/announce`, { session: admin });
  const again = await queuedOf('live_stream', res.body.id);
  assert.deepEqual(again.map(row => payloadOf(row).message).sort(), rows.map(row => payloadOf(row).message).sort());

  const cancel = await app.call('POST', `/api/admin/live-streams/${res.body.id}/cancel`, { session: admin, body: { reason: 'ظرف' } });
  assert.equal(cancel.status, 200, cancel.text);
  assert.equal((await queuedOf('live_stream_cancel', res.body.id)).length, 0, 'the cancellation message is switched off: nothing is sent');
});

test('the instalment reminder is the list\'s message when there is one, and sends nothing when it is off', { skip }, async () => {
  const { cairoToday, addDaysToDateOnly } = require('../../lib/dates');
  const due = addDaysToDateOnly(cairoToday(), 3);
  const plan = JSON.stringify({ installmentPlans: [{ courseId: COURSE, courseTitle: 'كورس الرسائل', currency: 'EGP', entries: [{ dueDate: due, amount: 250 }] }] });
  await pool.query('UPDATE subscribers SET crm_json=? WHERE tenant_id=? AND id IN (?, ?)', [plan, T, 'sub-am-online', 'sub-am-dokki']);
  await save({ messages: [builtin(false), message('installment_reminder', { sender: 'dokki', templates: [{ id: 'i', variant: 'main', text: 'قسطك يا {الاسم}: {المبلغ} بتاريخ {الاستحقاق}' }] })] });
  await handlers.installmentReminder();
  const [rows] = await pool.query("SELECT * FROM message_outbox WHERE tenant_id=? AND dedupe_key LIKE 'installment-reminder:%' ORDER BY recipient", [T]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.channel_id === 'ch-am-dokki'));
  assert.deepEqual(rows.map(row => payloadOf(row).message).sort(), [`قسطك يا سارة: 250 ج.م بتاريخ ${due}`, `قسطك يا منى: 250 ج.م بتاريخ ${due}`]);
  // Off: nothing is queued.
  await pool.query('DELETE FROM message_outbox WHERE tenant_id=?', [T]);
  await save({ messages: [builtin(false), message('installment_reminder', { enabled: false })] });
  await handlers.installmentReminder();
  assert.equal((await pool.query("SELECT 1 FROM message_outbox WHERE tenant_id=? AND dedupe_key LIKE 'installment-reminder:%'", [T]))[0].length, 0);
});

// ── Campaigns ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const makeCampaign = async (over = {}) => {
  const res = await app.call('POST', '/api/admin/whatsapp-campaigns', { session: admin, body: { name: 'حملة', messageTemplate: 'أهلاً {{name}}', audience: 'manual', ...over } });
  return res;
};
const campaignRow = async id => (await pool.query('SELECT * FROM whatsapp_campaigns WHERE id=? AND tenant_id=?', [id, T]))[0][0];
const person = phone => ({ id: null, name: 'س', phone, dialable: phone, subjectType: 'manual' });

test('a campaign names the number it goes from; none named: customer service\'s, or Dokki\'s for Dokki\'s branch', { skip }, async () => {
  await save({ messages: [] });
  const online = await makeCampaign({ audienceFilter: { branchId: 'branch-online-egypt' } });
  assert.equal(online.status, 201, online.text);
  assert.equal(online.body.channel_id, 'ch-am-cs', 'an online audience goes from customer service');
  const dokki = await makeCampaign({ audienceFilter: { branchId: 'branch-daqqi' } });
  assert.equal(dokki.body.channel_id, 'ch-am-dokki', 'a Dokki audience goes from the Dokki number');
  const other = await makeCampaign({ channelId: 'ch-am-other' });
  assert.equal(other.body.channel_id, 'ch-am-other', 'another company number when the admin picks it');
  assert.equal(await campaigns.resolveCampaignChannel({ tenantId: T, channelId: null, filter: {} }), 'ch-am-cs');
  assert.equal(await campaigns.resolveCampaignChannel({ tenantId: T, channelId: 'ch-am-other', filter: { branchId: 'branch-daqqi' } }), 'ch-am-other');
});

test('queueCampaign sends through exactly the chosen company number, in the outbox row and in what it will be sent from', { skip }, async () => {
  for (const channelId of ['ch-am-cs', 'ch-am-dokki', 'ch-am-other']) {
    const created = await makeCampaign({ channelId });
    const campaign = await campaignRow(created.body.id);
    const result = await campaigns.queueCampaign({ tenantId: T, campaign, recipients: [person('201088880001'), person('201088880002')], channelId });
    assert.equal(result.queued, 2);
    const rows = await queuedOf('whatsapp_campaign', campaign.id);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.channel_id === channelId && payloadOf(row).channelId === channelId && row.status === 'pending'), channelId);
  }
});

test('a campaign from a rep\'s number, a disconnected one or an unknown one is refused in Arabic and queues nothing', { skip }, async () => {
  const created = await makeCampaign();
  const campaign = await campaignRow(created.body.id);
  for (const channelId of ['ch-am-rep', 'ch-am-down', 'ch-am-nope']) {
    await assert.rejects(campaigns.queueCampaign({ tenantId: T, campaign, recipients: [person('201088880009')], channelId }),
      error => error.statusCode === 409 && /[؀-ۿ]/.test(error.message), channelId);
  }
  assert.equal((await queuedOf('whatsapp_campaign', campaign.id)).length, 0);
  // At creation and edit: a rep's number is not a company number.
  const refused = await makeCampaign({ channelId: 'ch-am-rep' });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /أرقام الشركة/);
  const patched = await app.call('PATCH', `/api/admin/whatsapp-campaigns/${campaign.id}`, { session: admin, body: { channelId: 'ch-am-rep' } });
  assert.equal(patched.status, 409);
  // At send: a campaign whose number was disconnected is refused, not sent from another.
  await pool.query("UPDATE whatsapp_campaigns SET channel_id='ch-am-down' WHERE id=? AND tenant_id=?", [campaign.id, T]);
  const sent = await app.call('POST', `/api/admin/whatsapp-campaigns/${campaign.id}/send`, { session: admin });
  assert.equal(sent.status, 409, sent.text);
  assert.match(sent.body.error, /غير متصل/);
  assert.equal((await queuedOf('whatsapp_campaign', campaign.id)).length, 0);
});

test('an existing campaign keeps the channel it was saved with', { skip }, async () => {
  const created = await makeCampaign({ channelId: 'ch-am-other', audienceFilter: { branchId: 'branch-daqqi' } });
  const patched = await app.call('PATCH', `/api/admin/whatsapp-campaigns/${created.body.id}`, { session: admin, body: { name: 'اسم جديد' } });
  assert.equal(patched.status, 200, patched.text);
  assert.equal((await campaignRow(created.body.id)).channel_id, 'ch-am-other');
});
