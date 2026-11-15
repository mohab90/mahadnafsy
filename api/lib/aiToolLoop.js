'use strict';

// A model that calls functions, on whichever provider the institute configured (Gemini, OpenAI or Claude — lib/adminAi.js holds the transport and the door/model fallbacks).
//
// The caller gives neutral tools — { name, description, parameters: JSON schema } — and a runTool(name, args) that answers with plain data (or throws). The loop asks the model, runs
// the functions it calls, hands the results back and asks again, up to maxSteps rounds, and returns the text of the last answer with the list of calls that were made. Nothing about the
// tools themselves is known here: what they may read, and for whom, is the caller's (lib/adminAiTools.js, lib/customerAiTools.js).

const { geminiRaw, normalizeRequest, providerJson } = require('./adminAi');

const MAX_RESULT_CHARS = 24_000;
const clip = value => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…[اتقطع — ضيّق البحث]` : text;
};

// Gemini's schemas use upper-case type names and know no additionalProperties.
function geminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties') continue;
    out[key] = key === 'type' && typeof value === 'string' ? value.toUpperCase() : geminiSchema(value);
  }
  return out;
}

async function safeRun(runTool, name, args, calls) {
  let result;
  try { result = await runTool(name, args || {}); } catch (error) { result = { error: error.message || 'tool failed' }; }
  calls.push({ name, args: args || {}, ok: !(result && result.error) });
  return clip(result ?? null);
}

async function askGemini(request, { system, tools, runTool, maxSteps, fetchImpl, calls }) {
  const contents = request.messages.map(message => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }] }));
  for (let step = 0; step < maxSteps; step += 1) {
    const data = await geminiRaw(request, {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations: tools.map(tool => ({ name: tool.name, description: tool.description, parameters: geminiSchema(tool.parameters) })) }],
      generationConfig: { temperature: request.temperature, maxOutputTokens: request.maxTokens },
    }, fetchImpl);
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const asked = parts.filter(part => part.functionCall);
    if (!asked.length || step === maxSteps - 1) return parts.map(part => part.text || '').join('').trim();
    contents.push({ role: 'model', parts });
    const answers = [];
    for (const part of asked) {
      const output = await safeRun(runTool, part.functionCall.name, part.functionCall.args, calls);
      answers.push({ functionResponse: { name: part.functionCall.name, response: { result: output } } });
    }
    contents.push({ role: 'user', parts: answers });
  }
  return '';
}

async function askOpenAi(request, { system, tools, runTool, maxSteps, fetchImpl, calls }) {
  const messages = [{ role: 'system', content: system }, ...request.messages];
  for (let step = 0; step < maxSteps; step += 1) {
    const data = await providerJson('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${request.apiKey}` },
      body: JSON.stringify({
        model: request.model, messages, temperature: request.temperature, max_tokens: request.maxTokens,
        tools: tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
      }),
    }, fetchImpl, request.apiKey);
    const message = data?.choices?.[0]?.message || {};
    const asked = message.tool_calls || [];
    if (!asked.length || step === maxSteps - 1) return String(message.content || '').trim();
    messages.push({ role: 'assistant', content: message.content || null, tool_calls: asked });
    for (const call of asked) {
      let args = {};
      try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
      messages.push({ role: 'tool', tool_call_id: call.id, content: await safeRun(runTool, call.function?.name, args, calls) });
    }
  }
  return '';
}

async function askClaude(request, { system, tools, runTool, maxSteps, fetchImpl, calls }) {
  const messages = request.messages.map(message => ({ role: message.role, content: message.content }));
  for (let step = 0; step < maxSteps; step += 1) {
    const data = await providerJson('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': request.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: request.model, system, messages, temperature: request.temperature, max_tokens: request.maxTokens,
        tools: tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })),
      }),
    }, fetchImpl, request.apiKey);
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const asked = blocks.filter(block => block.type === 'tool_use');
    if (!asked.length || step === maxSteps - 1) return blocks.filter(block => block.type === 'text').map(block => block.text).join('').trim();
    messages.push({ role: 'assistant', content: blocks });
    const results = [];
    for (const block of asked) results.push({ type: 'tool_result', tool_use_id: block.id, content: await safeRun(runTool, block.name, block.input, calls) });
    messages.push({ role: 'user', content: results });
  }
  return '';
}

/**
 * @param {object} config   the institute's AI settings (provider, apiKey, model, temperature, maxTokens)
 * @param {object} input    { system, messages: [{role, content}], tools, runTool, maxSteps = 6, fetchImpl }
 * @returns {Promise<{ text: string, calls: Array<{ name: string, args: object, ok: boolean }> }>}
 */
async function runToolLoop(config, { system, messages, tools, runTool, maxSteps = 6, fetchImpl = fetch }) {
  // The same checks as every other call (a configured provider, a real model, at least one message); the text is not redacted here — the tools' answers are the point.
  const request = normalizeRequest(config, { messages, systemPrompt: '' });
  request.messages = (Array.isArray(messages) ? messages : []).slice(-20)
    .map(item => ({ role: item?.role === 'assistant' ? 'assistant' : 'user', content: String(item?.content ?? '').slice(0, 8_000) }))
    .filter(item => item.content);
  const calls = [];
  const options = { system, tools, runTool, maxSteps, fetchImpl, calls };
  const ask = request.provider === 'gemini' ? askGemini : request.provider === 'claude' ? askClaude : askOpenAi;
  return { text: await ask(request, options), calls };
}

module.exports = { runToolLoop, geminiSchema };
