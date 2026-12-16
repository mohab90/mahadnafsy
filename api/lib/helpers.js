'use strict';
// ── Input Sanitization ────────────────────────────────────────────────────────
// Strips HTML tags and dangerous characters from user-supplied strings.
// Applied at system boundaries (lead/subscriber saves) to prevent XSS stored in DB.
// Removes markup from text a person typed. It strips HTML — script blocks,
// comments and real tags (`<` followed by a letter, `/`, `!` or `?`) — and
// nothing else. It used to remove every `<...>` span and every `on\w+=`, which
// is not markup: «السعر <500 أو >200» lost the middle of the sentence, and
// «Condition=cash» came out as «Ccash» (the `on…=` inside «Condition=»). Output
// is also encoded where it is displayed, so this is the second layer, not the
// only one, and it does not need to be destructive to be useful.
function sanitize(str, maxLen = 1000) {
  if (!str || typeof str !== 'string') return str;
  return str
    .replace(/<script[\s\S]*?<\/script>/gi, '')   // strip script blocks
    .replace(/<style[\s\S]*?<\/style>/gi, '')     // and style blocks
    .replace(/<!--[\s\S]*?-->/g, '')               // comments
    .replace(/<\/?[a-z!?][^>]*>/gi, '')            // real tags only
    .replace(/javascript:/gi, '')                  // strip javascript: URIs
    .trim()
    .substring(0, maxLen);
}

// ── Input Validation Helpers ──────────────────────────────────────────────────
/**
 * A person's name as it is kept: markup taken out (sanitize), and what is left of an angle bracket with it, spaces collapsed. '' when nothing of a name is left —
 * the caller refuses that. 2 Dec 2026 live test: a lead was added with no name, and one with a <script> in it.
 */
function personName(value, maxLen = 300) {
  if (value == null) return '';
  return String(sanitize(String(value), maxLen) || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

// No direction or zero-width mark inside an address (3 Dec 2026): one pasted from a right-to-left box looks right and matches no login.
const EMAIL_RE = /^[^\s@\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]{1,64}@[^\s@\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]{1,255}\.[^\s@\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]{2,}$/;
const PHONE_RE = /^[+\d\s\-().]{7,20}$/;

// Collapses the three ways an Egyptian number shows up (01xxxxxxxxx, 0020xxxxxxxxxx,
// +20xxxxxxxxxx) to the same bare digits, so phone-based dedup checks actually match
// across formats instead of only catching byte-for-byte identical strings.
function normalizePhone(phone) {
  // Same value as before, now computed in one place — see lib/phoneNumber.js.
  // Note this is the *identity* key, not something you can send a message to;
  // use toDialable for that.
  return require('./phoneNumber').toIdentity(phone);
}
function validate(body, schema) {
  for (const [field, rule] of Object.entries(schema)) {
    const [type, maxStr] = rule.split('|');
    const max = maxStr ? Number(maxStr) : undefined;
    const val = body[field];
    // Text and numbers only: an object passed every check below ('[object
    // Object]' has a length) and failed in MySQL with a 500.
    if (val !== undefined && val !== null && typeof val === 'object') return `${field} must be text`;
    if (type === 'required' || type === 'string') {
      if (!val || typeof val !== 'string' || !val.trim()) return `${field} is required`;
      if (max && val.length > max) return `${field} exceeds max length ${max}`;
    } else if (type === 'email') {
      if (!val || !EMAIL_RE.test(String(val))) return `${field} must be a valid email`;
      if (max && String(val).length > max) return `${field} exceeds max length ${max}`;
    } else if (type === 'phone') {
      if (val && !PHONE_RE.test(String(val))) return `${field} must be a valid phone number`;
    } else if (type === 'number') {
      if (val !== undefined && val !== null && isNaN(Number(val))) return `${field} must be a number`;
      if (max !== undefined && Number(val) > max) return `${field} exceeds max value ${max}`;
    } else if (type === 'optional') {
      if (val !== undefined && val !== null && max && String(val).length > max) return `${field} exceeds max length ${max}`;
    }
  }
  return null; // valid
}

// ── Lead Score Computation ───────────────────────────────────────────────────
// IMPORTANT: Keep this in sync with calcLeadScore() in:
//   admin/pages/dashboard/tabs/LeadsTab.tsx
function calcLeadScoreServer(status, interestLevel, commsArr, nextFollowUpDate, interestedCourseIds, createdAt) {
  const s = (status || 'new').toLowerCase();
  const statusScore = {
    new: 5, contacted: 15, interested: 35, interested_booking: 35, interested_followup: 35,
    postpone_month: 10, no_answer: 8, no_answer_wa: 8, no_answer_nowa: 8,
    wrong_number: 0, with_colleague: 10,
    not_interested: 0, not_interested_hidden: 0,
    closed: 50, converted: 100, lost: 0, other: 2,
  };
  let score = statusScore[s] ?? 0;
  const il = (interestLevel || '').toLowerCase();
  if (il === 'high') score += 30;
  else if (il === 'medium') score += 15;
  else score += 5;
  const comms = Array.isArray(commsArr) ? commsArr : [];
  score += Math.min(comms.length * 5, 25);
  if (nextFollowUpDate) score += 5;
  if ((Array.isArray(interestedCourseIds) ? interestedCourseIds.length : 0) > 0) score += 10;

  // ── Time-based decay (skip terminal states) ──
  if (!require('./leadStatuses').TERMINAL_LEAD_STATUSES.has(s)) {
    const now = Date.now();
    let lastContactMs = null;
    for (const c of comms) {
      if (c.date) {
        const ms = new Date(c.date.slice(0, 10)).getTime();
        if (!isNaN(ms) && (lastContactMs === null || ms > lastContactMs)) lastContactMs = ms;
      }
    }
    if (lastContactMs !== null) {
      const daysSinceContact = Math.floor((now - lastContactMs) / 86400000);
      if (daysSinceContact > 7) score -= Math.min((daysSinceContact - 7) * 2, 30);
    } else if (createdAt) {
      const daysSinceCreated = Math.floor((now - new Date(createdAt).getTime()) / 86400000);
      if (daysSinceCreated > 14) score -= Math.min((daysSinceCreated - 14) * 1, 20);
    }
  }

  return Math.min(Math.max(score, 0), 100);
}

// ── Data helpers ──────────────────────────────────────────────────────────────
function tryJson(str, fallback) {
  // A JSON column comes back parsed from MariaDB 10.11 (an array or an object) and as text elsewhere: both are the answer.
  if (str && typeof str === 'object') return str;
  try { return str ? JSON.parse(str) : fallback; } catch { return fallback; }
}

// parseCrm: like tryJson but also unwraps any nested crm_json key left by old buggy saves.
function parseCrm(str) {
  const raw = tryJson(str, {});
  if (raw && typeof raw.crm_json === 'object' && raw.crm_json !== null) {
    const nested = raw.crm_json;
    delete raw.crm_json;
    return { ...nested, ...raw };
  }
  return raw;
}

// ── Date helpers ──────────────────────────────────────────────────────────────
// A DATETIME column arrives from mysql2 as a JS Date, not a string — only DATE
// columns are stringified (dateStrings: ['DATE']). String(date).slice(0, 10) on
// one of those yields "Wed Jun 17", which is how the Dokki round dates were
// corrupted. Lived in routes/daqqi-rounds.js until a second route needed it;
// shared now so the next caller cannot reinvent the broken version.
function ymd(v) {
  if (!v) return '';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    // Local calendar fields on purpose: the column carries no timezone, so
    // routing through UTC would move a Cairo evening back a day.
    const p2 = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
  }
  return String(v).slice(0, 10);
}

// ── Pagination helpers ────────────────────────────────────────────────────────
// A limit or offset a caller sends can be anything: «-1» or «abc» must never reach SQL (LIMIT -1 is a syntax error, a 500).
// Anything that is not a positive whole number falls back to the default (limit) or 0 (offset).
const parseLimit  = (v, def = 100, max = 1000) => { const n = parseInt(v, 10); return Math.min(n > 0 ? n : def, max); };
const parseOffset = (v)                          => { const n = parseInt(v, 10); return n > 0 ? n : 0; };

/**
 * Answer a failed route, telling a lost database apart from anything else.
 *
 * A dropped connection is not the caller's fault and is worth retrying, so it
 * gets 503; everything else gets 500. The headersSent guard matters where a
 * response has already begun — writing a second one throws over the original
 * error and loses it.
 *
 * This lived as a module-private function in routes/admin/leads.js, and a call
 * to it had been copied into routes/admin/stafflists.js without the function.
 * That line was a ReferenceError waiting for its own error path to run.
 */
/**
 * A save that ran into a UNIQUE key is a refusal, not a broken server: «Duplicate entry … uq_leads_tenant_phone» answered 500 «Internal
 * server error» 22 times between 12 and 25 Oct (the number belonged to a hidden or merged lead the duplicate check does not see) and the desk
 * could not tell what to fix. It is a 409 that names the number, the e-mail or the code.
 */
function duplicateEntryMessage(err) {
  const text = String(err?.sqlMessage || err?.message || '');
  if (/phone/i.test(text)) return 'رقم الهاتف ده مسجل بالفعل في سجل تاني (ممكن يكون ليد مخفي أو متدمج) — دوّر عليه بالرقم قبل ما تضيفه';
  if (/email/i.test(text)) return 'البريد الإلكتروني ده مسجل بالفعل لسجل تاني';
  if (/client_code|code/i.test(text)) return 'الكود ده مستخدم بالفعل';
  return 'فيه سجل بنفس البيانات دي بالفعل';
}

function sendRouteError(res, err) {
  if (res.headersSent) return;
  if (err?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ error: duplicateEntryMessage(err), code: 'DUPLICATE_ENTRY' });
    return;
  }
  // An error the code raised on purpose carries its status: «Lead not found»
  // (404) for a lead merged away while someone had it open, «لا يمكن تعليم
  // الليد كمحوَّل قبل إنشاء العميل» (409). Every one of them reached the desk as
  // «Internal server error» — 13 lead saves on 24 September — so the person
  // could not tell a refused request from a broken server.
  const intended = Number(err?.statusCode);
  if (intended >= 400 && intended < 500) {
    res.status(intended).json({ error: err.message || 'Request refused' });
    return;
  }
  const dbCodes = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_SERVER_LOST']);
  const status = err && dbCodes.has(err.code) ? 503 : 500;
  res.status(status).json({ error: status === 503 ? 'Database unavailable' : 'Internal server error' });
}

/** Log a route's failure under its own message and answer «Internal server error»: the one copy the routes share. */
function failRoute(res, error, message = 'route failed') {
  require('./logger').error(message, error);
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { failRoute, duplicateEntryMessage, ymd, sanitize, personName, validate, EMAIL_RE, PHONE_RE, calcLeadScoreServer, tryJson, parseCrm, parseLimit, parseOffset, normalizePhone, sendRouteError };
