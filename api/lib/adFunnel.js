'use strict';

// «مسار زوار الإعلانات»: our own count of where an ad's visitors stop (table ad_funnel_events, migration 433).
//
// An ad on «مسار علم النفس المتكامل» brought 1000+ visitors and not one registration (22 Nov 2026), and Google Analytics, which an ad blocker or an in-app
// browser can silence, was the only witness. The site sends each step a visitor reaches to POST /api/public/funnel-step (client/lib/funnel.ts); this keeps it.
//
// Privacy: a visit is a random id (cookie mahad_vid, or the one the page kept in its session when cookies are refused). A row holds the address WITHOUT any secret
// key, the campaign parameters, whether a Facebook click id was there, and whether the browser was Facebook's or Instagram's own. It holds no name, phone or
// e-mail; the link to a person is user_id, filled only on the steps that follow a sign-up. lib/dataRetention.js deletes rows older than 90 days.

const crypto = require('crypto');
const { cairoDayBoundsUtc, sqlCairoWall } = require('./dates');

/** The chain a buyer walks, in order; `lead` is the form beside it. */
const STEPS = Object.freeze([
  { key: 'landed', label: 'دخل الصفحة' },
  { key: 'buy_click', label: 'ضغط اشتري' },
  { key: 'login_wall', label: 'شاف طلب تسجيل الدخول' },
  { key: 'signup_start', label: 'بدأ إنشاء حساب' },
  { key: 'signup_done', label: 'أنهى إنشاء الحساب' },
  { key: 'checkout', label: 'وصل صفحة الدفع بالمنتج' },
  { key: 'method', label: 'اختار طريقة الدفع' },
  { key: 'pay_start', label: 'رفع الإيصال أو بدأ الدفع بالكارت' },
  { key: 'paid', label: 'دفع بالكارت' },
  { key: 'lead', label: 'سجّل بياناته في النموذج' },
]);
const STEP_KEYS = new Set(STEPS.map(step => step.key));
// Steps that only a signed-in visitor can reach: the person is linked here and nowhere before.
const SIGNED_IN_STEPS = new Set(['signup_done', 'checkout', 'method', 'pay_start', 'paid']);

const VISIT_ID = /^[a-f0-9]{32}$/;
const COOKIE = 'mahad_vid';
const VISIT_COOKIE_SECONDS = 24 * 60 * 60;
// The keys a personal link carries in its address (client/lib/tracking.ts SECRET_PARAMS): they never reach this table. The campaign parameters are kept in
// their own columns, so they are not repeated in the path either.
const DROPPED_PARAMS = ['t', 'token', 'paymentToken', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid'];

/** 'fb', 'ig' or 'none', from the browser's own name for itself. */
function inAppOf(userAgent) {
  const ua = String(userAgent || '');
  if (/Instagram/i.test(ua)) return 'ig';
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'fb';
  return 'none';
}

/** The page's address as stored: a path with its non-secret parameters, '' when it is not a path of this site. */
function cleanPath(raw) {
  const text = String(raw || '').slice(0, 600);
  if (!/^\/[^/\\]?/.test(text) || /[\u0000-\u001f\u007f]/.test(text)) return ''; // eslint-disable-line no-control-regex
  let url;
  try { url = new URL(text, 'https://x.invalid'); } catch { return ''; }
  DROPPED_PARAMS.forEach(name => url.searchParams.delete(name));
  return `${url.pathname}${url.search}`.slice(0, 300);
}

function visitIdFromCookie(header) {
  for (const part of String(header || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return '';
}

/** The visit this request belongs to: the cookie's id, else the one the page sent, else a new one. */
function visitIdFor(req) {
  const fromCookie = visitIdFromCookie(req?.headers?.cookie);
  if (VISIT_ID.test(fromCookie)) return fromCookie;
  const sent = String(req?.body?.vid || '');
  return VISIT_ID.test(sent) ? sent : crypto.randomBytes(16).toString('hex');
}

function visitCookie(vid, secure) {
  return `${COOKIE}=${vid}; Path=/; Max-Age=${VISIT_COOKIE_SECONDS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** What a request may write, or null when it is not a step of ours. */
function stepFromRequest(req, attribution) {
  const step = String(req?.body?.step || '');
  if (!STEP_KEYS.has(step)) return null;
  return {
    step,
    path: cleanPath(req.body.path),
    source: String(attribution.utm_source || '').slice(0, 100),
    medium: String(attribution.utm_medium || '').slice(0, 100),
    campaign: String(attribution.utm_campaign || '').slice(0, 100),
    fbclid: attribution.fbclid ? 1 : 0,
    inApp: inAppOf(req.headers?.['user-agent']),
  };
}

async function recordStep(db, { tenantId, vid, event, userId }) {
  await db.query(
    `INSERT INTO ad_funnel_events (tenant_id, visit_id, step, page_path, utm_source, utm_medium, utm_campaign, has_fbclid, in_app, user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [String(tenantId).slice(0, 64), vid, event.step, event.path, event.source, event.medium, event.campaign, event.fbclid, event.inApp,
      SIGNED_IN_STEPS.has(event.step) && userId ? String(userId).slice(0, 36) : null]);
}

const MAX_DAYS = 92;
const MAX_CAMPAIGNS = 50;
const countsOf = rows => {
  const counts = Object.fromEntries(STEPS.map(step => [step.key, 0]));
  for (const row of rows) counts[row.step] = Number(row.n);
  return counts;
};

/**
 * The count of distinct visits at each step, counted by the database: all together, per campaign, per day (of one campaign when `campaign` is given) and per
 * browser kind. `from`/`to` are Cairo days.
 */
async function funnelReport(db, { tenantId, from, to, campaign = null }) {
  const [start, end] = cairoDayBoundsUtc(from, to);
  if (Date.parse(`${end.replace(' ', 'T')}Z`) - Date.parse(`${start.replace(' ', 'T')}Z`) > MAX_DAYS * 86_400_000) {
    const error = new Error(`المدة أطول من ${MAX_DAYS} يوم`);
    error.statusCode = 400;
    throw error;
  }
  const range = [tenantId, start, end];
  const day = `DATE_FORMAT(${sqlCairoWall('created_at')}, '%Y-%m-%d')`;
  const [[total], [byCampaignRows], [byDayRows], [byAppRows]] = await Promise.all([
    db.query('SELECT step, COUNT(DISTINCT visit_id) n FROM ad_funnel_events WHERE tenant_id = ? AND created_at >= ? AND created_at < ? GROUP BY step', range),
    db.query('SELECT utm_campaign campaign, step, COUNT(DISTINCT visit_id) n FROM ad_funnel_events WHERE tenant_id = ? AND created_at >= ? AND created_at < ? GROUP BY utm_campaign, step', range),
    db.query(`SELECT ${day} day, step, COUNT(DISTINCT visit_id) n FROM ad_funnel_events WHERE tenant_id = ? AND created_at >= ? AND created_at < ?${campaign === null ? '' : ' AND utm_campaign = ?'} GROUP BY day, step`,
      campaign === null ? range : [...range, campaign]),
    db.query('SELECT in_app, step, COUNT(DISTINCT visit_id) n FROM ad_funnel_events WHERE tenant_id = ? AND created_at >= ? AND created_at < ? GROUP BY in_app, step', range),
  ]);
  const group = (rows, keyOf) => {
    const groups = new Map();
    for (const row of rows) {
      const key = keyOf(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return groups;
  };
  const byCampaign = [...group(byCampaignRows, row => row.campaign)].map(([name, rows]) => ({ campaign: name, counts: countsOf(rows) }))
    .sort((a, b) => b.counts.landed - a.counts.landed || a.campaign.localeCompare(b.campaign)).slice(0, MAX_CAMPAIGNS);
  const byDay = [...group(byDayRows, row => row.day)].map(([name, rows]) => ({ day: name, counts: countsOf(rows) }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
  const byApp = [...group(byAppRows, row => row.in_app)].map(([name, rows]) => ({ inApp: name, counts: countsOf(rows) }));
  return { steps: STEPS, total: countsOf(total), byCampaign, byDay, byApp, campaign };
}

module.exports = { STEPS, STEP_KEYS, COOKIE, inAppOf, cleanPath, visitIdFor, visitCookie, stepFromRequest, recordStep, funnelReport };
