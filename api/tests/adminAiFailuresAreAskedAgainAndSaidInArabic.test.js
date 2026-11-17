'use strict';

// 40 requests to POST /api/admin/ai/generate in 12 days, 12 of them failed on production. The wait was 30 s on the server and 15 s in the page for replies of up to 8,000
// tokens; a provider that answered 503 once was never asked again; a model that spent its allowance thinking answered nothing; and every failure reached the screen in English
// or as a bare «aborted». Now: a short transient failure is asked once more, a timeout and an empty answer are named, and the screen gets a sentence it can act on.
const test = require('node:test');
const assert = require('node:assert/strict');
const { describeAiFailure, generateAdminAi } = require('../lib/adminAi');

const config = key => ({ provider: 'gemini', apiKey: key, model: 'gemini-2.5-flash' });
const ask = { messages: [{ role: 'user', content: 'مرحبا' }] };
const ok = text => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const refuse = (status, message) => new Response(JSON.stringify({ error: { message } }), { status });

test('a provider that answers 503 once is asked again and the second answer is used', async () => {
  let calls = 0;
  const text = await generateAdminAi(config('AIza-busy-key-0001-abcdefghijkl'), ask, async () => (++calls === 1 ? refuse(503, 'The model is overloaded') : ok('أهلاً')));
  assert.equal(text, 'أهلاً');
  assert.equal(calls, 2);
});

test('a provider that keeps answering 503 fails after one more try, with a cause the log can be searched for', async () => {
  let calls = 0;
  await assert.rejects(() => generateAdminAi(config('AIza-busy-key-0002-abcdefghijkl'), ask, async () => { calls += 1; return refuse(503, 'overloaded'); }), error => {
    const failure = describeAiFailure(error);
    assert.equal(failure.cause, 'provider_busy_503');
    assert.match(failure.message, /[؀-ۿ]/);
    return true;
  });
  assert.equal(calls, 2);
});

test('a wait that ran out is named and not asked again', async () => {
  let calls = 0;
  const slow = async () => { calls += 1; throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  await assert.rejects(() => generateAdminAi(config('AIza-slow-key-0003-abcdefghijkl'), ask, slow), error => {
    assert.equal(error.timedOut, true);
    const failure = describeAiFailure(error);
    assert.equal(failure.cause, 'provider_timeout');
    assert.equal(failure.status, 504);
    assert.match(failure.message, /اتأخر/);
    return true;
  });
  assert.equal(calls, 1);
});

test('a connection that never reached the provider is asked once more, then named', async () => {
  let calls = 0;
  await assert.rejects(() => generateAdminAi(config('AIza-down-key-0004-abcdefghijkl'), ask, async () => { calls += 1; throw new TypeError('fetch failed'); }), error => {
    assert.equal(describeAiFailure(error).cause, 'provider_unreachable');
    return true;
  });
  assert.equal(calls, 2);
});

test('an empty answer says why: the allowance spent on thinking, or a refused prompt', async () => {
  const info = {};
  const empty = reason => async () => new Response(JSON.stringify({ candidates: [{ finishReason: reason, content: { parts: [] } }] }), { status: 200 });
  assert.equal(await generateAdminAi(config('AIza-empty-key-0005-abcdefghijkl'), ask, empty('MAX_TOKENS'), info), '');
  assert.equal(info.emptyReason, 'MAX_TOKENS');
  assert.equal(describeAiFailure(null, 'MAX_TOKENS').cause, 'empty_max_tokens');
  assert.equal(describeAiFailure(null, 'SAFETY').cause, 'empty_blocked');
  for (const reason of ['MAX_TOKENS', 'SAFETY', 'EMPTY']) assert.match(describeAiFailure(null, reason).message, /[؀-ۿ]/);
});

test('a missing key or message reads in Arabic, a provider that refuses the key keeps its own reason', () => {
  assert.equal(describeAiFailure(Object.assign(new Error('AI provider is not configured'), { status: 409 })).cause, 'not_configured');
  assert.match(describeAiFailure(Object.assign(new Error('x'), { status: 409 })).message, /[؀-ۿ]/);
  assert.match(describeAiFailure(Object.assign(new Error('x'), { status: 400 })).message, /[؀-ۿ]/);
  const refused = describeAiFailure(Object.assign(new Error('x'), { status: 502, providerStatus: 403, providerMessage: 'API key not valid' }));
  assert.equal(refused.message, null, 'the route writes the provider sentence itself');
  assert.equal(refused.cause, 'provider_refused_403');
});
