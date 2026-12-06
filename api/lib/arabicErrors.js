'use strict';

/**
 * Every refusal staff read is in Egyptian Arabic, from one table.
 *
 * 2 Dec 2026 live test: «Staff role is not compatible with the ticket department», «Invalid leave type», «Pending advance not found», «invalid status» … reached
 * the panel as they were written. The routes keep their English (it is what the logs and the tests grep), and this layer says it in Arabic on the way out of
 * /api/admin and /api/staff — one place for the words (arabicErrorTable1-3.js), one writer of the answer. The English rides beside it as `error_en`.
 *
 * Not touched: an answer already in Arabic; a 401 (the sign-in screens read its English); «Permission denied: <key>», which the panel names by the permission's
 * label (admin/lib/api/base.ts arabicRefusal); and a bare code such as `certificate_not_eligible`, which a screen maps itself.
 */

const TABLE = Object.assign({}, require('./arabicErrorTable1'), require('./arabicErrorTable2'), require('./arabicErrorTable3').TABLE);
const { PATTERNS } = require('./arabicErrorTable3');

const HAS_ARABIC = /[؀-ۿ]/;
const FALLBACK = 'الطلب اترفض — راجع البيانات وحاول تاني، ولو اتكرر بلّغ الدعم الفني.';
const SERVER_FALLBACK = 'حصل خطأ في السيرفر — حاول تاني، ولو اتكرر بلّغ الدعم الفني.';
// A refusal for who is asking, not for what was typed (6 Dec 2026, U5): «راجع البيانات» sent people to check a form that was fine.
const FORBIDDEN_FALLBACK = 'العملية أو الصفحة دي مش من صلاحيات حسابك — لو محتاجها اطلبها من المدير.';

/** The Arabic for one English refusal; null when it should be left as it is. */
function arabicError(text, status = 400) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const message = text.trim();
  if (Object.prototype.hasOwnProperty.call(TABLE, message)) return TABLE[message];
  if (HAS_ARABIC.test(message) || /^Permission denied/.test(message) || /^[a-z0-9_]+$/.test(message)) return null;
  for (const [pattern, say] of PATTERNS) {
    const match = pattern.exec(message);
    if (match) return say(match);
  }
  return status >= 500 ? SERVER_FALLBACK : status === 403 ? FORBIDDEN_FALLBACK : FALLBACK;
}

/** Express middleware: a 4xx/5xx JSON answer's `error` (or `message` without one) is said in Arabic. */
function speakArabic(_req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400 && res.statusCode !== 401 && body && typeof body === 'object' && !Array.isArray(body)) {
      const key = typeof body.error === 'string' ? 'error' : typeof body.message === 'string' ? 'message' : null;
      const arabic = key ? arabicError(body[key], res.statusCode) : null;
      if (arabic) return json({ ...body, [key]: arabic, error_en: body[key] });
    }
    return json(body);
  };
  next();
}

module.exports = { TABLE, PATTERNS, arabicError, speakArabic, FALLBACK, FORBIDDEN_FALLBACK };
