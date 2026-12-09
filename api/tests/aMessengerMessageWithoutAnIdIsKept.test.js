'use strict';
// About twenty Messenger messages a day were dropped as «incomplete» (4–9 Dec 2026): no mid, or a sender named by user_ref instead of an id.
// They are kept now, a repeat of the same post is still one row, and a message that still cannot be kept is logged by its shape, never its text.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-messenger-incomplete-0123456789-abcdefghij';
const { extractMessengerMessages } = require('../lib/messenger');
const { read } = require('./support/repo');

const page = (...events) => ({ object: 'page', entry: [{ id: 'PAGE1', time: 1, standby: events }] });

test('a message with no mid is kept under its sender and time, the same each time it is posted', () => {
  const event = { sender: { id: 'PSID9' }, recipient: { id: 'PAGE1' }, timestamp: 1796900000000, message: { text: 'عايز اعرف المواعيد' } };
  const [first] = extractMessengerMessages(page(event));
  const [again] = extractMessengerMessages(page(event));
  assert.equal(first.psid, 'PSID9');
  assert.equal(first.providerMessageId, 'PSID9-1796900000000');
  assert.equal(again.providerMessageId, first.providerMessageId);
  assert.deepEqual(first.shape, { mid: false, sender: ['id'], message: [] });
});

test('a sender named by user_ref is kept by it; an ordinary message keeps its mid; echoes still are not inbound', () => {
  const [plugin] = extractMessengerMessages(page({ sender: { user_ref: 'UREF1' }, timestamp: 5, message: { mid: 'm.1', text: 'hi' } }));
  assert.equal(plugin.psid, 'UREF1');
  assert.equal(plugin.providerMessageId, 'm.1');
  assert.equal(extractMessengerMessages(page({ sender: { id: 'PAGE1' }, timestamp: 6, message: { mid: 'm.2', is_echo: true, text: 'رد' } })).length, 0);
});

test('a message still dropped is logged by its shape, and the shape is not handed to the recorder', () => {
  const route = read('api/routes/messenger-webhook.js');
  assert.match(route, /const \{ shape, \.\.\.fields \} = message;/);
  assert.match(route, /reason === 'incomplete' \? \{ shape \}/);
  assert.doesNotMatch(read('api/lib/messenger.js'), /shape: \{[^}]*text: /);
});
