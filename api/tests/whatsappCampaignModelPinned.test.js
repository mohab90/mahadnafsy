'use strict';
/**
 * «حملات الواتساب» (messaging/WhatsappCampaignsPanel.tsx) was 551 lines: the words, the draft, the request, the six actions, the composer, the preview and the
 * list in one component. They are a model, a hook and three components now (messaging/campaigns/). A blast cannot be recalled, so what is run here is the part that
 * decides what goes out: the draft's request (the missing name or template stops it, the time is Cairo's), the preview that comes before the send, and the words.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const DIR = 'admin/pages/dashboard/tabs/messaging/campaigns';
const model = bundle(`${DIR}/campaignModel.ts`);
const skip = !model && 'admin dependencies are not installed here';

test('a draft with no name, no template or no text is stopped with the sentence that says which, in that order', { skip }, () => {
  const { campaignRequest, NEW_DRAFT } = model;
  assert.deepEqual(campaignRequest({ ...NEW_DRAFT }), { error: 'اسم الحملة مطلوب' });
  assert.deepEqual(campaignRequest({ ...NEW_DRAFT, name: '   ' }), { error: 'اسم الحملة مطلوب' }, 'spaces are no name');
  assert.deepEqual(campaignRequest({ ...NEW_DRAFT, name: 'عرض' }), { error: 'اختار القالب' }, 'the official number sends approved templates only: template mode with none chosen');
  assert.deepEqual(campaignRequest({ ...NEW_DRAFT, name: 'عرض', mode: 'text' }), { error: 'نص الرسالة مطلوب' });
  assert.deepEqual(campaignRequest({ ...NEW_DRAFT, name: 'عرض', mode: 'text', messageTemplate: '   ' }), { error: 'نص الرسالة مطلوب' });
});

test('a text campaign is sent as typed, with only the audience filters that were filled, and the time as the Cairo clock’s UTC', { skip }, () => {
  const { campaignRequest, NEW_DRAFT } = model;
  const request = campaignRequest({
    ...NEW_DRAFT, name: '  عرض دبلومة  ', mode: 'text', messageTemplate: '  أهلاً {{name}}  ', audience: 'subscribers', channelId: 'ch1', throttlePerMinute: 30,
    status: ' HOT ', source: '', courseId: 'c9', scheduledAt: '2026-11-20T20:00',
  });
  assert.ok(request.payload);
  const p = request.payload;
  assert.equal(p.name, 'عرض دبلومة');
  assert.equal(p.messageTemplate, 'أهلاً {{name}}');
  assert.deepEqual(p.audienceFilter, { status: 'HOT', courseId: 'c9' }, 'a blank source is no filter; a typed one is trimmed');
  assert.equal(p.audience, 'subscribers');
  assert.equal(p.channelId, 'ch1');
  assert.equal(p.throttlePerMinute, 30);
  assert.equal(p.templateName, null);
  assert.deepEqual(p.templateParams, []);
  assert.equal(p.scheduledAt, '2026-11-20 18:00', '20:00 in Cairo in November is 18:00 UTC: set for 20:00, it must not go out at 23:00');
  const plain = campaignRequest({ ...NEW_DRAFT, name: 'x', mode: 'text', messageTemplate: 'y' }).payload;
  assert.equal(plain.audienceFilter, undefined, 'no filter at all is no filter, not an empty one');
  assert.equal(plain.channelId, null);
  assert.equal(plain.scheduledAt, null, 'no time is «now», not a date');
});

test('a template campaign carries the approved template’s name, language and parameters, and its text is the template’s own', { skip }, () => {
  const { campaignRequest, NEW_DRAFT } = model;
  const template = { name: 'promo_nov', language: 'ar', body: 'أهلاً {{1}}، عرض {{2}}', params: ['منى', 'الدبلومة'] };
  const request = campaignRequest({ ...NEW_DRAFT, name: 'قالب', mode: 'template', template, messageTemplate: 'ignored typed text' });
  assert.ok(request.payload, JSON.stringify(request));
  assert.equal(request.payload.templateName, 'promo_nov');
  assert.equal(request.payload.templateLanguage, 'ar');
  assert.deepEqual(request.payload.templateParams, ['منى', 'الدبلومة']);
  assert.ok(!request.payload.messageTemplate.includes('ignored typed text'), 'the typed text does not ride along with a template');
});

test('after a campaign is created the form forgets the campaign but keeps the channel, the audience and the pace', { skip }, () => {
  const { afterCreate, NEW_DRAFT } = model;
  const next = afterCreate({ ...NEW_DRAFT, name: 'x', messageTemplate: 'y', scheduledAt: '2026-11-20T20:00', status: 'HOT', source: 's', courseId: 'c', channelId: 'ch1', audience: 'all', throttlePerMinute: 20, mode: 'text' });
  assert.deepEqual([next.name, next.messageTemplate, next.scheduledAt, next.status, next.source, next.courseId, next.template], ['', '', '', '', '', '', null]);
  assert.deepEqual([next.channelId, next.audience, next.throttlePerMinute, next.mode], ['ch1', 'all', 20, 'text']);
});

test('the line after a send says to how many, and whether it starts now or at the time set', { skip }, () => {
  const { sendMessage } = model;
  assert.equal(sendMessage({ queued: 120, estimatedMinutes: 2 }), 'بتتبعت لـ 120 شخص على دفعات — هتخلص خلال 2 دقيقة تقريباً');
  assert.equal(sendMessage({ scheduled: true, total: 1500, queued: 0, estimatedMinutes: 25 }), 'اتجدولت لـ 1,500 شخص على دفعات — هتبدأ في الموعد المحدد وتاخد 25 دقيقة تقريباً', 'a scheduled campaign counts everyone, not the queue');
  assert.match(sendMessage({ total: 0, queued: 9, estimatedMinutes: 1 }), /لـ 0 شخص/, 'a total of zero is a total');
});

test('words: a status the screen has a word for, and one it has not is shown as it is, never blank; only draft, scheduled and failed may be sent again', { skip }, () => {
  const { statusLabel, recipientLabel, audienceLabel, isEditable, connectedChannelsOf } = model;
  assert.equal(statusLabel('sending'), 'جاري الإرسال');
  assert.equal(statusLabel('paused'), 'paused');
  assert.equal(statusLabel('constructor'), 'constructor');
  assert.equal(recipientLabel('skipped'), 'مستبعد');
  assert.equal(recipientLabel('bounced'), 'bounced');
  assert.equal(audienceLabel('segment'), 'شريحة مخصصة');
  assert.equal(audienceLabel('mystery'), 'mystery');
  for (const status of ['draft', 'scheduled', 'failed']) assert.equal(isEditable(status), true, status);
  for (const status of ['sending', 'sent', 'cancelled', '']) assert.equal(isEditable(status), false, status);
  assert.deepEqual(connectedChannelsOf([{ id: 'a', isConnected: true, is_active: 1 }, { id: 'b', isConnected: false, is_active: 1 }, { id: 'c', isConnected: true, is_active: 0 }]).map(c => c.id), ['a'], 'connected and switched on');
});

test('the funnel: each step is a share of what was sent, the first of the recipients, and nothing divides by zero', { skip }, () => {
  const { funnelSteps } = model;
  const steps = funnelSteps({ recipient_count: 200, sent_count: 100, delivered_count: 90, read_count: 45, replied_count: 9 });
  assert.deepEqual(steps.map(s => [s.label, s.value, s.note, s.width]), [
    ['اتبعتت', 100, 'من 200', 50], ['وصلت', 90, '90%', 90], ['اتقرت', 45, '45%', 45], ['ردوا', 9, '9%', 9],
  ]);
  const none = funnelSteps({ recipient_count: 0, sent_count: 0, delivered_count: 0, read_count: 0, replied_count: 0 });
  assert.deepEqual(none.map(s => s.width), [0, 0, 0, 0]);
  assert.ok(none.every(s => !String(s.note).includes('NaN')));
  assert.equal(funnelSteps({ recipient_count: 10, sent_count: 10, delivered_count: undefined, read_count: undefined, replied_count: undefined })[1].value, 0, 'a missing receipt is zero');
});

const drawn = (file, name, props) => {
  let r = null;
  try { r = renderAdmin(`${DIR}/${file}`, { automaticJsx: true }); } catch { r = null; }
  if (!r) return null;
  return r.markup(r.React.createElement(r.module[name], props));
};
const noop = () => {};
const campaign = (over = {}) => ({
  id: 'k1', name: 'عرض دبلومة', status: 'draft', audience: 'leads', message_template: 'أهلاً {{name}}', recipient_count: 0,
  sent_count: 0, delivered_count: 0, read_count: 0, replied_count: 0, fail_count: 0, skipped_count: 0, ...over,
});
const rowProps = (over = {}) => ({ campaign: campaign(), busy: false, recipients: null, onPreview: noop, onCancel: noop, onRecipients: noop, onRemove: noop, onCloseRecipients: noop, ...over });

test('a draft can be previewed and deleted, a sending one can only be stopped, and a finished one only shows who received it', t => {
  const draft = drawn('CampaignRow.tsx', 'CampaignRow', rowProps());
  if (draft === null) return t.skip('admin dependencies are not installed here');
  assert.match(draft, /معاينة وإرسال/);
  assert.match(draft, /حذف/);
  assert.doesNotMatch(draft, /إيقاف الإرسال/);
  assert.doesNotMatch(draft, /مين استلم ومين لأ/, 'no recipients yet, nobody to list');
  const sending = drawn('CampaignRow.tsx', 'CampaignRow', rowProps({ campaign: campaign({ status: 'sending', recipient_count: 50, sent_count: 10 }) }));
  assert.match(sending, /إيقاف الإرسال/);
  assert.doesNotMatch(sending, /معاينة وإرسال/, 'a blast in flight cannot be sent again');
  assert.doesNotMatch(sending, /حذف/);
  assert.match(sending, /مين استلم ومين لأ/);
  assert.match(sending, /من 50/);
  const sent = drawn('CampaignRow.tsx', 'CampaignRow', rowProps({ campaign: campaign({ status: 'sent', recipient_count: 50, sent_count: 48, fail_count: 2 }) }));
  assert.match(sent, /تم الإرسال/);
  assert.match(sent, /فشلت 2/);
  assert.doesNotMatch(sent, /معاينة وإرسال/);
  const odd = drawn('CampaignRow.tsx', 'CampaignRow', rowProps({ campaign: campaign({ status: 'paused' }) }));
  assert.match(odd, /paused/, 'a status of a newer server is shown, not left blank');
});

test('who received it: each recipient with the outcome in words, a reply first, then read, then delivered', t => {
  const recipients = [
    { id: 'r1', name: 'منى', phone: '0100', status: 'sent', delivered: true, was_read: true, replied: true },
    { id: 'r2', name: '', phone: '0111', status: 'sent', delivered: true, was_read: true },
    { id: 'r3', name: 'علي', phone: '0122', status: 'sent', delivered: true },
    { id: 'r4', name: 'سارة', phone: '0133', status: 'failed', last_error: 'رقم غير مسجل' },
    { id: 'r5', name: 'هالة', phone: '0144', status: 'skipped', skip_reason: 'ألغى الاشتراك' },
  ];
  const html = drawn('CampaignRow.tsx', 'CampaignRow', rowProps({ campaign: campaign({ status: 'sent', recipient_count: 5, sent_count: 3 }), recipients }));
  if (html === null) return t.skip('admin dependencies are not installed here');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, /5 مستقبل/);
  assert.match(text, /منى[\s\S]*?رد[\s\S]*?وصلت/);
  assert.match(text, /0111/, 'a recipient with no name is named by the number');
  assert.match(text, /✓✓ اتقرت/);
  assert.match(text, /✓✓ وصلت/);
  assert.match(text, /رقم غير مسجل/);
  assert.match(text, /ألغى الاشتراك/);
  assert.match(text, /فشلت/);
  assert.match(text, /مستبعد/);
});

test('the preview says who receives it, who does not and why, and the send button counts the people and is off when nobody would receive it', t => {
  const data = {
    recipientCount: 120, skippedCount: 8, estimatedMinutes: 3, capReached: false,
    samples: [{ phone: '201001112222', name: 'منى', message: 'أهلاً منى' }], skipReasons: [{ name: 'علي', phone: '0100', reason: 'ألغى الاشتراك' }],
  };
  const html = drawn('CampaignPreview.tsx', 'CampaignPreview', { data, busy: false, onClose: noop, onSend: noop });
  if (html === null) return t.skip('admin dependencies are not installed here');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const want of ['معاينة قبل الإرسال', 'هيستقبلوا 120', 'مستبعدين 8', '~3 د', '+201001112222', 'أهلاً منى', 'ليه استبعدنا ناس', 'ألغى الاشتراك', 'أرسل لـ 120 شخص']) assert.ok(text.includes(want), want);
  assert.doesNotMatch(text, /العدد تقريبي/);
  assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*>[^<]*(<[^>]+>)*[^<]*أرسل لـ/, 'someone would receive it: the button is on');
  const nobody = drawn('CampaignPreview.tsx', 'CampaignPreview', { data: { ...data, recipientCount: 0, samples: [], skipReasons: [], capReached: true }, busy: false, onClose: noop, onSend: noop });
  assert.match(nobody, /disabled=""/, 'nobody would receive it: nothing to send');
  assert.match(nobody, /العدد تقريبي/);
  const busy = drawn('CampaignPreview.tsx', 'CampaignPreview', { data, busy: true, onClose: noop, onSend: noop });
  assert.match(busy, /disabled=""/, 'while it is being sent, it cannot be sent twice');
});
