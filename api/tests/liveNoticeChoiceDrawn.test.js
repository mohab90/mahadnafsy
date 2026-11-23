'use strict';
/**
 * 23 Nov 2026, the lives screen: the choice of what goes out when a live is announced or cancelled, drawn for real. Each option names itself in
 * Arabic and says how many clients it reaches before anything is sent; the reminder follows the channel; the request body carries the choice.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => renderAdmin('admin/pages/dashboard/tabs/LiveNoticeChoice.tsx', { automaticJsx: true });
const draw = (r, props) => r.markup(r.React.createElement(r.module.LiveNoticeChoice, { onChange() {}, reach: { site: 40, whatsapp: 31, noPhone: 9 }, ...props }));

test('the three choices are named and each says how many clients it reaches', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, { value: r.module.defaultNotice() });
  assert.match(html, /إشعار \+ واتساب/);
  assert.match(html, /إشعار على الموقع بس/);
  assert.match(html, /واتساب بس/);
  assert.match(html, /يوصل 40 عميل على الموقع و31 عميل على الواتساب/);
  assert.match(html, /يوصل 40 عميل على الموقع — ومفيش ولا رسالة واتساب للعملاء/);
  assert.match(html, /يوصل 31 عميل على الواتساب — من غير إشعار على الموقع/);
  assert.match(html, /9 عميل من غير رقم واتساب/);
});

test('today\'s behaviour is the default: notice and WhatsApp, the reminder on, the lecturer told', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.deepEqual(r.module.defaultNotice(), { channels: 'both', reminder: true, lecturer: true });
  const html = draw(r, { value: r.module.defaultNotice() });
  assert.match(html, /بلّغ المحاضر/);
  assert.match(html, /تذكير واتساب قبل اللايف بساعتين/);
  assert.match(html, /name="live-notice-channels"[^>]*checked=""[^>]*/);
});

test('with the site only there is no reminder to choose, and nothing says WhatsApp goes out', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, { value: { channels: 'site', reminder: true, lecturer: false } });
  assert.match(html, /التذكير بيتبعت واتساب بس/);
  assert.doesNotMatch(html, /من غير رقم واتساب/, 'the missing-number warning is about WhatsApp');
  assert.deepEqual(r.module.noticeBody({ channels: 'site', reminder: true, lecturer: false }), { channels: 'site', lecturer: false, reminder: false });
});

test('a cancellation has no reminder and speaks of the cancellation', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, { cancel: true, value: r.module.defaultNotice() });
  assert.match(html, /إزاي العملاء يعرفوا إن اللايف اتلغى/);
  assert.match(html, /بلّغ المحاضر إن اللايف اتلغى/);
  assert.doesNotMatch(html, /قبل اللايف بساعتين/);
  assert.deepEqual(r.module.noticeBody(r.module.defaultNotice(), { cancel: true }), { channels: 'both', lecturer: true });
});

test('before the counts arrive nothing is invented', t => {
  const r = load();
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, { reach: null, loading: true, value: r.module.defaultNotice() });
  assert.match(html, /يوصل … على الموقع/);
  assert.doesNotMatch(html, /undefined|NaN/);
});
