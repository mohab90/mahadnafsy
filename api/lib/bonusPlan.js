'use strict';

// «نظام المكافآت» (8 Nov 2026) — the rules a month's bonus is worked out by, kept as data (tenant_settings section 'bonus_plan', seeded with the owner's
// numbers by migration 381, edited on the HR screen) and applied here. Nothing in this file is a number of the institute's: every amount, price band
// and target comes from the plan or from the employee's own row.
//
//   booking weight   a course or track counts as more than one booking by its price in EGP (a client paying in another currency at the booking's rate):
//                    the highest band the price reaches. A band says from which price, and whether that price itself is in it («من 4400» / «أكتر من 11000»).
//   booking ladder   the bookings of the month reach a tier («10 حجز ← 1000»); past the tier, each booking adds the amount of the band it falls in
//                    («من 20 لـ30: 140 للحجز»). A rep's first target («أول تارجيت»: 10, 15 or 20) is where the ladder starts for them: below it, nothing.
//                    Half a booking counts half. The ladder is a month's, or (salesPeriod HALF_MONTH, 9 Nov 2026: «التارجيت بيكون كل 15 يوم») each
//                    half month's — the 1st to the 15th and the 16th to the end are two rounds, each on the whole ladder, and the bonus is the two added.
//                    Only the reps': the collectors and the desk stay monthly.
//   collection       a collector's levels («من 50,000: 2%», «من 80,000: 3%» or a fixed amount): the level the month's collected money reaches applies to
//                    the whole of it.

// The rep's two rounds of the month (salesPeriod HALF_MONTH): round 1 is the days before the split day, round 2 from the split day on. The split is the 16th unless the
// owner set another day for that rep and month (a ROUND_SPLIT change, lib/bonusAdjustments.js — 9 Nov 2026: «الفاصل في الشيت هو اللي بيحدد الروند»).
const DEFAULT_SPLIT_DAY = 16;
const DEFAULT_FULL_PAYMENT_EXTRA = [{ min: 0, minIncluded: true, extra: 0.5 }, { min: 9000, minIncluded: false, extra: 1 }];
const MIN_SPLIT_DAY = 2;
const MAX_SPLIT_DAY = 28;
const splitDayOf = value => (Number.isInteger(Number(value)) && Number(value) >= MIN_SPLIT_DAY && Number(value) <= MAX_SPLIT_DAY ? Number(value) : DEFAULT_SPLIT_DAY);
/** 1 or 2: the round a day of the month (a number, or «YYYY-MM-DD») falls in, for a split day. */
function roundOfDay(day, splitDay = DEFAULT_SPLIT_DAY) {
  const number = typeof day === 'string' ? Number(day.slice(8, 10)) : Number(day);
  return number < splitDayOf(splitDay) ? 1 : 2;
}
/** The two rounds' names for a split day and the month's last day: «1–12» and «13–31». */
const roundLabels = (splitDay, lastDay) => [`1–${splitDayOf(splitDay) - 1}`, `${splitDayOf(splitDay)}–${lastDay}`];

const SCHEMES = Object.freeze(['NONE', 'SALES_BOOKINGS', 'COLLECTION', 'COLLECTION_BOOKINGS']);
const num = value => (value === '' || value == null ? NaN : Number(value));
const numOrNull = value => (value === '' || value == null ? null : Number(value));
const cents = value => Math.round(value * 100);
const money = value => cents(value) / 100;

const planError = message => Object.assign(new Error(message), { statusCode: 400, code: 'BONUS_PLAN_INVALID' });

/** The plan as stored, checked and put in order. An empty or missing plan pays nothing. Throws a 400 for a plan that cannot be applied. */
function normalizePlan(raw = {}) {
  const plan = raw && typeof raw === 'object' ? raw : {};
  const bookingWeights = (Array.isArray(plan.bookingWeights) ? plan.bookingWeights : []).map(band => ({
    min: num(band.min), minIncluded: band.minIncluded !== false, weight: num(band.weight),
  }));
  for (const band of bookingWeights) {
    if (!Number.isFinite(band.min) || band.min < 0 || !Number.isFinite(band.weight) || band.weight < 0) throw planError('كل شريحة سعر لازم يكون ليها سعر بداية وعدد حجوزات (أرقام موجبة)');
  }
  bookingWeights.sort((a, b) => a.min - b.min || Number(!a.minIncluded) - Number(!b.minIncluded));
  const bookingLadder = (Array.isArray(plan.bookingLadder) ? plan.bookingLadder : []).map(tier => ({ bookings: num(tier.bookings), amount: num(tier.amount) }));
  for (const tier of bookingLadder) {
    if (!(tier.bookings > 0) || !Number.isFinite(tier.amount) || tier.amount < 0) throw planError('كل تارجيت لازم يكون عدد حجوزات أكبر من صفر ومكافأة (رقم موجب)');
  }
  bookingLadder.sort((a, b) => a.bookings - b.bookings);
  if (new Set(bookingLadder.map(tier => tier.bookings)).size !== bookingLadder.length) throw planError('في تارجيت متكرر بنفس عدد الحجوزات');
  const extraPerBooking = (Array.isArray(plan.extraPerBooking) ? plan.extraPerBooking : []).map(band => ({
    from: num(band.from), to: band.to === '' || band.to == null ? null : num(band.to), amount: num(band.amount),
  }));
  for (const band of extraPerBooking) {
    if (!Number.isFinite(band.from) || band.from < 0 || (band.to !== null && !(band.to > band.from)) || !Number.isFinite(band.amount) || band.amount < 0) {
      throw planError('كل شريحة حجز إضافي لازم يكون ليها من / لحد (أكبر من «من» أو فاضي) ومبلغ للحجز');
    }
  }
  extraPerBooking.sort((a, b) => a.from - b.from);
  // A booking paid in full on its day counts more (10 Dec 2026, the owner: «العميل اللى دفع فلوسه كامله للسيلز بياخد زيادة نص حجز اضافي مكافاه ,, ولو اكتر من 9000
  // جنيه ودفع كاش بياخد 1 حجز اضافي»): the highest band its price reaches adds its extra. The owner's two bands stand until the plan carries its own.
  const fullBands = Array.isArray(plan.fullPaymentExtra) ? plan.fullPaymentExtra : DEFAULT_FULL_PAYMENT_EXTRA;
  const fullPaymentExtra = fullBands.map(band => ({ min: num(band.min), minIncluded: band.minIncluded !== false, extra: num(band.extra) }))
    .filter(band => Number.isFinite(band.min) && band.min >= 0 && Number.isFinite(band.extra) && band.extra >= 0).sort((a, b) => a.min - b.min);
  return { bookingWeights, bookingLadder, extraPerBooking, fullPaymentExtra, courseSalesBonusEnabled: plan.courseSalesBonusEnabled === true,
    salesPeriod: plan.salesPeriod === 'HALF_MONTH' ? 'HALF_MONTH' : 'MONTH' };
}

/** How many bookings a course or track of this price in EGP counts as: the weight of the highest band the price reaches (one when no band says), and, paid in full on
 *  its day, the extra of the highest full-payment band the price reaches. */
function bookingWeight(plan, priceEgp, paidInFull = false) {
  const price = Number(priceEgp) || 0;
  const reaches = band => (band.minIncluded ? price >= band.min : price > band.min);
  let weight = 1;
  for (const band of plan.bookingWeights) if (reaches(band)) weight = band.weight;
  if (paidInFull && price > 0) {
    let extra = 0;
    for (const band of plan.fullPaymentExtra || DEFAULT_FULL_PAYMENT_EXTRA) if (reaches(band)) extra = band.extra;
    weight += extra;
  }
  return Math.round(weight * 100) / 100;
}

/**
 * The booking ladder's bonus for `bookings` (fractions count) when the rep's ladder starts at `firstTarget` (none: the first tier).
 * @returns {{ amount: number, tier: {bookings, amount}|null, extraBookings: number, extraAmount: number, firstTarget: number|null }}
 */
function ladderBonus(plan, bookings, firstTarget = null) {
  const count = Math.max(0, Number(bookings) || 0);
  const start = Number(firstTarget) > 0 ? Number(firstTarget) : null;
  const tiers = plan.bookingLadder.filter(tier => start == null || tier.bookings >= start);
  const reached = [...tiers].reverse().find(tier => count >= tier.bookings) || null;
  if (!reached) return { amount: 0, tier: null, extraBookings: 0, extraAmount: 0, firstTarget: start };
  // Each booking past the tier reached is paid at the band it falls in: from 20 to 30 at 140, past 30 at 200.
  let extraCents = 0;
  for (const band of plan.extraPerBooking) {
    const from = Math.max(band.from, reached.bookings);
    const to = band.to == null ? count : Math.min(band.to, count);
    if (to > from) extraCents += Math.round(cents(band.amount) * (to - from));
  }
  return {
    amount: money((cents(reached.amount) + extraCents) / 100),
    tier: reached, extraBookings: Math.max(0, count - reached.bookings), extraAmount: extraCents / 100, firstTarget: start,
  };
}

/** A collector's levels as stored on their row, checked: [{ from, kind: 'percent'|'fixed', value }] by from. */
function normalizeLevels(raw) {
  let levels = raw;
  if (typeof raw === 'string') { try { levels = JSON.parse(raw); } catch { levels = []; } }
  if (!Array.isArray(levels)) return [];
  const checked = levels.map(level => ({ from: num(level.from), kind: level.kind === 'fixed' ? 'fixed' : 'percent', value: num(level.value) }));
  for (const level of checked) {
    if (!Number.isFinite(level.from) || level.from < 0 || !Number.isFinite(level.value) || level.value < 0 || (level.kind === 'percent' && level.value > 100)) {
      throw planError('كل ليفل تحصيل لازم يكون له «من» (مبلغ) وقيمة: نسبة من 0 لـ100 أو مبلغ ثابت');
    }
  }
  return checked.sort((a, b) => a.from - b.from);
}

/**
 * An employee's bonus scheme as a screen sends it { bonusScheme, bookingFirstTarget, collectionLevels }, checked: the scheme, where a rep's ladder starts (a sales rep needs
 * one) and a collector's levels (a collector needs them). Throws a 400 saying what is missing.
 */
function parseSchemeInput(body) {
  const fail = message => Object.assign(new Error(message), { statusCode: 400 });
  const scheme = String(body.bonusScheme || 'NONE').toUpperCase();
  if (!SCHEMES.includes(scheme)) throw fail('نظام المكافأة لازم يكون: بدون / حجوزات / تحصيل / تحصيل وحجوزات');
  const firstTarget = numOrNull(body.bookingFirstTarget);
  if (firstTarget !== null && !(firstTarget > 0)) throw fail('أول تارجيت لازم يكون عدد حجوزات أكبر من صفر');
  if (scheme === 'SALES_BOOKINGS' && firstTarget === null) throw fail('حدد أول تارجيت للموظف (مثلاً 10 أو 15 أو 20 حجز)');
  const levels = normalizeLevels(body.collectionLevels || []);
  if (scheme.startsWith('COLLECTION') && !levels.length) throw fail('حدد ليفلات التحصيل للموظف (من كام، ونسبة أو مبلغ)');
  return { scheme, firstTarget: scheme === 'SALES_BOOKINGS' ? firstTarget : null, levels: scheme.startsWith('COLLECTION') ? levels : [] };
}

/** The collection bonus: the level the collected EGP reaches, applied to the whole of it. */
function collectionBonus(levels, collectedEgp) {
  const collected = Math.max(0, Number(collectedEgp) || 0);
  const level = [...levels].reverse().find(item => collected >= item.from) || null;
  if (!level) return { amount: 0, level: null, collected };
  const amount = level.kind === 'fixed' ? level.value : money(collected * level.value / 100);
  return { amount: money(amount), level, collected };
}

/** A course's own booking bonus (courses/bundles.booking_bonuses_json, one role's): fixed EGP, or a percentage of the booking's price in EGP. */
function courseBonusAmount(bonus, priceEgp) {
  if (!bonus || !(Number(bonus.value) > 0)) return 0;
  return bonus.type === 'percent' ? money((Number(priceEgp) || 0) * Math.min(100, Number(bonus.value)) / 100) : money(Number(bonus.value));
}

module.exports = { parseSchemeInput, DEFAULT_SPLIT_DAY, MIN_SPLIT_DAY, MAX_SPLIT_DAY, splitDayOf, roundOfDay, roundLabels, SCHEMES, normalizePlan, bookingWeight, ladderBonus, normalizeLevels, collectionBonus, courseBonusAmount };
