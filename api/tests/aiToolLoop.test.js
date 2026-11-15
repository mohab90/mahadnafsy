'use strict';
// The tool loop (lib/aiToolLoop.js) on the three providers, with the provider faked at the HTTP edge: the model asks for a function, the function runs, its answer goes back to the
// model in that provider's own shape, and the final text comes out with the list of calls. A failing function is an answer the model reads, not a crash; a model that never stops
// calling is stopped at maxSteps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runToolLoop, geminiSchema } = require('../lib/aiToolLoop');

const TOOLS = [{ name: 'find_employee', description: 'دوّر على موظف', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } }];
const ask = [{ role: 'user', content: 'رودينا عملت ايه؟' }];
const reply = body => ({ ok: true, status: 200, json: async () => body });

function fakeProvider(rounds) {
  const seen = [];
  const fetchImpl = async (url, options) => { seen.push({ url, body: JSON.parse(options.body), headers: options.headers }); return reply(rounds.shift()); };
  return { fetchImpl, seen };
}

test('Gemini: a functionCall runs the tool and its functionResponse goes back before the final text', async () => {
  const { fetchImpl, seen } = fakeProvider([
    { candidates: [{ content: { parts: [{ functionCall: { name: 'find_employee', args: { query: 'رودينا' } } }] } }] },
    { candidates: [{ content: { parts: [{ text: 'رودينا حجزت 3' }] } }] },
  ]);
  const ran = [];
  const out = await runToolLoop({ provider: 'gemini', apiKey: 'AIzaTESTKEYTESTKEY1234', model: 'gemini-2.5-flash' }, {
    system: 'sys', messages: ask, tools: TOOLS, runTool: async (name, args) => { ran.push([name, args]); return { employees: [{ staffId: 's1' }] }; }, fetchImpl,
  });
  assert.equal(out.text, 'رودينا حجزت 3');
  assert.deepEqual(ran, [['find_employee', { query: 'رودينا' }]]);
  assert.deepEqual(out.calls, [{ name: 'find_employee', args: { query: 'رودينا' }, ok: true }]);
  assert.equal(seen[0].body.tools[0].functionDeclarations[0].parameters.type, 'OBJECT', 'Gemini schemas are upper-case');
  assert.ok(!('additionalProperties' in seen[0].body.tools[0].functionDeclarations[0].parameters));
  assert.equal(seen[0].body.systemInstruction.parts[0].text, 'sys');
  const last = seen[1].body.contents.at(-1);
  assert.equal(last.role, 'user');
  assert.equal(last.parts[0].functionResponse.name, 'find_employee');
  assert.match(last.parts[0].functionResponse.response.result, /s1/);
});

test('OpenAI: tool_calls run the tool and a tool message answers each call', async () => {
  const { fetchImpl, seen } = fakeProvider([
    { choices: [{ message: { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'find_employee', arguments: '{"query":"رودينا"}' } }] } }] },
    { choices: [{ message: { content: 'خلصت' } }] },
  ]);
  const out = await runToolLoop({ provider: 'openai', apiKey: 'sk-TESTKEYTESTKEYTEST1234', model: 'gpt-4o-mini' }, {
    system: 'sys', messages: ask, tools: TOOLS, runTool: async () => ({ ok: true }), fetchImpl,
  });
  assert.equal(out.text, 'خلصت');
  assert.equal(seen[0].body.tools[0].function.name, 'find_employee');
  assert.equal(seen[0].body.messages[0].role, 'system');
  const tail = seen[1].body.messages.slice(-2);
  assert.equal(tail[0].tool_calls[0].id, 'call_1');
  assert.deepEqual([tail[1].role, tail[1].tool_call_id], ['tool', 'call_1']);
});

test('Claude: tool_use blocks run the tool and a tool_result block answers each', async () => {
  const { fetchImpl, seen } = fakeProvider([
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'هدوّر' }, { type: 'tool_use', id: 'tu_1', name: 'find_employee', input: { query: 'رودينا' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'تمام' }] },
  ]);
  const out = await runToolLoop({ provider: 'claude', apiKey: 'sk-ant-TESTKEYTESTKEYTEST1234', model: 'claude-sonnet-5-5' }, {
    system: 'sys', messages: ask, tools: TOOLS, runTool: async () => ({ ok: true }), fetchImpl,
  });
  assert.equal(out.text, 'تمام');
  assert.equal(seen[0].body.system, 'sys');
  assert.equal(seen[0].body.tools[0].input_schema.type, 'object');
  assert.equal(seen[0].headers['x-api-key'], 'sk-ant-TESTKEYTESTKEYTEST1234');
  const tail = seen[1].body.messages.slice(-1)[0];
  assert.equal(tail.role, 'user');
  assert.deepEqual([tail.content[0].type, tail.content[0].tool_use_id], ['tool_result', 'tu_1']);
});

test('a tool that throws is an answer the model reads; a model that never stops is cut at maxSteps', async () => {
  const forever = () => ({ candidates: [{ content: { parts: [{ functionCall: { name: 'find_employee', args: { query: 'x' } } }] } }] });
  const { fetchImpl, seen } = fakeProvider([forever(), forever(), forever(), forever()]);
  const out = await runToolLoop({ provider: 'gemini', apiKey: 'AIzaTESTKEYTESTKEY1234', model: 'gemini-2.5-flash' }, {
    system: 's', messages: ask, tools: TOOLS, maxSteps: 3, runTool: async () => { throw new Error('boom'); }, fetchImpl,
  });
  assert.equal(seen.length, 3, 'three rounds at most');
  assert.equal(out.calls.length, 2, 'the last round is not run, it is answered');
  assert.deepEqual(out.calls.map(call => call.ok), [false, false]);
  assert.match(seen[1].body.contents.at(-1).parts[0].functionResponse.response.result, /boom/);
});

test('an unconfigured provider or an empty conversation is refused before anything is sent', async () => {
  await assert.rejects(runToolLoop({ provider: 'gemini' }, { system: 's', messages: ask, tools: TOOLS, runTool: async () => ({}) }), error => error.status === 409);
  await assert.rejects(runToolLoop({ provider: 'gemini', apiKey: 'AIzaTESTKEYTESTKEY1234', model: 'gemini-2.5-flash' }, { system: 's', messages: [], tools: TOOLS, runTool: async () => ({}) }), error => error.status === 400);
});

test('geminiSchema upper-cases types all the way down', () => {
  assert.deepEqual(geminiSchema({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'array', items: { type: 'integer' } } } }),
    { type: 'OBJECT', properties: { a: { type: 'STRING' }, b: { type: 'ARRAY', items: { type: 'INTEGER' } } } });
});
