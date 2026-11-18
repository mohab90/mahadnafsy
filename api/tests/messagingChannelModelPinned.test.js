'use strict';
/**
 * «قنوات المراسلة» (messaging/MessagingChannelsPanel.tsx) was 631 lines: the drafts, the credentials of each provider, the patch of an edit, the six actions, the
 * row, the add form and the receiving health in one component. The rules are a model (messaging/channels/channelModel.ts); the row and the add form are components.
 * What is run here is what must not go wrong with a secret: a key is never sealed without its instance, a blank box never clears a saved value, and nothing is
 * created with an empty credential.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

const DIR = 'admin/pages/dashboard/tabs/messaging/channels';
const model = bundle(`${DIR}/channelModel.ts`);
const skip = !model && 'admin dependencies are not installed here';

test('a new channel needs its name, then every credential its provider asks for — each provider its own', { skip }, () => {
  const { newChannelRequest, newChannelCredentials, NEW_CHANNEL } = model;
  assert.deepEqual(newChannelRequest({ ...NEW_CHANNEL }), { error: 'اسم القناة مطلوب' });
  assert.deepEqual(newChannelRequest({ ...NEW_CHANNEL, label: '   ' }), { error: 'اسم القناة مطلوب' });
  assert.deepEqual(newChannelRequest({ ...NEW_CHANNEL, label: 'رقم المبيعات' }), { error: 'أكمل بيانات الاتصال' }, 'green-api with no instance and no token');
  assert.deepEqual(newChannelCredentials({ ...NEW_CHANNEL, instanceId: ' 110 ', apiToken: ' tok ' }), { instanceId: '110', apiToken: 'tok' });
  assert.deepEqual(newChannelCredentials({ ...NEW_CHANNEL, provider: 'wapilot', wapilotKey: ' k ', wapilotInstance: ' i ' }), { apiKey: 'k', instance: 'i' });
  assert.deepEqual(newChannelCredentials({ ...NEW_CHANNEL, provider: 'meta', metaPhoneId: ' p ', metaToken: ' t ' }), { metaPhoneId: 'p', metaToken: 't' }, 'the Business Account id is optional for sending');
  assert.deepEqual(newChannelCredentials({ ...NEW_CHANNEL, provider: 'meta', metaPhoneId: 'p', metaToken: 't', metaWabaId: ' w ' }), { metaPhoneId: 'p', metaToken: 't', metaWabaId: 'w' });
  assert.deepEqual(newChannelCredentials({ ...NEW_CHANNEL, kind: 'messenger', pageId: ' 77 ', pageAccessToken: ' x ' }), { pageId: '77', pageAccessToken: 'x' });
  assert.deepEqual(newChannelRequest({ ...NEW_CHANNEL, provider: 'meta', label: 'x', metaPhoneId: 'p' }), { error: 'أكمل بيانات الاتصال' }, 'a token missing');
});

test('a channel is created with trimmed fields; a messenger channel is always the messenger provider; an empty number is left out', { skip }, () => {
  const { newChannelRequest, NEW_CHANNEL } = model;
  const wa = newChannelRequest({ ...NEW_CHANNEL, label: ' رقم المبيعات ', displayNumber: ' 201001112222 ', instanceId: '110', apiToken: 'tok', dailySendLimit: 500, makeDefault: true });
  assert.deepEqual(wa.payload, {
    kind: 'whatsapp', provider: 'green-api', label: 'رقم المبيعات', displayNumber: '201001112222', credentials: { instanceId: '110', apiToken: 'tok' }, dailySendLimit: 500, makeDefault: true,
  });
  const messenger = newChannelRequest({ ...NEW_CHANNEL, kind: 'messenger', provider: 'green-api', label: 'صفحة', pageId: '1', pageAccessToken: 't' });
  assert.equal(messenger.payload.provider, 'messenger', 'the provider the form still shows is not sent for a page');
  assert.equal(messenger.payload.displayNumber, undefined);
});

test('after a channel is added the form forgets every secret and identity, and keeps the desk’s choices', { skip }, () => {
  const { afterAdd, NEW_CHANNEL } = model;
  const next = afterAdd({ ...NEW_CHANNEL, kind: 'messenger', provider: 'meta', label: 'x', displayNumber: '1', instanceId: 'i', apiToken: 't', metaPhoneId: 'p', metaToken: 'm', metaWabaId: 'w', pageId: 'g', pageAccessToken: 'a', wapilotKey: 'k', wapilotInstance: 'n', dailySendLimit: 300, makeDefault: true });
  for (const key of ['label', 'displayNumber', 'instanceId', 'apiToken', 'metaPhoneId', 'metaToken', 'metaWabaId', 'pageId', 'pageAccessToken', 'wapilotKey', 'wapilotInstance']) assert.equal(next[key], '', key);
  assert.deepEqual([next.kind, next.provider, next.dailySendLimit, next.makeDefault], ['messenger', 'meta', 300, true]);
});

test('an edit sends only what changed: a blank box leaves the saved value alone, and a saved identifier typed again is not sent', { skip }, () => {
  const { editRequest, editOf, BLANK_EDIT } = model;
  const meta = { label: 'ميتا', provider: 'meta', kind: 'whatsapp', credentialHints: { metaPhoneId: '555', metaWabaId: '777', secretTail: 'abcd' } };
  assert.deepEqual(editRequest(editOf(meta), meta), { nothing: true }, 'the form as it opens changes nothing');
  assert.deepEqual(editRequest({ ...editOf(meta), metaToken: ' newtoken ' }, meta), { patch: { credentials: { metaToken: 'newtoken' }, mergeCredentials: true } }, 'a new token needs no Phone Number ID typed again');
  assert.deepEqual(editRequest({ ...editOf(meta), metaPhoneId: '556' }, meta).patch.credentials, { metaPhoneId: '556' }, 'the identifier that differs is sent alone');
  assert.deepEqual(editRequest({ ...editOf(meta), label: ' ميتا ' }, meta), { nothing: true }, 'the same label with spaces is no change');
  assert.deepEqual(editRequest({ ...editOf(meta), label: ' الدقي ' }, meta), { patch: { label: 'الدقي' } }, 'a changed label alone carries no credentials and no merge flag');
  assert.equal(editRequest({ ...BLANK_EDIT, metaToken: '   ' }, meta).nothing, true, 'spaces are blank');
});

test('an edit of each provider carries its own credentials only', { skip }, () => {
  const { editRequest, BLANK_EDIT } = model;
  const wapilot = { label: 'و', provider: 'wapilot', kind: 'whatsapp', credentialHints: { instance: 'inst-1' } };
  assert.deepEqual(editRequest({ ...BLANK_EDIT, instance: 'inst-1' }, wapilot), { nothing: true }, 'the saved instance typed back is not a change');
  assert.deepEqual(editRequest({ ...BLANK_EDIT, instance: 'inst-2', apiKey: 'K' }, wapilot).patch.credentials, { instance: 'inst-2', apiKey: 'K' });
  assert.deepEqual(editRequest({ ...BLANK_EDIT, apiKey: 'K' }, wapilot).patch.credentials, { apiKey: 'K' }, 'a new key alone is merged into the saved instance on the server');
  const page = { label: 'ص', provider: 'messenger', kind: 'messenger', credentialHints: { pageId: 'P1' } };
  assert.deepEqual(editRequest({ ...BLANK_EDIT, pageId: 'P2', pageAccessToken: 'T' }, page).patch.credentials, { pageId: 'P2', pageAccessToken: 'T' });
  assert.deepEqual(editRequest({ ...BLANK_EDIT, pageId: 'P1' }, page), { nothing: true });
  const green = { label: 'ج', provider: 'green-api', kind: 'whatsapp', credentialHints: null };
  assert.deepEqual(editRequest({ ...BLANK_EDIT, apiKey: 'K', metaToken: 'M' }, green), { nothing: true }, 'a provider with no editable credentials never gets a secret from another provider’s box');
});

test('a number that cannot be dialled stops the edit, and a good one is sent as typed', { skip }, () => {
  const { editRequest, BLANK_EDIT } = model;
  const channel = { label: 'x', provider: 'green-api', kind: 'whatsapp', credentialHints: null };
  assert.deepEqual(editRequest({ ...BLANK_EDIT, displayNumber: 'abc' }, channel), { error: 'الرقم ده مش صالح للإرسال' });
  assert.deepEqual(editRequest({ ...BLANK_EDIT, displayNumber: ' 01001112222 ' }, channel), { patch: { displayNumber: '01001112222' } });
  const { editSavedMessage } = model;
  assert.equal(editSavedMessage({ label: 'x' }), 'تم حفظ التعديلات');
  assert.equal(editSavedMessage({ credentials: {} }), 'اتحفظ واتفحص مع المزوّد — شوف حالة القناة');
});

test('the form of an edit opens with the saved identifiers and never with a secret', { skip }, () => {
  const { editOf } = model;
  const edit = editOf({ credentialHints: { instance: 'i', metaPhoneId: 'p', metaWabaId: 'w', pageId: 'g', secretTail: 'abcd' } });
  assert.deepEqual([edit.instance, edit.metaPhoneId, edit.metaWabaId, edit.pageId], ['i', 'p', 'w', 'g']);
  assert.deepEqual([edit.apiKey, edit.metaToken, edit.pageAccessToken], ['', '', '']);
  assert.equal(editOf({ credentialHints: null }).instance, '');
});

test('a single Wapilot instance is chosen for the desk, filling the number and the name only where they are empty', { skip }, () => {
  const { onlyInstanceChosen, NEW_CHANNEL } = model;
  const one = [{ uniqueName: 'inst-9', number: '2010', name: 'مبيعات' }];
  assert.deepEqual([onlyInstanceChosen(NEW_CHANNEL, one).wapilotInstance, onlyInstanceChosen(NEW_CHANNEL, one).displayNumber, onlyInstanceChosen(NEW_CHANNEL, one).label], ['inst-9', '2010', 'مبيعات']);
  const typed = onlyInstanceChosen({ ...NEW_CHANNEL, label: 'اسمي', displayNumber: '999' }, one);
  assert.deepEqual([typed.label, typed.displayNumber], ['اسمي', '999'], 'what the desk typed is kept');
  assert.equal(onlyInstanceChosen(NEW_CHANNEL, [...one, { uniqueName: 'b' }]), NEW_CHANNEL, 'two instances: the desk chooses');
  assert.equal(onlyInstanceChosen(NEW_CHANNEL, []), NEW_CHANNEL);
  assert.equal(onlyInstanceChosen(NEW_CHANNEL, [{ uniqueName: 'z', number: null, name: null }]).displayNumber, '');
});

test('the test button: the right words, a number needed only by the provider that sends a message, and a clear on/off line', { skip }, () => {
  const { testOkMessage, canTest, toggleOkMessage, usedPercent, usageTone, splitChannels } = model;
  assert.equal(testOkMessage({ kind: 'messenger', provider: 'messenger' }), 'التوكن سليم — الصفحة متصلة');
  assert.equal(testOkMessage({ kind: 'whatsapp', provider: 'meta' }), 'ميتا أكدت التوكن والرقم — القناة متصلة');
  assert.equal(testOkMessage({ kind: 'whatsapp', provider: 'green-api' }), 'وصلت الرسالة — القناة شغالة');
  assert.equal(canTest({ provider: 'green-api', display_number: '' }), false);
  assert.equal(canTest({ provider: 'green-api', display_number: '2010' }), true);
  assert.equal(canTest({ provider: 'wapilot', display_number: '' }), true, 'Wapilot verifies with the provider: no number needed');
  assert.equal(canTest({ provider: 'meta', display_number: null }), true);
  assert.equal(toggleOkMessage({ is_active: 1 }), 'تم إيقاف القناة');
  assert.equal(toggleOkMessage({ is_active: 0 }), 'تم تفعيل القناة');
  assert.equal(usedPercent({ daily_send_limit: 1000, sent_today: 250 }), 25);
  assert.equal(usedPercent({ daily_send_limit: 1000, sent_today: 5000 }), 100, 'over the limit is full, not 500%');
  assert.equal(usedPercent({ daily_send_limit: 0, sent_today: 40 }), 0, 'no limit is nothing used');
  assert.equal(usedPercent({ daily_send_limit: null, sent_today: 40 }), 0);
  assert.deepEqual([usageTone(60), usageTone(61), usageTone(85), usageTone(86)], ['bg-emerald-500', 'bg-amber-500', 'bg-amber-500', 'bg-red-500']);
  const split = splitChannels([{ id: 'a', owner_staff_id: null }, { id: 'b', owner_staff_id: 's1' }, { id: 'c' }]);
  assert.deepEqual([split.company.map(c => c.id), split.staff.map(c => c.id)], [['a', 'c'], ['b']]);
});

const drawn = (file, name, props) => {
  let r = null;
  try { r = renderAdmin(`${DIR}/${file}`, { automaticJsx: true }); } catch { r = null; }
  if (!r) return null;
  return r.markup(r.React.createElement(r.module[name], props));
};
const noop = () => {};
const channel = (over = {}) => ({
  id: 'ch1', kind: 'whatsapp', provider: 'meta', label: 'رقم الشركة', display_number: '201001112222', is_active: 1, is_default: 0, isConnected: true, status: 'connected',
  daily_send_limit: 1000, sent_today: 920, owner_staff_id: null, credentialHints: { metaPhoneId: '555', secretTail: 'wxyz' }, last_error: null, ...over,
});
const rowProps = (over = {}) => ({ channel: channel(), busy: false, health: null, editing: false, edit: model.BLANK_EDIT, setEdit: noop, onTest: noop, onDefault: noop, onToggle: noop, onToggleEdit: noop, onRemove: noop, onSave: noop, ...over });

test('a channel row shows its state, its saved identifiers with the token masked, the day’s usage in red near the limit, and the actions its kind allows', t => {
  const html = drawn('ChannelRow.tsx', 'ChannelRow', rowProps());
  if (html === null) return t.skip('admin dependencies are not installed here');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const want of ['رقم الشركة', '+201001112222', 'Phone Number ID: 555', 'Token: ••••wxyz', 'متصلة', '920 / 1000', 'تحقّق', 'اجعلها الافتراضية', 'إيقاف', 'تعديل', 'حذف']) assert.ok(text.includes(want), want);
  assert.match(html, /bg-red-500/, '92% of the day’s limit: red');
  assert.doesNotMatch(html, /secret|apiToken/i, 'no secret is drawn');
  const mine = drawn('ChannelRow.tsx', 'ChannelRow', rowProps({ channel: channel({ owner_staff_id: 's1', ownerName: 'منى', is_default: 0 }) }));
  assert.doesNotMatch(mine, /اجعلها الافتراضية/, 'an employee’s own number is never the default');
  const odd = drawn('ChannelRow.tsx', 'ChannelRow', rowProps({ channel: channel({ isConnected: false, status: 'error', is_active: 0, last_error: 'التوكن منتهي', is_default: 1 }) }));
  assert.match(odd, /خطأ/);
  assert.match(odd, /موقوفة/);
  assert.match(odd, /تفعيل/);
  assert.match(odd, /التوكن منتهي/);
  assert.match(odd, /الافتراضية \(أكواد وإشعارات\)/);
  const untested = drawn('ChannelRow.tsx', 'ChannelRow', rowProps({ channel: channel({ isConnected: false, status: 'pending' }) }));
  assert.match(untested, /لم تُختبر/);
});

test('a green-api channel with no number cannot be tested, and says why; an edit form shows only its provider’s boxes', t => {
  const noNumber = drawn('ChannelRow.tsx', 'ChannelRow', rowProps({ channel: channel({ provider: 'green-api', display_number: '', credentialHints: null, daily_send_limit: 0 }) }));
  if (noNumber === null) return t.skip('admin dependencies are not installed here');
  assert.match(noNumber, /title="أضف رقماً للقناة أولاً"/);
  assert.match(noNumber, /<button[^>]*disabled=""[^>]*title="أضف رقماً للقناة أولاً"|<button[^>]*title="أضف رقماً للقناة أولاً"[^>]*disabled=""|disabled=""[^>]*>[^<]*<svg[^>]*>[\s\S]{0,300}اختبار/);
  const editing = drawn('ChannelRow.tsx', 'ChannelRow', rowProps({ editing: true, edit: { ...model.BLANK_EDIT, label: 'رقم الشركة', metaPhoneId: '555' } }));
  assert.match(editing, /value="555"/);
  assert.match(editing, /type="password"/);
  assert.match(editing, /حفظ/);
});
