'use strict';
/**
 * «قنوات المراسلة» was split into a model, a hook and small parts (channels/, campaigns/, health/, mine/, bot/); the models have their own tests
 * (messagingChannelModelPinned, whatsappCampaignModelPinned, messagesHealthModelPinned, myWhatsappChannelModelPinned, inboxBotModelPinned).
 * Here the parts are drawn for real from known data and what the desk reads is asserted: which button a state offers, what a failed channel says,
 * the preview that comes before a send (a blast cannot be recalled), and that a status the screen has no word for is shown as it is, never blank.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const MSG = 'admin/pages/dashboard/tabs/messaging';
const part = (file, options = {}) => renderAdmin(`${MSG}/${file}`, { automaticJsx: true, ...options });
const draw = (r, name, props) => r.markup(r.React.createElement(r.module[name], props));
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
const noop = () => {};

// ── قناة واحدة ──
const channel = over => ({
  id: 'c1', label: 'خدمة العملاء', provider: 'meta', kind: 'whatsapp', is_default: 0, is_active: 1, display_number: '201001234567', ownerName: '', owner_staff_id: null,
  isConnected: true, status: 'connected', last_error: '', daily_send_limit: 1000, sent_today: 250, credentialHints: null, ...over,
});
const rowProps = over => ({ channel: channel(), busy: false, health: null, editing: false, edit: {}, setEdit: noop, onTest: noop, onDefault: noop, onToggle: noop, onToggleEdit: noop, onRemove: noop, onSave: noop, ...over });

test('a connected channel shows its number, its day’s use and every action; a default channel has no «make default» button', t => {
  const r = part('channels/ChannelRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'ChannelRow', rowProps());
  const text = plain(html);
  assert.match(text, /خدمة العملاء/);
  assert.match(text, /\+201001234567/);
  assert.match(text, /متصلة/);
  assert.match(text, /مرسل اليوم 250 \/ 1000/);
  for (const action of ['تحقّق', 'اجعلها الافتراضية', 'إيقاف', 'تعديل', 'حذف']) assert.ok(text.includes(action), action);
  assert.match(html, /width:25%/, 'a quarter of the day’s limit');
  const def = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ is_default: 1 }) })));
  assert.match(def, /الافتراضية \(أكواد وإشعارات\)/);
  assert.doesNotMatch(def, /اجعلها الافتراضية/);
});

test('a channel near its limit is drawn red; a stopped one says so and offers «activate»; an employee’s own number cannot be made the default', t => {
  const r = part('channels/ChannelRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.match(draw(r, 'ChannelRow', rowProps({ channel: channel({ sent_today: 900 }) })), /bg-red-500/, '90% of the limit');
  assert.match(draw(r, 'ChannelRow', rowProps({ channel: channel({ sent_today: 700 }) })), /bg-amber-500/, '70%');
  assert.match(draw(r, 'ChannelRow', rowProps({ channel: channel({ sent_today: 100 }) })), /bg-emerald-500/);
  const stopped = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ is_active: 0 }) })));
  assert.match(stopped, /موقوفة/);
  assert.match(stopped, /تفعيل/);
  const mine = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ owner_staff_id: 'st-1', ownerName: 'منى', provider: 'green-api' }) })));
  assert.match(mine, /منى/);
  assert.doesNotMatch(mine, /اجعلها الافتراضية/, 'only the institute’s channels can be the default');
});

test('an error channel says «خطأ» and why; a channel never tested says so; a Green API channel with no number cannot be tested', t => {
  const r = part('channels/ChannelRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const failed = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ isConnected: false, status: 'error', last_error: 'التوكن منتهي' }) })));
  assert.match(failed, /خطأ/);
  assert.match(failed, /التوكن منتهي/);
  const untested = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ isConnected: false, status: 'new' }) })));
  assert.match(untested, /لم تُختبر/);
  const noNumber = draw(r, 'ChannelRow', rowProps({ channel: channel({ provider: 'green-api', display_number: '', isConnected: false }) }));
  assert.match(noNumber, /disabled=""[^>]*title="أضف رقماً للقناة أولاً"/, 'a test send needs a number');
  assert.match(plain(noNumber), /اختبار/);
  const busy = draw(r, 'ChannelRow', rowProps({ busy: true }));
  assert.ok((busy.match(/disabled=""/g) || []).length >= 5, 'every action is off while one runs');
});

test('the saved identifiers are shown with only the tail of the secret, and the receiving side says whether anything has arrived', t => {
  const r = part('channels/ChannelRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const hinted = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ credentialHints: { metaPhoneId: '1234567', metaWabaId: '777', secretTail: 'ab12' } }) })));
  assert.match(hinted, /Phone Number ID: 1234567/);
  assert.match(hinted, /WABA: 777/);
  assert.match(hinted, /Token: ••••ab12/);
  assert.doesNotMatch(hinted, /EAAG|secret=/);
  const health = ids => ({ webhooks: {}, channels: ids });
  const seen = plain(draw(r, 'ChannelRow', rowProps({ health: health({ c1: { lastInboundAt: '2026-11-18T10:00:00.000Z', inboundThisWeek: 7 } }) })));
  assert.match(seen, /آخر رسالة وصلت على القناة دي/);
  assert.match(seen, /7 الأسبوع ده/);
  const none = plain(draw(r, 'ChannelRow', rowProps({ health: health({}) })));
  assert.match(none, /لسه ولا رسالة وصلت على القناة دي/);
  const green = plain(draw(r, 'ChannelRow', rowProps({ channel: channel({ provider: 'green-api' }), health: health({}) })));
  assert.doesNotMatch(green, /لسه ولا رسالة وصلت/, 'only Meta and Messenger receive through the webhook');
});

test('the edit form opens under the channel with its fields, and closing says «cancel» on the button', t => {
  const r = part('channels/ChannelRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const edit = { label: 'اسم جديد', displayNumber: '', instance: '', apiKey: '', metaPhoneId: '555', metaWabaId: '', metaToken: '', pageId: '', pageAccessToken: '' };
  const open = draw(r, 'ChannelRow', rowProps({ editing: true, edit }));
  assert.match(plain(open), /اسم القناة/);
  assert.match(open, /value="اسم جديد"/);
  assert.match(open, /value="555"/, 'the saved identifier comes back filled in');
  const closed = draw(r, 'ChannelRow', rowProps({ editing: false, edit }));
  assert.doesNotMatch(plain(closed), /اسم القناة/);
});

// ── قناة جديدة ──
const draftOf = over => ({
  kind: 'whatsapp', provider: 'green-api', label: '', displayNumber: '', instanceId: '', apiToken: '', wapilotKey: '', wapilotInstance: '',
  metaPhoneId: '', metaToken: '', metaWabaId: '', pageId: '', pageAccessToken: '', dailySendLimit: 1000, makeDefault: false, ...over,
});
const formProps = over => ({ draft: draftOf(), setDraft: noop, wapilotInstances: [], busyId: '', onFetchInstances: noop, onAdd: noop, onCancel: noop, ...over });

test('the new-channel form asks for the credentials of the chosen provider only, and its add button is off while an add runs', t => {
  const r = part('channels/AddChannelForm.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const green = draw(r, 'AddChannelForm', formProps());
  assert.match(plain(green), /قناة جديدة/);
  const meta = draw(r, 'AddChannelForm', formProps({ draft: draftOf({ provider: 'meta', metaPhoneId: '999' }) }));
  assert.match(meta, /value="999"/);
  assert.notEqual(green, meta, 'another provider asks another set of fields');
  const messenger = plain(draw(r, 'AddChannelForm', formProps({ draft: draftOf({ kind: 'messenger' }) })));
  assert.doesNotMatch(messenger, /Instance ID/i, 'a Facebook page has no WhatsApp instance');
  assert.match(draw(r, 'AddChannelForm', formProps({ busyId: 'new' })), /disabled=""/, 'adding is off while it runs');
});

// ── حملة واحدة ──
const campaign = over => ({
  id: 'k1', name: 'عرض نوفمبر', status: 'sent', audience: 'leads', message_template: 'خصم 20% على الدبلوم', recipient_count: 200, sent_count: 150, delivered_count: 120, read_count: 60,
  replied_count: 15, fail_count: 5, skipped_count: 45, ...over,
});
const campaignProps = over => ({ campaign: campaign(), busy: false, recipients: null, onPreview: noop, onCancel: noop, onRecipients: noop, onRemove: noop, onCloseRecipients: noop, ...over });

test('a sent campaign shows its funnel as shares of who it was sent to, the failures and the excluded, and offers no send or delete', t => {
  const r = part('campaigns/CampaignRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'CampaignRow', campaignProps()));
  assert.match(text, /عرض نوفمبر/);
  assert.match(text, /تم الإرسال/);
  assert.match(text, /العملاء المحتملون/);
  assert.match(text, /اتبعتت من 200 150/, 'sent of 200 recipients');
  assert.match(text, /وصلت 80% 120/, '120 of 150 sent');
  assert.match(text, /اتقرت 40% 60/);
  assert.match(text, /ردوا 10% 15/);
  assert.match(text, /فشلت 5/);
  assert.match(text, /مستبعدين 45/);
  assert.match(text, /مين استلم ومين لأ/);
  assert.doesNotMatch(text, /معاينة وإرسال|حذف|إيقاف الإرسال/, 'a sent campaign is history');
});

test('a draft offers preview and delete (the send itself is only in the preview); a sending one offers stop; no recipients means no funnel', t => {
  const r = part('campaigns/CampaignRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const draft = plain(draw(r, 'CampaignRow', campaignProps({ campaign: campaign({ status: 'draft', recipient_count: 0 }) })));
  assert.match(draft, /مسودة/);
  assert.match(draft, /معاينة وإرسال/);
  assert.match(draft, /حذف/);
  assert.doesNotMatch(draft, /اتبعتت|مين استلم ومين لأ|إيقاف الإرسال/);
  const sending = plain(draw(r, 'CampaignRow', campaignProps({ campaign: campaign({ status: 'sending' }) })));
  assert.match(sending, /جاري الإرسال/);
  assert.match(sending, /إيقاف الإرسال/);
  assert.doesNotMatch(sending, /معاينة وإرسال/, 'a campaign that is going out cannot be sent again');
  const unknown = plain(draw(r, 'CampaignRow', campaignProps({ campaign: campaign({ status: 'archived', audience: 'vip' }) })));
  assert.match(unknown, /archived/, 'a status the screen has no word for is shown as it is');
  assert.match(unknown, /vip/);
  assert.doesNotMatch(unknown, /undefined/);
});

test('who received it: each recipient with the word for their state, the reason skipped or failed, and read, delivered or replied', t => {
  const r = part('campaigns/CampaignRow.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const recipients = [
    { id: 'r1', name: 'أحمد', phone: '2010', status: 'sent', delivered: true, was_read: true, replied: false },
    { id: 'r2', name: '', phone: '2011', status: 'skipped', skip_reason: 'ألغى الاشتراك' },
    { id: 'r3', name: 'منى', phone: '2012', status: 'failed', last_error: 'رقم غير موجود على واتساب' },
    { id: 'r4', name: 'سارة', phone: '2013', status: 'sent', delivered: true, was_read: false, replied: true },
    { id: 'r5', name: 'علي', phone: '2014', status: 'queued' },
  ];
  const text = plain(draw(r, 'CampaignRow', campaignProps({ recipients })));
  assert.match(text, /5 مستقبل/);
  assert.match(text, /أحمد[\s\S]*✓✓ اتقرت[\s\S]*وصلت/);
  assert.match(text, /2011[\s\S]*ألغى الاشتراك[\s\S]*مستبعد/, 'a nameless recipient is shown by number');
  assert.match(text, /رقم غير موجود على واتساب/);
  assert.match(text, /سارة[\s\S]*رد/);
  assert.match(text, /في الطابور/);
});

// ── المعاينة قبل الإرسال ──
const previewData = over => ({
  recipientCount: 180, skippedCount: 20, estimatedMinutes: 6, capReached: false,
  samples: [{ phone: '201001112222', name: 'هبة', message: 'أهلاً هبة، عرض نوفمبر' }], skipReasons: [{ name: 'خالد', phone: '2015', reason: 'ألغى الاشتراك' }], ...over,
});

test('the preview says who receives, who is left out and why, how long it takes, and shows the message as the first people get it', t => {
  const r = part('campaigns/CampaignPreview.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const text = plain(draw(r, 'CampaignPreview', { data: previewData(), busy: false, onClose: noop, onSend: noop }));
  assert.match(text, /معاينة قبل الإرسال/);
  assert.match(text, /هيستقبلوا 180/);
  assert.match(text, /مستبعدين 20/);
  assert.match(text, /المدة ~6 د/);
  assert.match(text, /\+201001112222 · هبة/);
  assert.match(text, /أهلاً هبة، عرض نوفمبر/);
  assert.match(text, /ليه استبعدنا ناس/);
  assert.match(text, /خالد[\s\S]*ألغى الاشتراك/);
  assert.match(text, /أرسل لـ 180 شخص/);
  assert.doesNotMatch(text, /العدد تقريبي/);
  assert.match(plain(draw(r, 'CampaignPreview', { data: previewData({ capReached: true }), busy: false, onClose: noop, onSend: noop })), /العدد تقريبي/);
});

test('a preview with nobody to send to cannot be sent, and a send in progress cannot be pressed twice', t => {
  const r = part('campaigns/CampaignPreview.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const nobody = draw(r, 'CampaignPreview', { data: previewData({ recipientCount: 0, samples: [], skipReasons: [] }), busy: false, onClose: noop, onSend: noop });
  assert.match(nobody, /disabled=""[^>]*>[\s\S]*?أرسل لـ 0 شخص/);
  assert.doesNotMatch(plain(nobody), /أمثلة على الرسالة|ليه استبعدنا ناس/);
  assert.match(draw(r, 'CampaignPreview', { data: previewData(), busy: true, onClose: noop, onSend: noop }), /disabled=""[^>]*>[\s\S]*?أرسل لـ 180 شخص/);
  assert.doesNotMatch(draw(r, 'CampaignPreview', { data: previewData(), busy: false, onClose: noop, onSend: noop }), /disabled=""[^>]*>[\s\S]*?أرسل لـ 180 شخص/, 'with people to send to and nothing running, it is on');
});

// ── صحة الرسايل ──
const summaryOf = over => ({
  byChannel: [{ channel: 'whatsapp', status: 'sent', count: 40, last_sent: '2026-11-18T10:00:00.000Z' }],
  topErrors: [{ error: 'category_disabled', channel: 'whatsapp', count: 12 }, { error: 'something unexpected', channel: 'whatsapp', count: 2 }, { error: 'ETIMEDOUT', channel: 'email', count: 9 }],
  last24h: [{ channel: 'whatsapp', died: 14, sent: 30 }, { channel: 'email', died: 9, sent: 0 }], ...over,
});

test('the channel health says working or failing, the last day’s counts, the top errors in words, and the re-send button only for those who may switch', t => {
  const r = part('health/ChannelHealthCard.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const wa = plain(draw(r, 'ChannelHealthCard', { channel: 'whatsapp', summary: summaryOf(), canSwitch: true, busy: '', onRequeue: noop }));
  assert.match(wa, /الواتساب/);
  assert.match(wa, /شغال/, 'something went out, so it works though some died');
  assert.match(wa, /30 اتبعتت · 14 فشلت/);
  assert.match(wa, /آخر رسالة وصلت/);
  assert.match(wa, /12 رسالة — النوع ده مقفول/, 'a known error in words');
  assert.match(wa, /2 رسالة — something unexpected/, 'an unknown error as it came');
  assert.doesNotMatch(wa, /ETIMEDOUT|سيرفر الإيميل/, 'the other channel’s errors are not here');
  assert.match(wa, /ابعت المتعطل من آخر 3 أيام/);
  const mail = plain(draw(r, 'ChannelHealthCard', { channel: 'email', summary: summaryOf(), canSwitch: false, busy: '', onRequeue: noop }));
  assert.match(mail, /الإيميل/);
  assert.match(mail, /بيفشل/, 'nothing sent and some died');
  assert.match(mail, /سيرفر الإيميل مش بيرد/);
  assert.doesNotMatch(mail, /ابعت المتعطل/, 'a member who cannot switch has no re-send button');
  assert.match(mail, /واقف/, 'nothing sent and every message died: down');
  const none = plain(draw(r, 'ChannelHealthCard', { channel: 'email', summary: null, canSwitch: false, busy: '', onRequeue: noop }));
  assert.match(none, /مفيش إرسال/, 'no data is not a failure');
  assert.doesNotMatch(none, /واقف|فيه مشاكل/);
  const blocked = plain(draw(r, 'ChannelHealthCard', { channel: 'whatsapp', canSwitch: false, busy: '', onRequeue: noop, summary: summaryOf({ health: { whatsapp: { state: 'down', label: 'واقف', reasonCode: 'provider_suspended', reason: 'مزود الواتساب موقف الخدمة', sent: 49, failed: 242, refused: 0, queued: 1978 } } }) }));
  assert.match(blocked, /واقف/, 'the server’s reading wins over the counts');
  assert.match(blocked, /مزود الواتساب موقف الخدمة/);
  assert.match(blocked, /1,978 مستنية/);
});

test('the Meta templates card lists only the kinds the screen knows, each with its saved name and language', t => {
  const r = part('health/TemplatesCard.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, 'TemplatesCard', { kinds: ['otp', 'payment', 'a_kind_no_word_for'], templates: { otp: { name: 'login_code', language: 'ar' } }, setTemplates: noop, busy: '', onSave: noop });
  const text = plain(html);
  assert.match(text, /قوالب ميتا لكل نوع/);
  assert.match(text, /أكواد الدخول/);
  assert.match(text, /إيصالات الدفع/);
  assert.doesNotMatch(text, /a_kind_no_word_for/, 'a kind with no label is not offered');
  assert.match(html, /value="login_code"/);
  assert.match(html, /value="ar"/, 'a kind with no template starts on Arabic');
  assert.match(draw(r, 'TemplatesCard', { kinds: ['otp'], templates: {}, setTemplates: noop, busy: 'templates', onSave: noop }), /disabled=""/, 'saving is off while it saves');
});

// ── واتساب الخاص بي ──
test('my WhatsApp status: not linked, saved and untested, error and connected each read their own sentence, with the use of the day', t => {
  const r = part('mine/MyChannelStatus.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.match(plain(draw(r, 'MyChannelStatus', { channel: null })), /مش مربوط — رسايلك بتخرج من رقم الشركة/);
  assert.match(plain(draw(r, 'MyChannelStatus', { channel: channel({ isConnected: false, status: 'new' }) })), /محفوظ — لسه محتاج اختبار/);
  const failed = plain(draw(r, 'MyChannelStatus', { channel: channel({ isConnected: false, status: 'error', last_error: 'الجلسة انتهت' }) }));
  assert.match(failed, /في مشكلة في الاتصال/);
  assert.match(failed, /الجلسة انتهت/);
  const ok = plain(draw(r, 'MyChannelStatus', { channel: channel({ sent_today: 40, daily_send_limit: 100 }) }));
  assert.match(ok, /متصل وشغال/);
  assert.match(ok, /\+201001234567/);
  assert.match(ok, /الحد اليومي 40 \/ 100/);
  assert.doesNotMatch(ok, /قربت على الحد/);
  assert.match(plain(draw(r, 'MyChannelStatus', { channel: channel({ sent_today: 90, daily_send_limit: 100 }) })), /قربت على الحد — الإرسال الزيادة هيتوقف لحد بكرة/);
});

// ── جرّب البوت ──
test('the bot test console shows each turn with who spoke, names the bot, is off while it thinks and while the box is empty', t => {
  const r = part('bot/BotTestConsole.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const chat = [{ role: 'user', content: 'عايز أعرف سعر الدبلوم' }, { role: 'assistant', content: 'سعر الدبلوم 5000 جنيه', handoff: false }, { role: 'user', content: 'كلموني' }, { role: 'assistant', content: 'هحوّلك لزميل', handoff: true }];
  const text = plain(draw(r, 'BotTestConsole', { chat, botName: 'نور', input: '', onInput: noop, thinking: false, onAsk: noop, onReset: noop }));
  assert.match(text, /جرّب البوت/);
  assert.match(text, /مفيش حاجة بتتبعت لحد/);
  assert.match(text, /العميل[\s\S]*عايز أعرف سعر الدبلوم/);
  assert.match(text, /نور[\s\S]*سعر الدبلوم 5000 جنيه/);
  assert.match(text, /هحوّلك لزميل/);
  const empty = draw(r, 'BotTestConsole', { chat: [], botName: 'نور', input: '', onInput: noop, thinking: false, onAsk: noop, onReset: noop });
  assert.match(empty, /disabled=""[^>]*>[\s\S]*?<\/button>\s*<\/div>/, 'the send button is off with nothing typed');
  const typed = draw(r, 'BotTestConsole', { chat: [], botName: 'نور', input: 'مرحبا', onInput: noop, thinking: false, onAsk: noop, onReset: noop });
  assert.match(typed, /value="مرحبا"/);
  const thinking = draw(r, 'BotTestConsole', { chat: [], botName: 'نور', input: 'مرحبا', onInput: noop, thinking: true, onAsk: noop, onReset: noop });
  assert.match(thinking, /disabled=""/, 'off while the bot answers');
});
