'use strict';
/** «بوت الرد على العملاء» (messaging/InboxBotPanel.tsx): its keyword list, working days and test conversation are pure rules (messaging/bot/inboxBotModel.ts). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/messaging/bot/inboxBotModel.ts');
const skip = !m && 'admin dependencies are not installed here';

test('the keywords box is a list: comma, Arabic comma or new line, blanks dropped', { skip }, () => {
  assert.deepEqual(m.parseKeywords('موظف، ,  مدير\nشكوى,refund'), ['موظف', 'مدير', 'شكوى', 'refund']);
  assert.deepEqual(m.parseKeywords(''), []);
  assert.deepEqual(m.parseKeywords(' ، ,\n '), []);
});

test('a working day is ticked and unticked and the week stays in order without repeats', { skip }, () => {
  assert.deepEqual(m.toggleDay([0, 1, 2], 4), [0, 1, 2, 4]);
  assert.deepEqual(m.toggleDay([0, 4], 1), [0, 1, 4], 'a tick lands in week order');
  assert.deepEqual(m.toggleDay([0, 1, 2], 1), [0, 2]);
  assert.deepEqual(m.toggleDay([], 6), [6]);
  const days = [3]; m.toggleDay(days, 5);
  assert.deepEqual(days, [3], 'the list is not changed in place');
});

test('the test console sends only roles and texts', { skip }, () => {
  assert.deepEqual(m.chatPayload([{ role: 'user', content: 'أهلا' }, { role: 'assistant', content: 'مرحبا', handoff: true }]), [{ role: 'user', content: 'أهلا' }, { role: 'assistant', content: 'مرحبا' }]);
  assert.deepEqual(m.chatPayload([]), []);
});

test('the test console shows the conversation by speaker, marks where the bot hands over, and a first look invites a question', t => {
  const { renderAdmin } = require('./_renderAdmin');
  let r = null;
  try { r = renderAdmin('admin/pages/dashboard/tabs/messaging/bot/BotTestConsole.tsx', { automaticJsx: true }); } catch { r = null; }
  if (!r) return t.skip('admin dependencies are not installed here');
  const draw = props => r.markup(r.React.createElement(r.module.BotTestConsole, { botName: 'مساعد', input: '', onInput() {}, thinking: false, onAsk() {}, onReset() {}, ...props }));
  const empty = draw({ chat: [] });
  assert.match(empty, /سعر دبلومة العلاج المعرفي كام/);
  assert.match(empty, /disabled=""/, 'nothing typed: nothing to send');
  const talk = draw({ chat: [{ role: 'user', content: 'عايز أكلم موظف' }, { role: 'assistant', content: 'هحوّلك', handoff: true }], input: 'تمام' });
  assert.match(talk, /العميل/);
  assert.match(talk, /مساعد/);
  assert.match(talk, /هنا البوت هيقف ويحوّل للفريق/);
  assert.doesNotMatch(talk, /سعر دبلومة العلاج المعرفي/, 'once there is a conversation the hint goes');
  assert.match(draw({ chat: [], thinking: true }), /animate-spin/);
});
