'use strict';
/**
 * Facebook Messenger — the Page inbox.
 *
 * Two things about Messenger shape everything built on it, and getting them
 * wrong produces a feature that looks finished and fails in production:
 *
 * 1. You cannot address a person by phone or email. Messenger only knows a PSID
 *    (page-scoped id) which is issued the first time *they* message the page.
 *    So Messenger is a reply channel, never an outbound prospecting one — there
 *    is no such thing as a Messenger blast to people who have not written in.
 *
 * 2. Outside 24 hours from the customer's last message, a plain text reply is
 *    rejected. Only specific message tags are allowed after that. The window is
 *    tracked here so the UI can say "this conversation has gone cold" rather
 *    than letting an agent type a reply that silently fails.
 *
 * A Page has one inbox, so unlike WhatsApp there is no per-employee Messenger:
 * it is a shared inbox with assignment.
 */
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { createNotification } = require('./notification');
const { upsertThread, recordOnThread } = require('./inboxThreads');
const logger = require('./logger');
const { isPlaceholderName, fillSocialName } = require('./socialProfile');

/**
 * Instagram Direct rides the same Messenger Platform: the same webhook (object
 * 'instagram' instead of 'page'), the same send endpoint and the page's own
 * token, an Instagram-scoped id in place of the PSID. What differs is only
 * where the id and the reply window live on the lead and how the timeline
 * labels the message.
 */
const PLATFORM = {
  messenger: {
    idColumn: 'messenger_psid', windowColumn: 'messenger_last_inbound_at', type: 'MESSENGER',
    idPrefix: 'msgr:', source: 'messenger_inbound', visitor: 'زائر ماسنجر',
    newTitle: '🆕 زائر جديد كلّمنا على الماسنجر', title: 'رسالة ماسنجر جديدة', empty: '(رسالة ماسنجر بدون نص)',
  },
  instagram: {
    idColumn: 'instagram_id', windowColumn: 'instagram_last_inbound_at', type: 'INSTAGRAM',
    idPrefix: 'ig:', source: 'instagram_inbound', visitor: 'زائر انستجرام',
    newTitle: '🆕 زائر جديد كلّمنا على الانستجرام', title: 'رسالة انستجرام جديدة', empty: '(رسالة انستجرام بدون نص)',
  },
};

const { GRAPH } = require('./metaGraph');
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * @param {string} psid       page-scoped recipient id
 * @param {object} credentials { pageAccessToken, pageId }
 */
// Meta's «another app is controlling this thread now»: its own AI agent on the Page (Business AI), or another app, holds the conversation (30 Nov 2026).
const HELD_BY_ANOTHER_APP = 2018300;
const isHeldByAnotherApp = data => data?.error?.code === 10 && data.error.error_subcode === HELD_BY_ANOTHER_APP;

/** A person answers now: the conversation is taken from whatever app holds it. Meta allows it to the Page's default app (Conversation routing) only. */
async function takeThreadControl(psid, token) {
  try {
    const response = await fetch(`${GRAPH}/me/take_thread_control?access_token=${encodeURIComponent(token)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: psid }, metadata: 'a member of staff answers' }),
      signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 8000)),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.success) return true;
    logger.warn('[Messenger] the conversation was not handed over', { code: data?.error?.code, message: String(data?.error?.message || '').slice(0, 160) });
  } catch (error) { logger.warn('[Messenger] the conversation was not handed over', { message: error.message }); }
  return false;
}

// A send that ended with no answer from Meta may have arrived: it is told as that, never sent again by itself (1 Dec 2026).
const NEVER_LEFT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * One send to the page's customer, whatever it carries (a text, a file): refused because another app holds the conversation, it is taken and
 * sent once more — for a person's reply only: what the system sends by itself (`automatic`: the bot, the queue) never takes a conversation. Every Messenger and Instagram send goes through here (1 Dec 2026: the files did not).
 */
async function sendTakingThread(psid, credentials, post, { automatic = false } = {}) {
  try {
    const first = await post();
    if (first.ok || automatic || !isHeldByAnotherApp(first.reason)) return first;
    if (!await takeThreadControl(psid, credentials?.pageAccessToken || credentials?.accessToken)) return first;
    return await post();
  } catch (error) {
    logger.warn('[Messenger] no answer to a send', { message: error.message, code: error.cause?.code });
    return { ok: false, provider: 'messenger', reason: NEVER_LEFT.has(error.cause?.code || error.code) ? 'meta_unreachable' : 'delivery_unknown' };
  }
}

const sendMessengerMessage = (psid, text, credentials = {}, options = {}) =>
  sendTakingThread(psid, credentials, () => postMessengerMessage(psid, text, credentials, options), options);

/** Why a send did not go, in Arabic, whichever of the two kinds the reason is: one of ours (a word) or Meta's answer (a body). */
const SEND_REASONS = {
  delivery_unknown: 'ميتا ما ردتش في الوقت — الرسالة ممكن تكون وصلت. بص على المحادثة في فيسبوك أو انستجرام قبل ما تبعتها تاني',
  meta_unreachable: 'مفيش اتصال بميتا دلوقتي — الرسالة ما اتبعتتش، جرّب كمان شوية',
};
const explainSendFailure = (reason, options) => (typeof reason === 'string' ? SEND_REASONS[reason] : explainMetaError(reason, options)) || null;

async function postMessengerMessage(psid, text, credentials = {}, { humanAgent = false } = {}) {
  const token = credentials.pageAccessToken || credentials.accessToken;
  if (!token) return { ok: false, provider: 'messenger', reason: 'not_configured' };
  if (!psid) return { ok: false, provider: 'messenger', reason: 'invalid_recipient' };

  const response = await fetch(`${GRAPH}/me/messages?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: psid },
      // RESPONSE is the only type valid inside the 24h window without a tag. After it, up to 7 days from the customer's last message, a person's
      // reply goes as MESSAGE_TAG / HUMAN_AGENT (the «Human Agent» feature of the Meta app).
      ...(humanAgent ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' } : { messaging_type: 'RESPONSE' }),
      message: { text: String(text || '').slice(0, 2000) },
    }),
    signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 8000)),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    logger.warn('[Messenger] send failed', data);
    return { ok: false, provider: 'messenger', reason: data };
  }
  return { ok: true, provider: 'messenger', idMessage: data.message_id };
}

/**
 * What Meta's refusal of a send means to the person who typed the reply, in Arabic, with Meta's own words after it. A bare «لم يتم الإرسال» left
 * the rep and the owner guessing between a closed window, a missing permission, an expired token and a wrong id — each has a different fix.
 * @param {any} reason  the body Graph answered with ({ error: { code, error_subcode, message } })
 */
function explainMetaError(reason, { humanAgent = false } = {}) {
  const error = reason?.error;
  if (!error) return null;
  const { code, error_subcode: sub } = error;
  const theirs = `(رد ميتا: ${String(error.message || '').slice(0, 200)}${code ? ` — كود ${code}${sub ? `/${sub}` : ''}` : ''})`;
  let ours;
  if (code === 190 || code === 102) ours = 'التوكن بتاع الصفحة انتهى أو اتلغى — جدّده من «قنوات المراسلة ← تعديل»';
  else if (code === 10 && sub === 2018278) ours = humanAgent
    ? 'عدّى 7 أيام على آخر رسالة من العميل، فميتا مش هتقبل رد'
    : 'عدّى 24 ساعة على آخر رسالة من العميل';
  else if (isHeldByAnotherApp(reason)) ours = 'المحادثة ماسكها تطبيق تاني على الصفحة (غالباً وكيل ميتا الذكي اللي بيرد أوتوماتيك) — من Meta Business Suite: اقفل الرد بالذكاء الاصطناعي أو خلّي «توجيه المحادثات» على السيستم';
  // Seen on production from 27 Nov 2026: code 10 with no subcode, in Meta's words the permission itself. No setting of ours changes it.
  else if (/admins, developers or testers|pages_messaging permission is reviewed/i.test(String(error.message || ''))) ours = 'ميتا لسه ما وافقتش للتطبيق على صلاحية الرسايل (pages_messaging): لحد ما تتراجع والتطبيق يبقى Live، الرد مسموح لأصحاب التطبيق والمطورين والمختبرين بس. دي خطوة عند ميتا مش عطل في السيستم — رد من Meta Business Suite وبلّغ الإدارة';
  else if (code === 10 || code === 200 || code === 299) ours = humanAgent
    ? 'ميتا رفضت الرد بعد 24 ساعة: ميزة Human Agent لازم تتفعّل للتطبيق من App Review (صلاحية pages_messaging)'
    : 'التطبيق ملوش صلاحية الرد (pages_messaging) — أو لسه في وضع Development والعميل مش من أصحاب التطبيق';
  else if (code === 551) ours = 'العميل مش متاح للرسايل — بلّغ عن الصفحة أو مسح المحادثة';
  else if (code === 100 || code === 2018001) ours = 'الـID بتاع العميل مش تابع للصفحة اللي التوكن بتاعها — اتأكد إن القناة هي صفحة الماسنجر/الانستجرام نفسها';
  else if (code === 4 || code === 17 || code === 613 || code === 32) ours = 'ميتا حدّت عدد الرسايل مؤقتاً — استنى شوية وجرّب';
  else ours = 'ميتا رفضت الرسالة';
  return `${ours} ${theirs}`;
}

/**
 * Prove the page credentials work, without messaging anybody.
 *
 * WhatsApp channels verify themselves by sending a test message. Messenger
 * cannot: it has no addressable recipient until someone writes in first. So
 * without this a Messenger channel could never leave 'pending' — and since
 * sending requires 'connected', it could never send at all. Asking Graph who
 * the token belongs to is the honest equivalent.
 *
 * @returns {Promise<{ok: boolean, pageName?: string, pageId?: string, reason?: any}>}
 */
async function verifyMessengerCredentials(credentials = {}) {
  const token = credentials.pageAccessToken || credentials.accessToken;
  if (!token) return { ok: false, reason: 'not_configured' };
  try {
    const response = await fetch(
      `${GRAPH}/me?fields=id,name&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 8000)) }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.id) {
      logger.warn('[Messenger] credential check failed', data);
      return { ok: false, reason: data?.error?.message || data };
    }
    // A user token would also answer here, so confirm the configured page is the
    // one the token actually belongs to — otherwise replies would silently go
    // out from a different page.
    if (credentials.pageId && String(credentials.pageId) !== String(data.id)) {
      // 12 Nov 2026: the owner pasted the business (system user) token he uses for WhatsApp, and the channel just read «التوكن ده مش بتاع الصفحة المحددة».
      // Such a token can hand over the page's own token when the page is one of its assets: ask for it, and use and keep that one.
      const page = await pageTokenFrom(credentials.pageId, token);
      if (!page.ok) return { ok: false, reason: page.reason };
      const subscribed = await subscribePageToApp(credentials.pageId, page.token);
      return {
        ok: true, pageId: String(credentials.pageId), pageName: page.name, correctedPageToken: page.token,
        subscribed: subscribed.ok, subscribedFields: subscribed.fields || null, subscribeError: subscribed.reason || null,
      };
    }
    const subscription = await subscribePageToApp(data.id, token);
    return {
      ok: true, pageId: data.id, pageName: data.name,
      subscribed: subscription.ok, subscribedFields: subscription.fields || null, subscribeError: subscription.reason || null,
    };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

/** The page's own access token, asked for with a token that manages the page (a business system user's, or the admin's own). */
async function pageTokenFrom(pageId, token) {
  const steps = 'في Meta Business Settings ← System users: ضيف الصفحة كأصل (Add assets ← Pages) بصلاحية كاملة، وولّد التوكن بصلاحيات pages_messaging و pages_manage_metadata و pages_read_engagement';
  try {
    const response = await fetch(
      `${GRAPH}/${encodeURIComponent(pageId)}?fields=access_token,name&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 8000)) }
    );
    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.access_token) return { ok: true, token: data.access_token, name: data.name };
    if (!response.ok && /timeout|abort/i.test(String(data?.error?.message || ''))) return { ok: false, reason: data.error.message };
    return { ok: false, reason: `التوكن ده مش توكن الصفحة، ومش مسموح له يجيب توكنها. ${steps}. (رد فيسبوك: ${data?.error?.message || `HTTP ${response.status}`})` };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

/**
 * Subscribe the page to the app, so Meta sends its messages (and its Lead Ads)
 * to the webhook. Connecting checked the token and stopped there: the Messenger
 * channel connected on 7 Oct 2026 read «متصل» and not one message reached the
 * system — a page sends nothing to an app it is not subscribed to. leadgen
 * needs a permission a page token may not carry, so messages alone are asked
 * for when the fuller request is refused.
 */
async function subscribePageToApp(pageId, token) {
  let reason = null;
  // standby: a page whose Meta inbox is the primary receiver delivers its messages under it (extractMessengerMessages reads both).
  // message_echoes: the page's own replies, typed in Meta's inbox, come back so the conversation here shows them (recordMessengerEcho).
  for (const fields of ['messages,message_echoes,messaging_postbacks,standby,messaging_handovers,leadgen', 'messages,messaging_postbacks,standby', 'messages,messaging_postbacks']) {
    try {
      const response = await fetch(`${GRAPH}/${encodeURIComponent(pageId)}/subscribed_apps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ subscribed_fields: fields, access_token: token }).toString(),
        signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 8000)),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.success) return { ok: true, fields };
      reason = data?.error?.message || `HTTP ${response.status}`;
    } catch (error) {
      reason = error.message;
    }
  }
  logger.warn('[Messenger] page subscription failed', { pageId, reason });
  return { ok: false, reason };
}

/**
 * Is this conversation still repliable with plain text?
 * @param {Date|string|null} lastInboundAt
 */
function isWithinReplyWindow(lastInboundAt) {
  if (!lastInboundAt) return false;
  const at = new Date(lastInboundAt).getTime();
  return Number.isFinite(at) && Date.now() - at < REPLY_WINDOW_MS;
}

/** What a verified post that yielded no message carried — its shape, never its text — so a dropped kind shows in the log. */
function describeMessengerPayload(payload) {
  return {
    object: payload?.object || null,
    entries: (payload?.entry || []).map(entry => ({
      keys: Object.keys(entry || {}).filter(key => !['id', 'time'].includes(key)),
      events: [...(entry?.messaging || []), ...(entry?.standby || [])].map(event => Object.keys(event || {}).filter(key => !['sender', 'recipient', 'timestamp'].includes(key))
        .concat(event?.message?.is_echo ? ['echo'] : [])),
      fields: (entry?.changes || []).map(change => change?.field),
    })),
  };
}

/** Messenger (or Instagram) webhook body → the messages in it. */
function extractMessengerMessages(payload) {
  const platform = payload?.object === 'page' ? 'messenger' : payload?.object === 'instagram' ? 'instagram' : null;
  if (!platform) return [];
  // A page whose Meta inbox (Business Suite) is the primary receiver gets its messages under `standby`, not `messaging`
  // (26 Nov 2026: the first Messenger posts arrived signed and verified, and both were dropped as empty). Both are read.
  return (payload.entry || []).flatMap(entry =>
    [...(entry.messaging || []), ...(entry.standby || [])]
      // Echoes are the page's own outbound messages coming back; recording them
      // would duplicate every reply an agent sends.
      .filter(event => event.message && !event.message.is_echo)
      .map(event => ({
        platform,
        // About twenty messages a day were dropped as «incomplete» (4–9 Dec 2026): a message with no mid, or a sender named by user_ref (the site's chat plugin)
        // instead of an id. Kept: the sender and the time stand in for a missing mid, so a repeat of the same post is still one row.
        providerMessageId: event.message.mid || ((event.sender?.id || event.sender?.user_ref) && event.timestamp ? `${event.sender?.id || event.sender?.user_ref}-${event.timestamp}` : null),
        psid: event.sender?.id || event.sender?.user_ref,
        // What a dropped message looked like, never what it said (routes/messenger-webhook.js logs it).
        shape: { mid: Boolean(event.message.mid), sender: Object.keys(event.sender || {}), message: Object.keys(event.message || {}).filter(key => key !== 'text') },
        pageId: entry.id,
        body: event.message.text || ((event.message.attachments || []).length ? '📎 مرفق' : ''),
        // Messenger timestamps are milliseconds; WhatsApp's are seconds.
        timestamp: event.timestamp ? Math.floor(event.timestamp / 1000) : null,
        attachments: (event.message.attachments || []).length,
      }))
  );
}

/**
 * The page's own replies in a webhook body (9 Dec 2026, the owner: «أيوه اعملها»): until the app may send, the team answers in Meta's inbox (Business Suite), and
 * every conversation here stayed «waiting for a reply» — 295 of 296. Meta sends each reply back as an echo (message_echoes, or under standby while Meta's inbox is
 * the primary receiver); the customer is its recipient.
 */
function extractMessengerEchoes(payload) {
  const platform = payload?.object === 'page' ? 'messenger' : payload?.object === 'instagram' ? 'instagram' : null;
  if (!platform) return [];
  return (payload.entry || []).flatMap(entry =>
    [...(entry.messaging || []), ...(entry.standby || [])]
      .filter(event => event.message?.is_echo && event.message.mid && event.recipient?.id)
      .map(event => ({
        platform,
        providerMessageId: event.message.mid,
        psid: event.recipient.id,
        pageId: entry.id,
        body: event.message.text || ((event.message.attachments || []).length ? '📎 مرفق' : ''),
        timestamp: event.timestamp ? Math.floor(event.timestamp / 1000) : null,
      })));
}

/**
 * One echo filed as the page's reply, on the conversation it answers. A reply sent from here is filed by the inbox under the same id, so its echo is a duplicate
 * and nothing more; an echo to someone with no conversation here (a message the page began) is left alone. Nobody is notified: it is the team's own reply.
 */
async function recordMessengerEcho({ tenantId, channelId = null, providerMessageId, psid, body, timestamp, platform = 'messenger' }, db = pool) {
  const p = PLATFORM[platform];
  if (!p || !providerMessageId || !psid) return { recorded: false, reason: 'incomplete' };
  const [[thread]] = await db.query('SELECT id, lead_id, subscriber_id FROM inbox_threads WHERE tenant_id=? AND platform=? AND contact_key=? LIMIT 1',
    [tenantId, platform, String(psid).slice(0, 64)]);
  if (!thread) return { recorded: false, reason: 'no_conversation' };
  const at = timestamp ? new Date(Number(timestamp) * 1000) : new Date();
  const when = Number.isFinite(at.getTime()) ? at : new Date();
  const text = String(body || '').slice(0, 4000).trim() || p.empty;
  const id = uuidv4();
  const [result] = await db.query(
    `INSERT IGNORE INTO communications
       (id, tenant_id, lead_id, subscriber_id, type, direction, provider_message_id, channel_id, thread_id, delivery_status, date, notes, outcome, created_at)
     VALUES (?,?,?,?,?, 'OUT', ?, ?, ?, 'sent', ?, ?, ?, NOW())`,
    [id, tenantId, thread.lead_id || null, thread.subscriber_id || null, p.type, `${p.idPrefix}${providerMessageId}`, channelId, thread.id, when, text,
      JSON.stringify({ psid: String(psid), via: 'meta_inbox' })]);
  if (!result.affectedRows) return { recorded: false, reason: 'duplicate' };
  await recordOnThread(db, { tenantId, threadId: thread.id, direction: 'OUT', text, at: when });
  return { recorded: true, id, threadId: thread.id };
}

/**
 * Turn a first Messenger contact into a lead.
 *
 * Assigned through the same round-robin the public forms and WhatsApp use, so
 * it lands in a queue somebody owns. The PSID is stored as the identity because
 * it is the only one Messenger provides — the name is a placeholder until a rep
 * asks, which is the natural first thing they will do anyway.
 *
 * @returns {Promise<{id, name, assigned_sales_id}|null>}
 */
async function createLeadFromMessenger({ tenantId, psid, text, platform = 'messenger' }, db = pool) {
  const { getNextSalesRep } = require('./leadAssignment');
  const p = PLATFORM[platform];
  const id = uuidv4();
  const name = p.visitor;
  try {
    const rep = await getNextSalesRep(tenantId, db, {
      lead: { source: p.source, courseIds: [] },
    }).catch(() => null);
    // Column names come from PLATFORM above, never from the request.
    const [result] = await db.query(
      `INSERT INTO leads
         (id, tenant_id, name, source, status, notes, ${p.idColumn},
          ${p.windowColumn}, assigned_sales_id, assigned_sales_name, hidden, created_at)
       VALUES (?,?,?,?, 'new', ?, ?, NOW(), ?, ?, 1, NOW())`,
      [id, tenantId, name, p.source, String(text || '').slice(0, 500) || null, psid,
       rep?.id || null, rep?.name || null]
    );
    if (!result.affectedRows) return null;
    logger.info('[messenger] created a lead from a first contact');
    void require('./metaCapi').trackSystemLead({ tenantId, leadId: id, channel: platform === 'instagram' ? 'instagram' : 'messenger' });
    return { id, name, assigned_sales_id: rep?.id || null };
  } catch (error) {
    // uq_leads_tenant_psid: two messages arriving together race here, and the
    // loser should adopt the row the winner made rather than fail.
    logger.warn('[messenger] lead creation failed, re-checking', error.message);
    const [[existing]] = await db.query(
      `SELECT id, name, assigned_sales_id FROM leads
        WHERE tenant_id=? AND ${p.idColumn}=? LIMIT 1`,
      [tenantId, psid]
    );
    return existing || null;
  }
}

/**
 * Record an inbound Messenger message against a lead or subscriber.
 *
 * A first contact creates the lead, so the conversation always has a CRM record
 * to hang from and always appears in someone's pipeline. The PSID is the link:
 * every later message on it lands on the same lead automatically, and a human
 * can merge it into an existing customer from the inbox once they know who it
 * is.
 */
// `quiet`: a message read back from the page's history (lib/pageAudience.js) —
// filed the same way, but nobody is notified and the bot does not answer it.
async function recordInboundMessenger({ tenantId, channelId, providerMessageId, psid, body, timestamp, platform = 'messenger', quiet = false }, db = pool) {
  if (!providerMessageId || !psid) return { recorded: false, reason: 'incomplete' };
  const p = PLATFORM[platform];
  if (!p) return { recorded: false, reason: 'unknown_platform' };
  const text = String(body || '').slice(0, 4000).trim();

  // A card merged into another (lib/leadMerge.js) keeps its PSID: the conversation goes on with the card it was merged into, never the closed one.
  let [[lead]] = await db.query(
    `SELECT COALESCE(merged.id, l.id) AS id, COALESCE(merged.name, l.name) AS name, COALESCE(merged.assigned_sales_id, l.assigned_sales_id) AS assigned_sales_id
       FROM leads l LEFT JOIN leads merged ON merged.tenant_id = l.tenant_id AND merged.id = l.merged_into_lead_id
      WHERE l.tenant_id=? AND l.${p.idColumn}=? LIMIT 1`,
    [tenantId, psid]
  );

  // Someone writing to the page is a lead, exactly as on WhatsApp. Until this
  // existed, a Messenger conversation had no CRM record at all: the message was
  // stored with lead_id NULL, so it never appeared on anyone's pipeline and the
  // rep had nothing to follow up.
  //
  // Unlike WhatsApp there is no phone to store — Messenger only ever gives a
  // page-scoped id — so the PSID is the identity, and the reply goes back
  // through the same conversation.
  let isNewLead = false;
  if (!lead) {
    lead = await createLeadFromMessenger({ tenantId, psid, text, platform }, db);
    isNewLead = Boolean(lead);
  }

  const id = uuidv4();
  const at = timestamp ? new Date(Number(timestamp) * 1000) : new Date();
  const when = Number.isFinite(at.getTime()) ? at : new Date();

  const [result] = await db.query(
    `INSERT IGNORE INTO communications
       (id, tenant_id, lead_id, type, direction, provider_message_id, channel_id,
        date, notes, outcome, staff_id, created_at)
     VALUES (?,?,?,?, 'IN', ?, ?, ?, ?, ?, ?, NOW())`,
    [
      id, tenantId, lead?.id || null, p.type,
      `${p.idPrefix}${providerMessageId}`, channelId || null, when,
      text || p.empty,
      // The PSID is kept on the row itself so messages that arrived before
      // anyone knew who this was can be adopted onto the lead the moment a
      // human makes the link. Without it those messages stay orphaned forever.
      JSON.stringify({ psid: String(psid) }),
      lead?.assigned_sales_id || null,
    ]
  );
  if (!result.affectedRows) return { recorded: false, reason: 'duplicate' };

  // The reply window starts at the customer's last message.
  if (lead?.id) {
    await db.query(`UPDATE leads SET ${p.windowColumn}=?, updated_at=updated_at WHERE tenant_id=? AND id=?`,
      [when, tenantId, lead.id]).catch(() => {});
  }

  let owner = lead?.assigned_sales_id || null;
  let threadId = null;
  try {
    const thread = await upsertThread(db, {
      tenantId, platform, contactKey: psid, channelId: channelId || null,
      leadId: lead?.id || null, contactName: isPlaceholderName(lead?.name) ? null : lead.name, ownerStaffId: lead?.assigned_sales_id || null,
    });
    await recordOnThread(db, { tenantId, threadId: thread.id, communicationId: id, direction: 'IN', text, at: when });
    owner = thread.assigned_staff_id || owner;
    threadId = thread.id;
    // A number the customer wrote that is somebody's on the system ties the conversation to them.
    if (text) {
      await require('./inboxPhoneLink').linkThreadByPhone(db, { tenantId, threadId, texts: [text] })
        .catch(error => logger.warn('[messenger] phone link failed', error.message));
    }
    // The webhook names the sender by an id only; the name is a second call to Meta (lib/socialProfile.js).
    if (!quiet && isPlaceholderName(lead?.name)) {
      const name = await fillSocialName(db, { tenantId, platform, contactKey: psid, channelId: channelId || null, leadId: lead?.id || null });
      if (name && lead) lead.name = name;
    }
  } catch (error) {
    logger.warn('[messenger] team inbox update failed', error.message);
  }

  // A number written in the chat goes on the lead, so WhatsApp can reach them.
  if (lead?.id && !quiet) {
    await require('./pageAudience').capturePhone(db, { tenantId, leadId: lead.id, text })
      .catch(error => logger.warn('[messenger] phone capture failed', error.message));
  }

  if (!quiet) {
    const title = isNewLead ? p.newTitle : p.title;
    const message = `${lead?.name || 'زائر'}: ${text.slice(0, 120) || 'رسالة'}`;
    const data = { leadId: lead?.id || null, psid, communicationId: id };
    // With no owner, to the people who triage unlinked conversations — not a broadcast (lib/inboxAccess.js).
    if (owner) await createNotification(platform, title, message, data, tenantId, owner);
    else {
      await require('./inboxAccess').notifyInbox({ type: platform, title, message, data, tenantId, thread: { leadId: lead?.id || null } }, db)
        .catch(error => logger.warn('[messenger] notice failed', error.message));
    }
  }

  // The inbox bot answers a few seconds later when it is on (lib/inboxBot.js).
  // Required here, not at the top: inboxBot requires this file to send.
  if (threadId && !quiet) require('./inboxBot').scheduleBotReply({ tenantId, threadId, inboundAt: when });

  return { recorded: true, id, leadId: lead?.id || null, matched: Boolean(lead), createdLead: isNewLead };
}

module.exports = {
  describeMessengerPayload,
  extractMessengerEchoes,
  recordMessengerEcho,
  PLATFORM,
  REPLY_WINDOW_MS,
  verifyMessengerCredentials,
  subscribePageToApp,
  sendMessengerMessage,
  sendTakingThread,
  explainMetaError,
  explainSendFailure,
  isWithinReplyWindow,
  extractMessengerMessages,
  recordInboundMessenger,
};
