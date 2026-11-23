'use strict';
// «الإرسال التلقائي» as a list of messages (23 Nov 2026): the old single payment setting reads as the first message unchanged, the message an event
// uses is the enabled one that covers the client's branch (a Dokki/online one before «everybody»), several templates rotate by the event's key and a
// retry lands on the same one, and a switched-off message sends nothing while a trigger with no message keeps the code's own wording.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const auto = require('../lib/autoMessages');

const message = (over = {}) => ({ id: 'm1', name: 'م', trigger: 'live_announce', enabled: true, audience: 'all', sender: 'branch', templates: [{ id: 't', variant: 'main', text: 'نص' }], ...over });
const listOf = (...messages) => auto.sendersOf({ customerServiceChannelId: 'cs', dokkiChannelId: 'dk', messages });

test('the old payment setting is the first message, with its templates and enabled state as they were', () => {
  const old = { customerServiceChannelId: 'cs', dokkiChannelId: 'dk', paymentConfirmed: { enabled: true, template: 'عادية {الاسم}', onlineNewTemplate: 'جديد {الرابط}' } };
  const read = auto.sendersOf(old);
  assert.equal(read.messages.length, 1);
  assert.deepEqual(read.messages[0], {
    id: 'payment-confirmed', name: 'تأكيد دفعة', trigger: 'payment_confirmed', enabled: true, audience: 'all', sender: 'branch',
    templates: [{ id: 'confirmed', variant: 'confirmed', text: 'عادية {الاسم}' }, { id: 'onlineNew', variant: 'onlineNew', text: 'جديد {الرابط}' }],
  });
  // Nothing saved yet: off, with the built-in wording. Saved again in the new shape, it reads the same.
  assert.equal(auto.sendersOf({}).messages[0].enabled, false);
  assert.equal(auto.sendersOf({}).messages[0].templates[0].text, auto.DEFAULT_TEMPLATES.confirmed);
  assert.deepEqual(auto.sendersOf(read), read);
});

test('the built-in payment message stays first and cannot be dropped; an unknown trigger is dropped', () => {
  const read = auto.sendersOf({ messages: [message({ id: 'x', trigger: 'nope' }), message()] });
  assert.deepEqual(read.messages.map(item => item.trigger), ['payment_confirmed', 'live_announce']);
});

test('the message for an event: enabled and covering the branch, a Dokki/online one before «everybody»', () => {
  const senders = listOf(message({ id: 'a', audience: 'all' }), message({ id: 'b', audience: 'dokki' }));
  assert.equal(auto.messageFor(senders, 'live_announce', 'DAQQI').message.id, 'b');
  assert.equal(auto.messageFor(senders, 'live_announce', 'ONLINE_EGYPT').message.id, 'a');
  const dokkiOnly = listOf(message({ audience: 'dokki' }));
  assert.deepEqual(auto.messageFor(dokkiOnly, 'live_announce', 'ONLINE_EGYPT'), { none: true });
  assert.deepEqual(auto.messageFor(listOf(message({ enabled: false })), 'live_announce', 'DAQQI'), { off: true });
});

test('a switched-off message sends nothing; a trigger with no message keeps the code\'s wording and number', () => {
  const off = listOf(message({ enabled: false }));
  assert.deepEqual(auto.composeFor(off, 'live_announce', { branch: 'DAQQI', values: {}, key: 'k', legacy: { message: 'قديم', channelId: 'dk' } }), { skip: true, reason: 'off' });
  const none = listOf();
  assert.deepEqual(auto.composeFor(none, 'live_reminder', { branch: 'DAQQI', values: {}, key: 'k', legacy: { message: 'قديم', channelId: 'dk' } }), { message: 'قديم', channelId: 'dk' });
});

test('the sender is the one the message names, or the client\'s branch\'s', () => {
  const senders = listOf(message({ sender: 'dokki' }));
  assert.equal(auto.composeFor(senders, 'live_announce', { branch: 'ONLINE_EGYPT', values: {}, key: 'k' }).channelId, 'dk');
  assert.equal(auto.channelOf(senders, message({ sender: 'customerService' }), 'DAQQI'), 'cs');
  assert.equal(auto.channelOf(senders, message({ sender: 'branch' }), 'DAQQI'), 'dk');
  assert.equal(auto.channelOf(senders, message({ sender: 'branch' }), 'ONLINE_SAUDI'), 'cs');
});

test('several templates rotate by the event\'s key: every one gets used, and the same key always gets the same one', () => {
  const senders = listOf(message({ templates: [{ id: 'a', variant: 'main', text: 'أ {الاسم}' }, { id: 'b', variant: 'main', text: 'ب {الاسم}' }, { id: 'c', variant: 'main', text: 'ج {الاسم}' }] }));
  const pick = key => auto.composeFor(senders, 'live_announce', { branch: 'DAQQI', values: { 'الاسم': 'منى' }, key }).message;
  const seen = new Set();
  for (let index = 0; index < 60; index += 1) seen.add(pick(`event-${index}`));
  assert.deepEqual([...seen].sort(), ['أ منى', 'ب منى', 'ج منى']);
  assert.equal(pick('event-7'), pick('event-7'));
});

test('a variant with no template of its own falls back to the built-in wording; an unknown placeholder is left as written', () => {
  const senders = listOf(message({ trigger: 'payment_confirmed', templates: [{ id: 'a', variant: 'confirmed', text: 'مرحبا {الاسم} {مجهول}' }] }));
  const chosen = auto.messageFor(senders, 'payment_confirmed', 'DAQQI').message;
  assert.equal(auto.fill(auto.templateOf(chosen, 'payment_confirmed', 'confirmed', 'k'), { 'الاسم': 'س' }), 'مرحبا س {مجهول}');
  assert.equal(auto.templateOf(chosen, 'payment_confirmed', 'onlineNew', 'k'), auto.DEFAULT_TEMPLATES.onlineNew);
});
