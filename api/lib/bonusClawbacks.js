'use strict';

// A booking that earned a bonus and is handed back afterwards (13 Dec 2026, the owner: «صح تتخصم الشهر اللي بعده»): what it added to an APPROVED month's bonus
// is taken back from the next bonus worked out after the refund. A refund inside the booking's own month already keeps it out of that month (lib/monthlyBonuses.js,
// QA item 36), so only a refund after that month is taken back here.
//
//   handed back      nothing (half a pound or less) is left on the client's item, in the booking's currency, by the end of the month being worked out, and the last
//                    refund on it was dated after the month the booking was counted in.
//   what it added    a rep (SALES_BOOKINGS): the round's ladder bonus with the booking less the same without it, on the round's own count as approved — when two of a
//                    round's bookings are handed back, each takes what it added in the order of their refunds, so together they take what both added. The desk
//                    (COLLECTION_BOOKINGS): the course page's bonus it carried. A collector's level needs nothing here: the refund is a negative payment in the month
//                    it was made, and that month's collected money already goes down by it.
//   taken once       what each saved bonus took is in its calc_json (clawbacks[].taken); a bonus of the month being worked out that is still PENDING is replaced, so it
//                    is not counted. What a month's bonus cannot cover is taken from the next one.
//
// The ladder is the plan as it is today; a month whose plan has changed since is taken back by today's numbers.

const { cairoDayOf, cairoDayStartUtc } = require('./dates');
const { ladderBonus } = require('./bonusPlan');

const SOURCE = 'BONUS_PLAN';
const money = value => Math.round((Number(value) || 0) * 100) / 100;
const parse = text => { try { return typeof text === 'string' ? JSON.parse(text) : (text || {}); } catch { return {}; } };
const before = (a, b) => a.year < b.year || (a.year === b.year && a.month < b.month);
// The first Cairo midnight after the month.
const monthEnd = ({ year, month }) => new Date(cairoDayStartUtc(month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`));

/**
 * What is still to be taken back, per employee, in the bonus of `year`/`month`.
 * @returns {Promise<Map<string, { paymentId, fromYear, fromMonth, client, item, amount, alreadyTaken }[]>>}
 */
async function pendingClawbacks(db, { tenantId, year, month, plan, monthEndsAt }) {
  const out = new Map();
  const [saved] = await db.query(
    "SELECT id, staff_id, for_year, for_month, status, calc_json FROM employee_bonuses WHERE tenant_id=? AND source=? AND status IN ('APPROVED','PENDING')", [tenantId, SOURCE]);
  const taken = new Map();
  const approved = [];
  for (const row of saved) {
    const here = Number(row.for_year) === year && Number(row.for_month) === month;
    if (row.status === 'PENDING' && here) continue;
    const calc = parse(row.calc_json);
    for (const item of calc.clawbacks || []) {
      const key = `${row.staff_id}|${item.paymentId}`;
      taken.set(key, money((taken.get(key) || 0) + (Number(item.taken) || 0)));
    }
    if (row.status === 'APPROVED' && before({ year: Number(row.for_year), month: Number(row.for_month) }, { year, month })) approved.push({ ...row, calc });
  }
  const ids = [...new Set(approved.flatMap(row => (row.calc.bookings || []).map(booking => booking.paymentId)).filter(Boolean))];
  if (!ids.length) return out;
  const until = monthEndsAt || monthEnd({ year, month });
  const [bookings] = await db.query(
    'SELECT id, subscriber_id, course_id, bundle_id, currency, date FROM payments WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
  const bookingOf = new Map(bookings.map(row => [row.id, row]));
  const clients = [...new Set(bookings.map(row => row.subscriber_id))];
  // Every paid movement on those clients' course and track items up to the end of the month: what is left on each item, and when it was last refunded.
  const [moves] = clients.length ? await db.query(
    `SELECT subscriber_id, course_id, bundle_id, currency, amount, date FROM payments
      WHERE tenant_id=? AND subscriber_id IN (?) AND status='paid' AND deleted_at IS NULL AND payment_type IN ('COURSE','BUNDLE') AND date < ?`, [tenantId, clients, until]) : [[]];
  const keyOf = row => `${row.subscriber_id}|${row.bundle_id ? `bundle:${row.bundle_id}` : row.course_id}|${String(row.currency || 'EGP').toUpperCase()}`;
  const left = new Map(); const lastRefund = new Map();
  for (const row of moves) {
    const key = keyOf(row);
    left.set(key, (left.get(key) || 0) + (Number(row.amount) || 0));
    if (Number(row.amount) < 0 && (!lastRefund.has(key) || new Date(row.date) > lastRefund.get(key))) lastRefund.set(key, new Date(row.date));
  }
  for (const bonus of approved) {
    const counted = { year: Number(bonus.for_year), month: Number(bonus.for_month) };
    const countedEnd = monthEnd(counted);
    const back = (bonus.calc.bookings || []).flatMap(booking => {
      const row = bookingOf.get(booking.paymentId);
      if (!row) return [];
      const key = keyOf(row);
      const refundedAt = lastRefund.get(key);
      return refundedAt && refundedAt >= countedEnd && (left.get(key) || 0) <= 0.5 ? [{ booking, row, refundedAt }] : [];
    }).sort((a, b) => a.refundedAt - b.refundedAt || String(a.booking.paymentId).localeCompare(String(b.booking.paymentId)));
    if (!back.length) continue;
    const added = new Map();
    if (bonus.calc.scheme === 'SALES_BOOKINGS' && bonus.calc.ladder) {
      const rounds = bonus.calc.ladder.rounds?.length ? bonus.calc.ladder.rounds : [{ from: null, to: null, bookings: bonus.calc.ladder.bookings }];
      const roundOf = day => {
        const index = rounds.findIndex(round => (!round.from || day >= round.from) && (!round.to || day <= round.to));
        return index >= 0 ? index : (rounds[0].from && day < rounds[0].from ? 0 : rounds.length - 1);
      };
      const removed = rounds.map(() => 0);
      for (const { booking, row } of back) {
        const index = roundOf(cairoDayOf(new Date(row.date)));
        const count = Number(rounds[index].bookings) || 0;
        const weight = Number(booking.weight) || 0;
        const withIt = ladderBonus(plan, count - removed[index], bonus.calc.ladder.firstTarget).amount;
        removed[index] += weight;
        added.set(booking.paymentId, money(withIt - ladderBonus(plan, count - removed[index], bonus.calc.ladder.firstTarget).amount));
      }
    } else if (bonus.calc.scheme === 'COLLECTION_BOOKINGS') {
      for (const { booking } of back) added.set(booking.paymentId, money(booking.deskBonus));
    }
    for (const { booking } of back) {
      const already = taken.get(`${bonus.staff_id}|${booking.paymentId}`) || 0;
      const amount = money((added.get(booking.paymentId) || 0) - already);
      if (!(amount > 0.5)) continue;
      if (!out.has(bonus.staff_id)) out.set(bonus.staff_id, []);
      out.get(bonus.staff_id).push({
        paymentId: booking.paymentId, fromYear: counted.year, fromMonth: counted.month, client: booking.client || null, item: booking.item || null, amount, alreadyTaken: already,
      });
    }
  }
  return out;
}

/** Takes the clawbacks out of a month's bonus, as far as it goes: each with what was taken now; the rest waits for the next month. */
function applyClawbacks(total, clawbacks = []) {
  let room = Math.max(0, money(total));
  const lines = clawbacks.map(item => {
    const take = money(Math.min(room, item.amount));
    room = money(room - take);
    return { ...item, taken: take };
  });
  const takenNow = money(lines.reduce((sum, item) => sum + item.taken, 0));
  return { clawbacks: lines, takenNow, total: money(Math.max(0, money(total)) - takenNow) };
}

module.exports = { pendingClawbacks, applyClawbacks };
