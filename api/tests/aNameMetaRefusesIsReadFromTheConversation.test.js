'use strict';
// 29 Nov 2026: Meta refuses the profile lookup to an app not yet reviewed for it; the page's conversation list still names who is in the conversation.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fetchConversationName } = require('../lib/socialProfile');

test('the participant with the person\'s id is the name, never the page itself; a refusal or an empty list is no name', async t => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  let asked = '';
  const answer = (ok, body) => { globalThis.fetch = async url => { asked = String(url); return { ok, json: async () => body }; }; };
  answer(true, { data: [{ participants: { data: [{ id: 'page', name: 'الصفحة' }, { id: 'psid', name: 'منى علي' }] } }] });
  assert.deepEqual(await fetchConversationName('messenger', 'psid', 'page', 'tok'), { name: 'منى علي' });
  assert.match(asked, /\/page\/conversations\?platform=messenger&user_id=psid&fields=participants/);
  answer(true, { data: [{ participants: { data: [{ id: 'page', name: 'الصفحة' }] } }] });
  assert.equal(await fetchConversationName('messenger', 'psid', 'page', 'tok'), null);
  answer(true, { data: [{ participants: { data: [{ id: 'ig', username: 'mona' }] } }] });
  assert.deepEqual(await fetchConversationName('instagram', 'ig', 'page', 'tok'), { name: '@mona' });
  answer(false, { error: { code: 10 } });
  assert.equal(await fetchConversationName('messenger', 'psid', 'page', 'tok'), null);
  assert.equal(await fetchConversationName('messenger', 'psid', null, 'tok'), null);
});
