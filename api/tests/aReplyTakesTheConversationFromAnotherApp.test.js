'use strict';
// 30 Nov 2026: Meta's AI agent on the Page held the conversation, so every reply of the staff was refused (10/2018300) and was told as a missing permission.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendMessengerMessage, explainMetaError } = require('../lib/messenger');
const real = global.fetch;
afterEach(() => { global.fetch = real; });
const held = { error: { code: 10, error_subcode: 2018300, message: 'another app is controlling this thread now.' } };
const run = async answers => {
  const calls = [];
  global.fetch = async url => { calls.push(/take_thread_control/.test(url) ? 'take' : 'send'); const [ok, body] = answers[calls.length - 1]; return { ok, json: async () => body }; };
  return { result: await sendMessengerMessage('psid', 'hi', { pageAccessToken: 't' }), calls };
};

test('a conversation another app holds is taken and the reply sent once more', async () => {
  const { result, calls } = await run([[false, held], [true, { success: true }], [true, { message_id: 'm' }]]);
  assert.deepEqual(calls, ['send', 'take', 'send']); assert.equal(result.ok, true);
});
test('not handed over: nothing is sent twice, and the reason names the other app', async () => {
  const { result, calls } = await run([[false, held], [false, { error: { code: 10 } }]]);
  assert.deepEqual(calls, ['send', 'take']); assert.equal(result.ok, false);
  assert.match(explainMetaError(result.reason), /تطبيق تاني/); assert.doesNotMatch(explainMetaError(result.reason), /ملوش صلاحية/);
});
test('an app Meta has not approved is said in those words, inside the window and after it', () => {
  const reason = { error: { code: 10, message: 'Cannot message users who are not admins, developers or testers of the app until pages_messaging permission is reviewed and the app is live.' } };
  for (const humanAgent of [false, true]) {
    const text = explainMetaError(reason, { humanAgent });
    assert.match(text, /ميتا لسه ما وافقتش.*pages_messaging.*Meta Business Suite/); assert.doesNotMatch(text, /تطبيق تاني|Human Agent/);
  }
});
test('a missing permission takes nothing, and a reply that went is not repeated', async () => {
  assert.deepEqual((await run([[false, { error: { code: 10, message: 'x' } }]])).calls, ['send']);
  assert.deepEqual((await run([[true, { message_id: 'm' }]])).calls, ['send']);
});
test('what the system sends by itself never takes a conversation', async () => {
  const calls = [];
  global.fetch = async url => { calls.push(/take_thread_control/.test(url) ? 'take' : 'send'); return { ok: false, json: async () => held }; };
  const result = await sendMessengerMessage('psid', 'hi', { pageAccessToken: 't' }, { automatic: true });
  assert.deepEqual(calls, ['send']); assert.equal(result.ok, false);
});
