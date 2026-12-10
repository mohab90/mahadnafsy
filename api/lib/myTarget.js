'use strict';

/**
 * An employee's target and how far they are (8 Dec 2026). The owner: «بيظهر مفيش تارجيت ازاي واحنا محددين تارجيت روند كل ١٥ للسيلز وتارجيت شهري للتحصيل؟» and
 * «جزء هدف الشهر بيظهر أرقام غلط … يكون مشجع جداً على التارجيت». The target is the one the bonus is paid on — the owner's bonus plan (lib/monthlyBonuses.js):
 *   a sales rep   their «أول تارجيت» in bookings for each round (the 1st to the split day, the split day to the end — or the month, when the plan is monthly),
 *                 counted as the bonus counts them (a dear course weighs more than one booking);
 *   a collector   their first collection level for the month, against what they collected.
 * «إحصائياتي» and «أدائي» both read this (GET /api/staff/my-target), so the two pages say the same figure.
 */

const { pool } = require('./db');
const { addDaysToDateOnly, cairoDayStartUtc, cairoToday } = require('./dates');
const { computeMonthlyBonuses } = require('./monthlyBonuses');
const { ladderBonus, collectionBonus } = require('./bonusPlan');

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const MILESTONES = [50, 80, 100];
const dayNumber = day => Math.round(Date.parse(`${day}T00:00:00Z`) / 86400000);
const monthBefore = (year, month) => (month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 });

/** A period's figures: target, achieved, share, what is left and what a day needs to close it, the milestone reached and the bonus. */
function periodOf({ label, from, to, target, achieved, bonus, bonusAtTarget, today }) {
  const pct = target > 0 ? Math.round((achieved / target) * 100) : null;
  const state = today > to ? 'done' : today < from ? 'upcoming' : 'current';
  const remaining = round2(Math.max(0, target - achieved));
  // Today counts as a day still to work.
  const daysLeft = state === 'current' ? dayNumber(to) - dayNumber(today) + 1 : 0;
  return {
    label, from, to, state, target: round2(target), achieved: round2(achieved), pct, remaining,
    days: dayNumber(to) - dayNumber(from) + 1, dayIn: state === 'current' ? dayNumber(today) - dayNumber(from) + 1 : null, daysLeft,
    perDay: state === 'current' && remaining > 0 ? round2(remaining / daysLeft) : 0,
    milestone: pct === null ? null : [...MILESTONES].reverse().find(step => pct >= step) || null,
    bonus: round2(bonus), bonusAtTarget: round2(bonusAtTarget),
  };
}

/** One month of one employee from the bonus computation: their periods (rounds, or the month), or null when they are on no scheme. */
function periodsOf(result, staffId, today) {
  const employee = result.employees.find(item => item.staffId === staffId);
  if (!employee) return null;
  if (employee.scheme === 'SALES_BOOKINGS' && employee.ladder) {
    const firstTarget = employee.ladder.firstTarget ?? result.plan.bookingLadder[0]?.bookings ?? 0;
    const atTarget = firstTarget > 0 ? ladderBonus(result.plan, firstTarget, employee.ladder.firstTarget).amount : 0;
    return {
      unit: 'bookings', scheme: employee.scheme,
      periods: employee.ladder.rounds.map(round => periodOf({
        label: employee.ladder.rounds.length > 1 ? `روند ${round.round} (${round.label})` : 'الشهر', from: round.from, to: round.to,
        target: firstTarget, achieved: round.bookings, bonus: round.amount, bonusAtTarget: atTarget, today,
      })),
    };
  }
  if ((employee.scheme === 'COLLECTION' || employee.scheme === 'COLLECTION_BOOKINGS') && employee.collection) {
    const levels = employee.collection.levels || [];
    const target = levels[0]?.from || 0;
    return {
      unit: 'egp', scheme: employee.scheme, levels: levels.map(level => ({ from: level.from, kind: level.kind, value: level.value, bonus: collectionBonus(levels, level.from).amount })),
      periods: [periodOf({
        label: 'الشهر', from: result.from, to: result.to, target, achieved: employee.collection.collected,
        bonus: employee.collection.amount, bonusAtTarget: target > 0 ? collectionBonus(levels, target).amount : 0, today,
      })],
    };
  }
  return null;
}


/**
 * What the employee recorded this month that does not count yet (9 Dec 2026). The staff: «عملاء بنسجلها مش بتتحسب في التارجيت» — a booking counts once the accounts
 * desk confirms its payment, and a Dokki payment waited 4½ days on average; the page showed nothing of it, so a booking looked lost. Now it says:
 *   waiting   payments still with the accounts desk that will count when confirmed: for a rep the bookings that would be theirs (a first payment on the item,
 *             recorded by them: lib/sellerPayments.js), for a collector every payment they recorded; count, and the pounds of those in pounds
 *   refused   those the desk sent back this month — to fix and record again
 */
async function notCountedYet(db, { tenantId, staffId, unit, from, to }) {
  const start = cairoDayStartUtc(from);
  const end = cairoDayStartUtc(addDaysToDateOnly(to, 1));
  const booking = unit === 'bookings';
  const firstOnItem = `NOT EXISTS (SELECT 1 FROM payments q WHERE q.tenant_id = p.tenant_id AND q.subscriber_id = p.subscriber_id AND q.status = 'paid' AND q.deleted_at IS NULL
      AND q.payment_type IN ('COURSE','BUNDLE') AND (q.bundle_id <=> p.bundle_id) AND (p.bundle_id IS NOT NULL OR q.course_id <=> p.course_id))`;
  const mine = booking
    ? `p.payment_type IN ('COURSE','BUNDLE') AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL) AND ${firstOnItem}
       AND p.staff_id = ?`
    : 'p.staff_id = ?';
  const [[row]] = await db.query(
    `SELECT SUM(p.status = 'pending') AS waiting, SUM(CASE WHEN p.status = 'pending' AND UPPER(COALESCE(p.currency, 'EGP')) = 'EGP' THEN p.amount ELSE 0 END) AS waiting_egp,
            SUM(p.status = 'failed') AS refused
       FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status IN ('pending', 'failed') AND p.date >= ? AND p.date < ? AND ${mine}`,
    [tenantId, start, end, staffId]);
  return { waiting: Number(row?.waiting) || 0, waitingEgp: round2(row?.waiting_egp), refused: Number(row?.refused) || 0 };
}

/**
 * @returns {Promise<{ hasTarget: false } | { hasTarget: true, unit: 'bookings'|'egp', scheme, current, periods, previous, next, levels? }>}
 *   current   the period today falls in; periods: this month's; previous: last month's (the rounds already over); next: the next step above what is done
 */
async function myTargetOf({ tenantId, staffId, today = cairoToday() }, db = pool) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const before = monthBefore(year, month);
  const [now, last] = await Promise.all([
    // A seller's target counts what he recorded himself (10 Dec 2026, the owner: «السيلز بيظهر الدفعات اللى هو رفعها فقط فقط» — lib/sellerPayments.js).
    computeMonthlyBonuses(db, { tenantId, year, month, salesOwner: 'recorder' }),
    computeMonthlyBonuses(db, { tenantId, year: before.year, month: before.month, salesOwner: 'recorder' }),
  ]);
  const mine = periodsOf(now, staffId, today);
  if (!mine) return { hasTarget: false };
  const current = mine.periods.find(period => period.state === 'current') || mine.periods[mine.periods.length - 1];
  const earlier = periodsOf(last, staffId, today);
  // The next step of the ladder (or the next collection level) above what the current period has done, with what it pays.
  let next = null;
  if (mine.unit === 'bookings') {
    const employee = now.employees.find(item => item.staffId === staffId);
    const firstTarget = employee.ladder.firstTarget;
    const step = now.plan.bookingLadder.filter(tier => firstTarget == null || tier.bookings >= firstTarget).find(tier => tier.bookings > current.achieved);
    if (step) next = { at: step.bookings, left: round2(step.bookings - current.achieved), bonus: ladderBonus(now.plan, step.bookings, firstTarget).amount };
  } else {
    const level = mine.levels.find(item => item.from > current.achieved);
    if (level) next = { at: level.from, left: round2(level.from - current.achieved), bonus: level.bonus };
  }
  const notCounted = await notCountedYet(db, { tenantId, staffId, unit: mine.unit, from: now.from, to: now.to });
  return {
    hasTarget: current.target > 0, unit: mine.unit, scheme: mine.scheme, today, current, periods: mine.periods,
    previous: earlier ? earlier.periods : [], next, notCounted, ...(mine.levels ? { levels: mine.levels } : {}),
  };
}

module.exports = { myTargetOf, periodOf, notCountedYet, MILESTONES };
