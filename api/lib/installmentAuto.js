'use strict';

// «نظام الأقساط» (9 Dec 2026, the owner): the system sets a client's instalment plan itself the moment the client is booked with money still owed, and collection may edit it.
//
//   what is owed is split into months of 1,000 EGP (the last month takes what is left); a course priced above 8,000 EGP is paid 1,300 a month.
//
// The numbers are the owner's and live in the tenant setting `installment_auto` ({ enabled, monthly, bigMonthly, bigAbove }); these defaults are what he said. The plan is an ordinary
// plan (routes/installments.js makes the same rows), so the plans screen, the overdue list, the reminders and the client file all read it as they read any, and collection edits it
// the way they edit any. It is made once, at the booking: the first money an item takes from a client (an item that ever had a plan, even one since closed, is not planned again).
// The international and Saudi clients (owner, 9 Dec, later the same day): about 300 SAR a month, about 90 USD a month — no rate is guessed, each currency has its own figure, and no second tier.
// Any other currency is scheduled by hand.

const { getTenantSetting } = require('./tenantSettings');
const { createPlan } = require('./installmentEntries');
const { cairoToday, isValidDateOnly } = require('./dates');

const DEFAULTS = Object.freeze({ enabled: true, monthly: 1000, bigMonthly: 1300, bigAbove: 8000, monthlySar: 300, monthlyUsd: 90 });
const CURRENCY_LABEL = { EGP: 'ج.م', SAR: 'ريال', USD: 'دولار' };
const cents = value => Math.round((Number(value) || 0) * 100);
const settingsOf = raw => {
  const stored = raw && typeof raw === 'object' ? raw : {};
  const positive = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
  return { enabled: stored.enabled !== false, monthly: positive(stored.monthly, DEFAULTS.monthly), bigMonthly: positive(stored.bigMonthly, DEFAULTS.bigMonthly), bigAbove: positive(stored.bigAbove, DEFAULTS.bigAbove),
    monthlySar: positive(stored.monthlySar, DEFAULTS.monthlySar), monthlyUsd: positive(stored.monthlyUsd, DEFAULTS.monthlyUsd) };
};

/** The day one month after `day` («YYYY-MM-DD»), kept inside the month: the 31st of January is the 28th (or 29th) of February. */
function monthAfter(day, months = 1) {
  const [year, month, date] = day.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const last = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(date, last)).padStart(2, '0')}`;
}

/** What a client of a course of this price pays each month. */
const monthlyAmountFor = (price, settings = DEFAULTS, currency = 'EGP') => {
  if (currency === 'SAR') return settings.monthlySar;
  if (currency === 'USD') return settings.monthlyUsd;
  return Number(price) > settings.bigAbove ? settings.bigMonthly : settings.monthly;
};

/**
 * The schedule of what is left: months of the monthly amount from one month after `from`, the last month the rest.
 * @returns {{ amount: number, dueDate: string }[]}
 */
function autoSchedule({ remaining, price, from, settings = DEFAULTS, currency = 'EGP' }) {
  const monthly = cents(monthlyAmountFor(price, settings, currency));
  let left = cents(remaining);
  const entries = [];
  while (left > 0) {
    const part = Math.min(monthly, left);
    entries.push({ amount: part / 100, dueDate: monthAfter(from, entries.length + 1) });
    left -= part;
  }
  return entries;
}

/**
 * Makes the plan for an item just booked, inside the caller's transaction. `now` is itemRemaining() after the payment, `before` before it, `payment` the payment ({ day }).
 * Returns the new plan's id, or null when the rule does not apply (nothing left, a currency other than EGP/SAR/USD, the item was not just booked, it has a plan, or the owner switched it off).
 */
async function ensureAutoPlan(db, { tenantId, subscriberId, courseId = null, bundleId = null, before = null, now, payment = null, createdBy = 'النظام' }) {
  if (!now || !(now.remaining > 0.009) || !CURRENCY_LABEL[now.currency] || !(now.agreed > 0)) return null;
  if (before && before.taken > 0) return null;
  const settings = settingsOf(await getTenantSetting('installment_auto', { tenantId, fallback: {}, db }));
  if (!settings.enabled) return null;
  const [[had]] = await db.query(
    'SELECT id FROM installment_plans WHERE tenant_id=? AND subscriber_id=? AND course_id <=> ? AND bundle_id <=> ? LIMIT 1', [tenantId, subscriberId, bundleId ? null : courseId, bundleId || null]);
  if (had) return null;
  const from = payment && isValidDateOnly(payment.day) ? payment.day : cairoToday();
  const entries = autoSchedule({ remaining: now.remaining, price: now.agreed, from, settings, currency: now.currency });
  const monthly = monthlyAmountFor(now.agreed, settings, now.currency);
  return createPlan(db, {
    tenantId, subscriberId, courseId, bundleId, total: now.remaining, currency: now.currency, entries, createdBy,
    notes: `خطة أقساط تلقائية — ${monthly} ${CURRENCY_LABEL[now.currency]} في الشهر (بيعدّلها التحصيل)`,
  });
}

module.exports = { DEFAULTS, settingsOf, monthAfter, monthlyAmountFor, autoSchedule, ensureAutoPlan };
