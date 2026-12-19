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

/**
 * Money is never dated on a day that has not come (12 Nov 2026 for payments; the 18 Dec 2026 accountant test found an expense, a box withdrawal and an
 * incoming transfer dated 2027-12-30 taken as they were). One rule for every money row: { error, code } when `day` (YYYY-MM-DD) is after `today` (Cairo's).
 */
function moneyDateAhead(day, today, what = 'حجز أو دفعة') {
  if (!day || !(String(day).slice(0, 10) > today)) return null;
  return { error: `مينفعش تسجّل ${what} بتاريخ لسه ماجاش. اختار النهارده أو يوم قبله.`, code: what === 'حجز أو دفعة' ? 'PAYMENT_DATE_IN_FUTURE' : 'MONEY_DATE_IN_FUTURE' };
}

/** { error, code } when `day` (YYYY-MM-DD) is outside the window for this request, else null. `today` is Cairo's. `keeps` is the day a correction keeps. */
function paymentDateRefusal(day, { req, today, keeps = null }) {
  const ahead = moneyDateAhead(day, today);
  if (ahead) return ahead;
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

module.exports = { paymentDateRefusal, moneyDateAhead, OPEN_DAYS_BACK, MAX_DAYS_BACK };
