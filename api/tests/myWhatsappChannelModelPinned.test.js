'use strict';
/**
 * «واتساب الخاص بي» (messaging/MyWhatsappChannelPanel.tsx): the credentials, the save check, the saved-secret hint and the status were in the component. They are a model
 * and a status card now (messaging/mine/). A secret is never drawn: only that it is saved and its last four characters.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const DIR = 'admin/pages/dashboard/tabs/messaging/mine';
const m = bundle(`${DIR}/myChannelModel.ts`);
const skip = !m && 'admin dependencies are not installed here';
const form = over => ({ provider: 'green-api', instanceId: '', apiToken: '', metaPhoneId: '', metaToken: '', wapilotKey: '', wapilotInstance: '', ...over });

test('each provider sends its own credentials, trimmed, and an unknown provider is green-api', { skip }, () => {
  assert.deepEqual(m.credentialsOf(form({ instanceId: ' 1 ', apiToken: ' t ' })), { instanceId: '1', apiToken: 't' });
  assert.deepEqual(m.credentialsOf(form({ provider: 'meta', metaPhoneId: ' p ', metaToken: ' m ', apiToken: 'ignored' })), { metaPhoneId: 'p', metaToken: 'm' });
  assert.deepEqual(m.credentialsOf(form({ provider: 'wapilot', wapilotKey: ' k ', wapilotInstance: ' i ' })), { apiKey: 'k', instance: 'i' });
  assert.deepEqual([m.providerOf('meta'), m.providerOf('wapilot'), m.providerOf('x'), m.providerOf(null)], ['meta', 'wapilot', 'green-api', 'green-api']);
});

test('a first connection needs both halves; once one is saved, one changed field is enough; nothing typed never saves', { skip }, () => {
  assert.equal(m.saveError({ instanceId: '', apiToken: '' }, false), 'أدخل بيانات الاتصال من مزوّد الخدمة');
  assert.equal(m.saveError({ instanceId: '', apiToken: '' }, true), 'أدخل بيانات الاتصال من مزوّد الخدمة', 'a saved channel with empty boxes is no change');
  assert.equal(m.saveError({ instanceId: '1', apiToken: '' }, false), 'أكمل الحقلين معاً — بيانات ناقصة لن تعمل');
  assert.equal(m.saveError({ instanceId: '', apiToken: 'new' }, true), null, 'a new token alone is merged');
  assert.equal(m.saveError({ instanceId: '1', apiToken: 't' }, false), null);
});

test('the saved secret is only hinted: that it is saved and its last four; nothing when nothing is saved', { skip }, () => {
  assert.equal(m.savedSecretHint(null), '');
  assert.equal(m.savedSecretHint({ hasCredentials: false, credentialHints: null }), '');
  assert.match(m.savedSecretHint({ hasCredentials: true, credentialHints: { secretTail: 'wxyz' } }), /^محفوظ \(••••wxyz\) — سيبه فاضي/);
  assert.match(m.savedSecretHint({ hasCredentials: true, credentialHints: null }), /^محفوظ — سيبه فاضي/);
});

test('the status, the usage and the account with no staff row', { skip }, () => {
  assert.deepEqual(m.statusOf({ isConnected: true, status: 'connected' }), { tone: 'ok', title: 'متصل وشغال' });
  assert.equal(m.statusOf({ isConnected: false, status: 'error' }).tone, 'error');
  assert.equal(m.statusOf({ isConnected: false, status: 'pending' }).tone, 'pending');
  assert.equal(m.statusOf(null).tone, 'none');
  assert.deepEqual([m.usedPercent(50, 100), m.usedPercent(500, 100), m.usedPercent(5, 0)], [50, 100, 0]);
  assert.deepEqual([m.usageTone(60), m.usageTone(70), m.usageTone(90)], ['bg-emerald-500', 'bg-amber-500', 'bg-red-500']);
  assert.equal(m.isNotStaffError('حساب موظف مطلوب'), true);
  assert.equal(m.isNotStaffError('HTTP 403'), true);
  assert.equal(m.isNotStaffError('timeout'), false);
});

test('the status card shows the number, the last error and, near the limit, the warning', t => {
  let r = null;
  try { r = renderAdmin(`${DIR}/MyChannelStatus.tsx`, { automaticJsx: true }); } catch { r = null; }
  if (!r) return t.skip('admin dependencies are not installed here');
  const draw = channel => r.markup(r.React.createElement(r.module.MyChannelStatus, { channel }));
  const html = draw({ isConnected: true, status: 'connected', display_number: '201001112222', last_error: null, daily_send_limit: 100, sent_today: 90 });
  for (const want of ['متصل وشغال', '+201001112222', '90 / 100', 'قربت على الحد', 'bg-red-500']) assert.ok(html.includes(want), want);
  const none = draw(null);
  assert.match(none, /مش مربوط/);
  assert.doesNotMatch(none, /الحد اليومي/);
  assert.match(draw({ isConnected: false, status: 'error', last_error: 'التوكن منتهي', daily_send_limit: 0, sent_today: 0 }), /التوكن منتهي/);
});
