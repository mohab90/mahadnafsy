'use strict';

// «مدفوعاتي» for the sales desk (9 Dec 2026, the owner): the page shows where the rep's round starts and ends, filters on a round (this, the one before, the one after), puts beside each
// client how many bookings the client counts as, and ends the period with its bookings and its collected money. Nothing here is a second rule: the rounds come from the bonus plan
// (lib/bonusPlan.js: the 1st–15th and the 16th–end, or the split the owner set — ROUND_SPLIT), and the bookings and their weights from lib/monthlyBonuses.js bookingsInRanges, the one place
// that says what a booking is (a client's first paid payment for a course or track, weighed by its price band, a change of weight by the owner applied). A payment not accepted is not a booking.

const { addDaysToDateOnly, cairoToday, cairoDayStartUtc } = require('./dates');
const { splitDayOf, bookingWeight } = require('./bonusPlan');
const { loadPlan, bookingsInRanges } = require('./monthlyBonuses');
const { listAdjustments } = require('./bonusAdjustments');
const { isSellersOwn } = require('./sellerPayments');

const pad = number => String(number).padStart(2, '0');
const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const shiftMonth = (year, month, by) => { const index = year * 12 + (month - 1) + by; return [Math.floor(index / 12), (index % 12) + 1]; };
const weekdayOf = day => new Date(`${day}T00:00:00Z`).getUTCDay();

/**
 * The filter presets of a rep: today, yesterday, the week (from Saturday), this round / the one before / the one before that / the one after, this month / the one
 * before / the one before that / the one after.
 * A round is half a month when the plan says so (salesPeriod HALF_MONTH), else the month.
 * @returns {Promise<{ today, halfMonth, splitDay, current: {from,to,label}, presets: Record<string,{from,to}> }>}
 */
async function roundPresets(db, { tenantId, staffId = null, today = cairoToday() }) {
  const plan = await loadPlan(db, tenantId);
  const halfMonth = plan.salesPeriod === 'HALF_MONTH';
  const [year, month] = today.split('-').map(Number);
  const rounds = [];
  let currentSplit = null;
  for (const by of [-2, -1, 0, 1]) {
    const [yy, mm] = shiftMonth(year, month, by);
    const adjustments = await listAdjustments(db, { tenantId, year: yy, month: mm });
    const own = adjustments.find(item => item.kind === 'ROUND_SPLIT' && staffId && item.staffId === staffId);
    const whole = adjustments.find(item => item.kind === 'ROUND_SPLIT' && !item.staffId);
    const split = splitDayOf((own || whole || {}).splitDay);
    if (by === 0) currentSplit = split;
    const first = `${yy}-${pad(mm)}-01`;
    const last = `${yy}-${pad(mm)}-${pad(lastDayOf(yy, mm))}`;
    if (halfMonth) {
      rounds.push({ from: first, to: `${yy}-${pad(mm)}-${pad(split - 1)}` }, { from: `${yy}-${pad(mm)}-${pad(split)}`, to: last });
    } else rounds.push({ from: first, to: last });
  }
  let at = rounds.findIndex(round => today >= round.from && today <= round.to);
  if (at < 0) at = 0;
  const monthOf = by => { const [yy, mm] = shiftMonth(year, month, by); return { from: `${yy}-${pad(mm)}-01`, to: `${yy}-${pad(mm)}-${pad(lastDayOf(yy, mm))}` }; };
  const weekStart = addDaysToDateOnly(today, -((weekdayOf(today) - 6 + 7) % 7));
  return {
    today, halfMonth, splitDay: currentSplit,
    current: { ...rounds[at], label: `${rounds[at].from.slice(8)} – ${rounds[at].to.slice(8)}` },
    presets: {
      today: { from: today, to: today },
      yesterday: { from: addDaysToDateOnly(today, -1), to: addDaysToDateOnly(today, -1) },
      week: { from: weekStart, to: today },
      round: rounds[at],
      prevRound: rounds[at - 1] || rounds[0],
      // «الروند قبل السابقه» (10 Dec 2026, the owner).
      prevPrevRound: rounds[at - 2] || rounds[0],
      nextRound: rounds[at + 1] || rounds[rounds.length - 1],
      month: monthOf(0), prevMonth: monthOf(-1), prevPrevMonth: monthOf(-2), nextMonth: monthOf(1),
    },
  };
}

/** A day range as the database's [start, end) instants. */
const rangeOf = ({ from, to }) => ({ start: cairoDayStartUtc(from), end: cairoDayStartUtc(addDaysToDateOnly(to, 1)) });

/**
 * The bookings a person is on within a day range, each with what it counts as. The owner's change of a booking's weight (WEIGHT_BOOKING) is applied, as on the bonus screen.
 * @returns {Promise<{ byPayment: Map<string, {weight:number}>, mine: number, bookings: number }>} `bookings` is the sum of the weights of the person's own.
 */
async function bookingsInRange(db, { tenantId, staffId, from, to }) {
  const plan = await loadPlan(db, tenantId);
  const list = (await bookingsInRanges(db, tenantId, [rangeOf({ from, to })]))[0];
  const months = new Set();
  for (let day = from; day <= to && months.size < 14; day = addDaysToDateOnly(day, 28)) months.add(day.slice(0, 7));
  months.add(to.slice(0, 7));
  const reweighed = new Map();
  for (const key of months) {
    const [year, month] = key.split('-').map(Number);
    for (const item of await listAdjustments(db, { tenantId, year, month })) if (item.kind === 'WEIGHT_BOOKING') reweighed.set(item.paymentId, item.weight);
  }
  const byPayment = new Map();
  let total = 0; let mine = 0;
  for (const booking of list) {
    const weight = reweighed.has(booking.paymentId) ? Number(reweighed.get(booking.paymentId)) : bookingWeight(plan, booking.priceEgp, booking.paidInFull);
    byPayment.set(booking.paymentId, { weight });
    // The seller's own: the bookings he recorded (lib/sellerPayments.js). The client's rep was enough before 10 Dec, so an instalment the collection desk took on his
    // client, the client's first in the system, counted in his «مدفوعاتي» as a booking (live, 7 Dec: 1,000 recorded by collection, counted for the rep).
    if (isSellersOwn(booking, staffId)) { total += weight; mine += 1; }
  }
  return { byPayment, mine, bookings: Math.round(total * 100) / 100 };
}

module.exports = { roundPresets, bookingsInRange };
