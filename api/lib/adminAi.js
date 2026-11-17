'use strict';

const PROVIDERS = new Set(['gemini', 'openai', 'claude']);
const cleanText = (value, max) => String(value || '').trim().slice(0, max);

function sanitizeProviderText(value, max) {
  return cleanText(value, max)
    .replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '[EMAIL]')
    .replace(/\bBearer\s+[a-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-(?:ant-)?|AIza)[a-z0-9_-]{12,}\b/gi, '[API_KEY]')
    .replace(/\bAQ\.[a-z0-9_.-]{20,}/gi, '[API_KEY]')
    .replace(/\beyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\b/gi, '[TOKEN]')
    .replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, match => (
      match.replace(/\D/g, '').length >= 10 ? '[PHONE_OR_ID]' : match
    ));
}

function normalizeRequest(config, payload) {
  const provider = cleanText(config?.provider, 20).toLowerCase();
  const apiKey = cleanText(config?.apiKey, 500);
  const model = cleanText(config?.model, 120);
  if (!PROVIDERS.has(provider) || !apiKey || !/^[a-z0-9._:-]{1,120}$/i.test(model)) {
    throw Object.assign(new Error('AI provider is not configured'), { status: 409 });
  }
  const messages = (Array.isArray(payload?.messages) ? payload.messages : [])
    .slice(-20)
    .map(item => ({
      role: item?.role === 'assistant' ? 'assistant' : 'user',
      content: sanitizeProviderText(item?.content ?? item?.text, 12_000),
    }))
    .filter(item => item.content);
  if (!messages.length) throw Object.assign(new Error('At least one message is required'), { status: 400 });
  return {
    provider, apiKey, model, messages,
    systemPrompt: sanitizeProviderText(payload?.systemPrompt || config?.systemPrompt, 60_000),
    temperature: Math.min(1.5, Math.max(0, Number(config?.temperature) || 0.7)),
    maxTokens: Math.min(8_000, Math.max(100, Number(payload?.maxTokens || config?.maxTokens) || 1_500)),
  };
}

// What the provider said, without anything that could be the key. «AI provider
// request failed (400)» was all anyone ever saw, so a wrong kind of key, a
// retired model and an exhausted quota all looked the same.
function providerMessage(body, apiKey) {
  const raw = body?.error?.message || body?.error?.status || body?.message || '';
  let text = String(raw).slice(0, 300);
  if (apiKey) text = text.split(apiKey).join('[API_KEY]');
  return sanitizeProviderText(text, 300);
}

// A reply of several thousand tokens (lecture notes, a quiz) takes 20-40 s, so the wait for one request is 40 s; the page waits 70 s, and nginx
// answers for a minute (deploy/nginx/mahad-api-multi.conf.example). A request that fails in a moment with an answer worth asking again
// (a 5xx, the connection cut; a 429 is a quota, and waiting a second does not refill it) is asked once more; one that took the whole wait is not, or the page would give up first.
const PROVIDER_TIMEOUT_MS = 40_000;
const TRANSIENT_STATUS = new Set([500, 502, 503, 504]);
const RETRY_ONLY_IF_FASTER_THAN_MS = 10_000;
const RETRY_PAUSE_MS = 1_500;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function providerAttempt(url, options, fetchImpl, apiKey) {
  let response;
  try {
    response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  } catch (error) {
    // The wait ran out, or the connection never reached the provider: no answer to read, and no status to tell them apart by.
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw Object.assign(new Error(timedOut ? 'AI provider did not answer in time' : 'AI provider could not be reached'), {
      status: 502, providerStatus: timedOut ? 'timeout' : 'network', timedOut, providerMessage: '',
    });
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detail = providerMessage(body, apiKey);
    throw Object.assign(new Error(`AI provider request failed (${response.status})${detail ? `: ${detail}` : ''}`), {
      status: 502, providerStatus: response.status, providerMessage: detail,
    });
  }
  return response.json();
}

async function providerJson(url, options, fetchImpl, apiKey = '') {
  const started = Date.now();
  try {
    return await providerAttempt(url, options, fetchImpl, apiKey);
  } catch (error) {
    const transient = TRANSIENT_STATUS.has(error.providerStatus) || error.providerStatus === 'network';
    if (!transient || Date.now() - started > RETRY_ONLY_IF_FASTER_THAN_MS) throw error;
    await sleep(RETRY_PAUSE_MS);
    return providerAttempt(url, options, fetchImpl, apiKey);
  }
}

// Google has two doors for Gemini. A key made in AI Studio («AIza…») opens
// generativelanguage.googleapis.com; a key made in a Google Cloud project for
// Vertex AI express mode («AQ.…») opens aiplatform.googleapis.com, and the
// other door refuses it. The institute's key is the second kind, so every
// request went to the door that refuses it.
const GEMINI_DOORS = {
  vertex: (apiKey, model) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
  studio: (apiKey, model) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
};
// 12 Nov 2026: the owner made a key in AI Studio and it too begins «AQ.» — the prefix no longer says which door a key opens. An «AQ.» key
// is tried at the Vertex door first and, when that door refuses the key itself (401/403: «Agent Platform API has not been used in project…»),
// at the AI Studio door; the door that answered is remembered for the key. Any other key goes to AI Studio only, as before.
const workingGeminiDoor = new Map();
function geminiDoors(apiKey) {
  if (!String(apiKey).startsWith('AQ.')) return ['studio'];
  const remembered = workingGeminiDoor.get(apiKey);
  return remembered ? [remembered, ...['vertex', 'studio'].filter(door => door !== remembered)] : ['vertex', 'studio'];
}
/** The address a key is tried at first. */
const geminiEndpoint = (apiKey, model) => GEMINI_DOORS[geminiDoors(apiKey)[0]](apiKey, model);

// Models Google has retired answer 404; the settings held gemini-1.5-pro. A
// retired or missing model falls through to current ones, and the one that
// answered is remembered for the key.
const RETIRED_GEMINI = /^gemini-(?:1\.0|1\.5|pro$|pro-vision|2\.0|2\.5-(?:flash|pro)-preview)/i;
const GEMINI_CURRENT = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'];
const workingGeminiModel = new Map();

function geminiCandidates(apiKey, model) {
  const remembered = workingGeminiModel.get(`${apiKey}|${model}`);
  const list = [remembered, RETIRED_GEMINI.test(model) ? null : model, ...GEMINI_CURRENT].filter(Boolean);
  return [...new Set(list)];
}

/**
 * One Gemini request, at whichever door and model answers (see above): the provider's raw JSON. `body` is the request object (contents, tools, systemInstruction…);
 * generateAdminAi reads the text out of it, the tool loop (lib/aiToolLoop.js) reads the function calls too.
 */
async function geminiRaw(request, bodyObject, fetchImpl = fetch) {
  const body = JSON.stringify(bodyObject);
  let lastError = null;
  let refusal = null;
  const doors = geminiDoors(request.apiKey);
  for (const door of doors) {
    let refusedHere = false;
    for (const model of geminiCandidates(request.apiKey, request.model)) {
      try {
        const data = await providerJson(GEMINI_DOORS[door](request.apiKey, model), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        }, fetchImpl, request.apiKey);
        workingGeminiModel.set(`${request.apiKey}|${request.model}`, model);
        workingGeminiDoor.set(request.apiKey, door);
        return data;
      } catch (error) {
        lastError = error;
        // A missing model is worth another name. A key this door refuses is worth the other door, when there is one. Anything else — an
        // exhausted quota, a bad request — fails the same way everywhere.
        if (error.providerStatus === 404) continue;
        if ([401, 403].includes(error.providerStatus) && doors.length > 1) { refusedHere = true; refusal = refusal || error; break; }
        throw error;
      }
    }
    if (!refusedHere && lastError) break;
  }
  // Both doors refused the key: the first door's reason is the one the admin can act on (it names the API to switch on).
  throw refusal || lastError;
}

/** The text of one generation. `info` is told why an empty answer was empty (info.emptyReason) when the caller wants to say so. */
async function generateAdminAi(config, payload, fetchImpl = fetch, info = {}) {
  const request = normalizeRequest(config, payload);
  if (request.provider === 'gemini') {
    const contents = request.messages.map(message => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));
    const data = await geminiRaw(request, {
      ...(request.systemPrompt ? { systemInstruction: { parts: [{ text: request.systemPrompt }] } } : {}),
      contents,
      generationConfig: { temperature: request.temperature, maxOutputTokens: request.maxTokens },
    }, fetchImpl);
    const text = cleanText((data?.candidates?.[0]?.content?.parts || []).map(part => part?.text || '').join(''), 100_000);
    // A model that thinks first spends the token allowance on the thinking and answers nothing (finishReason MAX_TOKENS); a refused prompt answers nothing too (SAFETY).
    if (!text) info.emptyReason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'EMPTY';
    return text;
  }
  if (request.provider === 'claude') {
    const data = await providerJson('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': request.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: request.model, system: request.systemPrompt || undefined,
        messages: request.messages, temperature: request.temperature, max_tokens: request.maxTokens,
      }),
    }, fetchImpl, request.apiKey);
    return cleanText(data?.content?.[0]?.text, 100_000);
  }
  const data = await providerJson('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${request.apiKey}` },
    body: JSON.stringify({
      model: request.model,
      messages: [...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []), ...request.messages],
      temperature: request.temperature, max_tokens: request.maxTokens,
    }),
  }, fetchImpl, request.apiKey);
  return cleanText(data?.choices?.[0]?.message?.content, 100_000);
}

/**
 * The AI configuration a feature runs on. The site's assistant has its own
 * («وكيل الذكاء الاصطناعي»), unset on production; with it unset every feature
 * runs on the one the institute did set — one key makes the whole system smart.
 */
function resolveAiConfig(settings = {}, purpose = 'admin') {
  const agent = settings?.aiAgentConfig;
  if (purpose === 'agent' && agent?.enabled && agent.apiKey && agent.model) return agent;
  const admin = settings?.adminAiConfig;
  if (!admin?.apiKey || !admin?.provider) return null;
  // The key and the model, not the admin assistant's own instructions.
  return purpose === 'agent' ? { ...admin, systemPrompt: '' } : admin;
}

/**
 * What to tell the person when a generation failed, and the cause for the server log (the screen gets Arabic; «cause» is what to grep for).
 * 40 requests in 12 days, 12 of them failed on production: the likeliest causes, from the code, are a wait that ran out (the page gave up after 15 s on replies of
 * 5-8 thousand tokens), a provider that answered 429/503, and a model that spent its token allowance thinking and answered nothing.
 */
function describeAiFailure(error, emptyReason = '') {
  const status = Number(error?.status);
  if (error?.timedOut) return { status: 504, cause: 'provider_timeout', message: 'الذكاء الاصطناعي اتأخر في الرد أكتر من اللازم — اطلب نص أقصر أو قسّم الطلب لأجزاء وجرّب تاني' };
  if (error?.providerStatus === 'network') return { status: 502, cause: 'provider_unreachable', message: 'مش قادرين نوصل لمزود الذكاء الاصطناعي دلوقتي — جرّب بعد دقيقة' };
  if (error?.providerStatus === 429) return { status: 429, cause: 'provider_quota', message: 'مزود الذكاء الاصطناعي رفض لأن الحصة أو عدد الطلبات خلص — استنى دقيقة وجرّب تاني' };
  if ([500, 502, 503, 504].includes(error?.providerStatus)) return { status: 502, cause: 'provider_busy_' + error.providerStatus, message: 'مزود الذكاء الاصطناعي مشغول مؤقتًا — جرّب تاني بعد شوية' };
  if (emptyReason) {
    if (emptyReason === 'MAX_TOKENS') return { status: 502, cause: 'empty_max_tokens', message: 'الرد اتقطع قبل ما يتكتب — النموذج خلّص الحد الأقصى من الكلمات في التفكير. اطلب نص أقصر أو كرّر الطلب' };
    if (/SAFETY|BLOCK|PROHIBITED|RECITATION/i.test(emptyReason)) return { status: 502, cause: 'empty_blocked', message: 'مزود الذكاء الاصطناعي رفض يرد على النص ده — غيّر الصياغة وجرّب تاني' };
    return { status: 502, cause: 'empty_' + emptyReason, message: 'مزود الذكاء الاصطناعي رجّع رد فاضي — جرّب تاني' };
  }
  if (status === 409) return { status: 409, cause: 'not_configured', message: 'الذكاء الاصطناعي لسه ما اتظبطش — افتح إعدادات AI وحط المفتاح والموديل' };
  if (status === 400) return { status: 400, cause: 'no_message', message: 'اكتب الطلب الأول وبعدين جرّب' };
  if (error?.providerMessage) return { status: 502, cause: 'provider_refused_' + error.providerStatus, message: null };
  return { status: 502, cause: 'unknown', message: 'تعذر الوصول لمزود الذكاء الاصطناعي' };
}

module.exports = { describeAiFailure, generateAdminAi, geminiEndpoint, geminiRaw, normalizeRequest, providerJson, resolveAiConfig, sanitizeProviderText };
