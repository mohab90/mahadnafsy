'use strict';

/**
 * The days a payment may be dated on — one rule for a booking, a correction and an instalment.
 *
 * 12 Nov 2026: never dated ahead. 2 Dec 2026 live test: a payment dated 2019-01-01 was taken. Now:
 *   - not after today (Cairo);
 *   - not more than MAX_DAYS_BACK days back for anyone;
 *   - more than OPEN_DAYS_BACK days back only by the owner, an administrator or the accountant.
 * A correction that keeps the payment's own day is not held to it again. Closed periods are refused where they always were (lib/accountingPeriods).
 */

const OPEN_DAYS_BACK = 30;
const MAX_DAYS_BACK = 365;

function daysBetween(fromDay, toDay) {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86400000);
}

function mayBackdateFar(req) {
  if (req?.isSuperAdmin) return true;
  const role = String(req?.staffRecord?.role || '').toUpperCase();
  return role === 'ADMIN' || role === 'ACCOUNTANT';
}

/** { error, code } when `day` (YYYY-MM-DD) is outside the window for this request, else null. `today` is Cairo's. `keeps` is the day a correction keeps. */
function paymentDateRefusal(day, { req, today, keeps = null }) {
  if (day > today) return { error: 'مينفعش تسجّل حجز أو دفعة بتاريخ لسه ماجاش. اختار النهارده أو يوم قبله.', code: 'PAYMENT_DATE_IN_FUTURE' };
  if (keeps && day === keeps) return null;
  const back = daysBetween(day, today);
  if (back > MAX_DAYS_BACK) {
    return { error: `تاريخ الدفعة قديم أوي (${day}) — مينفعش تتسجل دفعة بتاريخ أقدم من سنة. لو فلوس قبل السيستم سجّلها «مدفوع قبل السيستم» من ملف العميل.`, code: 'PAYMENT_DATE_TOO_OLD' };
  }
  if (back > OPEN_DAYS_BACK && !mayBackdateFar(req)) {
    return { error: `الدفعة بتاريخ أقدم من ${OPEN_DAYS_BACK} يوم (${day}) — التاريخ ده بيسجله المحاسب أو الإدارة بس.`, code: 'PAYMENT_DATE_NEEDS_ACCOUNTS' };
  }
  return null;
}

module.exports = { paymentDateRefusal, OPEN_DAYS_BACK, MAX_DAYS_BACK };
