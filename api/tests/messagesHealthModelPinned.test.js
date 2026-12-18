'use strict';
/**
 * «رسايل العملاء» (messaging/MessagesHealthPanel.tsx): the kinds, the explanation of a dead message and the switch rules were written in the component.
 * They are a model (messaging/health/healthModel.ts), run here: opening a risky kind is confirmed and closing never is, an error is explained in words, a template needs a name.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/messaging/health/healthModel.ts');
const skip = !m && 'admin dependencies are not installed here';

test('a click flips one kind; only opening a risky one asks first', { skip }, () => {
  assert.deepEqual(m.nextPanel(['otp'], 'payment'), ['otp', 'payment']);
  assert.deepEqual(m.nextPanel(['otp', 'payment'], 'otp'), ['payment']);
  assert.deepEqual(m.nextPanel([], 'otp'), ['otp']);
  assert.equal(m.needsConfirm([], 'broadcast'), true);
  assert.equal(m.needsConfirm(['broadcast'], 'broadcast'), false, 'closing a risky kind never asks');
  assert.equal(m.needsConfirm([], 'otp'), false);
  assert.equal(m.needsConfirm([], 'constructor'), false, 'an inherited property is no kind');
  for (const k of ['automation', 'broadcast', 'marketing']) assert.equal(m.KINDS[k].risk, true, k);
  assert.ok(Object.values(m.KINDS).every(k => k.label && k.hint));
});

test('a dead message is explained in words, and an error it does not know is shown as it came', { skip }, () => {
  const cases = { category_disabled: 'مقفول', opted_out: 'ستوب', templates_need_meta: 'Meta', daily_limit_reached: 'حده اليومي', 'Invalid login: 535': 'كلمة السر', ETIMEDOUT: 'مش بيرد', invalid_number: 'مكتوب غلط', not_configured: 'متظبطة', 'account suspended': 'جدّد الاشتراك' };
  for (const [error, word] of Object.entries(cases)) assert.ok(m.explain(error).includes(word), error);
  assert.equal(m.explain('something odd'), 'something odd');
  assert.equal(m.explain(''), '');
  assert.equal(m.kindLabel('otp'), 'أكواد الدخول');
  assert.equal(m.kindLabel('newkind'), 'newkind');
  assert.equal(m.kindLabel('toString'), 'toString');
});

test('the template save sends only the kinds with a name, trimmed, in Arabic when no language is given; managers switch kinds', { skip }, () => {
  assert.deepEqual(m.templatesPayload({ otp: { name: ' otp_ar ', language: ' ' }, payment: { name: '   ', language: 'en' }, crm: { name: 'c', language: 'en_US' } }), { otp: { name: 'otp_ar', language: 'ar' }, crm: { name: 'c', language: 'en_US' } });
  assert.deepEqual(m.templatesPayload({}), {});
  assert.equal(m.canSwitchKinds(true, undefined), true);
  assert.equal(m.canSwitchKinds(false, 'Manager'), true);
  for (const role of ['sales', 'support', '', null, undefined]) assert.equal(m.canSwitchKinds(false, role), false, String(role));
});

const { renderAdmin } = require('./_renderAdmin');
const drawn = (file, name, props) => {
  let r = null;
  try { r = renderAdmin(`admin/pages/dashboard/tabs/messaging/health/${file}`, { automaticJsx: true }); } catch { r = null; }
  return r ? r.markup(r.React.createElement(r.module[name], props)) : null;
};

test('a channel card says working or failing from the last day, explains the top errors in words, and offers the re-send only to whoever may switch', t => {
  const summary = {
    byChannel: [{ channel: 'whatsapp', status: 'sent', count: 40, last_sent: '2026-11-18T10:00:00Z' }],
    topErrors: [{ error: 'daily_limit_reached', channel: 'whatsapp', count: 12 }, { error: 'weird failure', channel: 'whatsapp', count: 3 }, { error: 'invalid_number', channel: 'email', count: 9 }],
    last24h: [{ channel: 'whatsapp', sent: 0, died: 15 }, { channel: 'email', sent: 20, died: 2 }],
  };
  const html = drawn('ChannelHealthCard.tsx', 'ChannelHealthCard', { channel: 'whatsapp', summary, canSwitch: true, busy: '', onRequeue() {} });
  if (html === null) return t.skip('admin dependencies are not installed here');
  assert.match(html, /بيفشل/, 'something died and nothing was sent');
  assert.match(html, /الرقم وصل لحده اليومي/);
  assert.match(html, /weird failure/, 'an unknown error is shown as it came');
  assert.doesNotMatch(html, /مكتوب غلط/, 'another channel’s error is not shown here');
  assert.match(html, /ابعت المتعطل/);
  const mail = drawn('ChannelHealthCard.tsx', 'ChannelHealthCard', { channel: 'email', summary, canSwitch: false, busy: '', onRequeue() {} });
  assert.match(mail, /شغال/, 'died but also sent: working');
  assert.doesNotMatch(mail, /ابعت المتعطل/, 'a role that may not switch has no re-send');
  // No data is not a failure — and not «شغال» either: a day with nothing sent says so (17 Dec 2026).
  const none = drawn('ChannelHealthCard.tsx', 'ChannelHealthCard', { channel: 'whatsapp', summary: null, canSwitch: false, busy: '', onRequeue() {} });
  assert.match(none, /مفيش إرسال/, 'no data yet is not a failure');
  assert.doesNotMatch(none, /واقف|فيه مشاكل/);
  assert.match(html, /واقف/, 'nothing sent and all died: down, not «شغال»');
});

test('the templates card lists the kinds that have a switch with their saved template and language', t => {
  const html = drawn('TemplatesCard.tsx', 'TemplatesCard', { kinds: ['otp', 'payment'], templates: { otp: { name: 'otp_ar', language: 'ar' } }, setTemplates() {}, busy: '', onSave() {} });
  if (html === null) return t.skip('admin dependencies are not installed here');
  assert.match(html, /أكواد الدخول/);
  assert.match(html, /value="otp_ar"/);
  assert.match(html, /إيصالات الدفع/);
  assert.match(html, /احفظ القوالب/);
});
