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
