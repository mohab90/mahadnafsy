'use strict';

// «متأخر» — a Dokki client who owes money and has attended 3 lectures without paying an instalment (15 Nov 2026, the owner).
//
// For each client of a running round whose course still has something left to pay (the one rule every Dokki screen reads: lib/daqqiAttendeeMoney.js), the lectures they
// attended — the PRESENT marks of daqqi_attendance_events — on a Cairo day after the day of their last payment for that course (or of their booking, when nothing was
// paid through the system) are counted. Three or more makes them late. The client leaves the list by paying (the count starts again) or by finishing what they owe.

const { getDaqqiAttendees } = require('./daqqiAttendees');
const { attachAttendeeMoney } = require('./daqqiAttendeeMoney');
const { ITEM_PAYMENT_SQL } = require('./agreedPrice');
const { cairoDayOf, cairoToday } = require('./dates');

const LATE_AFTER_LECTURES = 3;
const CHUNK = 500;
const dayText = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
const chunked = list => { const out = []; for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK)); return out; };

/**
 * The late clients of a branch, the most lectures first. Each: { subscriberId, name, phone, roundId, roundCode, course, courseId, lecturesSinceLastPayment, amountDue,
 * lastPaymentDate }.
 */
async function lateClients(db, { tenantId, branch = 'DAQQI', today = cairoToday(), threshold = LATE_AFTER_LECTURES }) {
  const [rounds] = await db.query(
    `SELECT r.id, r.code, r.course_id, c.price_egp, COALESCE(NULLIF(c.title_ar, ''), c.title) AS course_title
       FROM daqqi_rounds r LEFT JOIN courses c ON c.id = r.course_id AND c.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.branch = ? AND r.status <> 'FINISHED' AND r.start_date <= ?`, [tenantId, branch, `${today} 23:59:59`]);
  if (!rounds.length) return [];
  const roundById = new Map(rounds.map(round => [round.id, round]));
  const attendees = (await attachAttendeeMoney(db, tenantId, await getDaqqiAttendees(db, tenantId, rounds.map(round => round.id))))
    .filter(row => !Number(row.archived || 0));

  const owing = [];
  for (const row of attendees) {
    const round = roundById.get(row.round_id);
    const price = row.agreed_price != null ? Number(row.agreed_price) : Number(round.price_egp) || 0;
    const left = price - Number(row.amount_paid || 0) - Number(row.prior_paid || 0) - Number(row.unlinked_applied || 0);
    if (price > 0 && left > 0) owing.push({ row, round, left });
  }
  if (!owing.length) return [];

  // The day of each client's last payment for the course (a payment for a track that contains it counts).
  const subscriberIds = [...new Set(owing.map(entry => entry.row.subscriber_id))];
  const lastPaid = new Map(); // `${subscriber}:${course}` -> 'YYYY-MM-DD'
  const courseIds = new Set(owing.map(entry => String(entry.round.course_id)));
  const [bundleRows] = await db.query(
    'SELECT bundle_id, course_id FROM bundle_courses WHERE tenant_id = ? AND course_id IN (?)', [tenantId, [...courseIds]]);
  const bundlesOfCourse = new Map();
  for (const row of bundleRows) {
    const set = bundlesOfCourse.get(String(row.course_id)) || new Set();
    set.add(String(row.bundle_id));
    bundlesOfCourse.set(String(row.course_id), set);
  }
  for (const part of chunked(subscriberIds)) {
    const [payments] = await db.query(
      `SELECT p.subscriber_id, p.course_id, p.bundle_id, MAX(p.date) AS last_date
         FROM payments p
        WHERE p.tenant_id = ? AND p.subscriber_id IN (?) AND p.status = 'paid' AND p.deleted_at IS NULL AND p.amount > 0 AND ${ITEM_PAYMENT_SQL}
        GROUP BY p.subscriber_id, p.course_id, p.bundle_id`, [tenantId, part]);
    for (const payment of payments) {
      for (const courseId of courseIds) {
        const covers = String(payment.course_id || '') === courseId || (payment.bundle_id && bundlesOfCourse.get(courseId)?.has(String(payment.bundle_id)));
        if (!covers) continue;
        const key = `${payment.subscriber_id}:${courseId}`;
        const day = dayText(payment.last_date);
        if (!lastPaid.has(key) || day > lastPaid.get(key)) lastPaid.set(key, day);
      }
    }
  }

  // The lectures they attended: PRESENT marks, by Cairo day.
  const roundIds = [...new Set(owing.map(entry => entry.round.id))];
  const attended = new Map(); // `${round}:${subscriber}` -> ['YYYY-MM-DD', ...]
  for (const part of chunked(subscriberIds)) {
    const [marks] = await db.query(
      `SELECT round_id, subscriber_id, marked_at FROM daqqi_attendance_events
        WHERE tenant_id = ? AND round_id IN (?) AND subscriber_id IN (?) AND status = 'PRESENT'`, [tenantId, roundIds, part]);
    for (const mark of marks) {
      const key = `${mark.round_id}:${mark.subscriber_id}`;
      const list = attended.get(key) || [];
      list.push(cairoDayOf(mark.marked_at));
      attended.set(key, list);
    }
  }

  const late = [];
  for (const { row, round, left } of owing) {
    const paidOn = lastPaid.get(`${row.subscriber_id}:${round.course_id}`) || (row.booked_at ? cairoDayOf(row.booked_at) : '');
    const days = attended.get(`${round.id}:${row.subscriber_id}`) || [];
    const since = days.filter(day => day && (!paidOn || day > paidOn)).length;
    if (since >= threshold) {
      late.push({
        subscriberId: row.subscriber_id, name: row.name || '', phone: row.phone || '', roundId: round.id, roundCode: round.code,
        courseId: round.course_id, course: round.course_title || '', lecturesSinceLastPayment: since, amountDue: Math.round(left), lastPaymentDate: lastPaid.get(`${row.subscriber_id}:${round.course_id}`) || null,
      });
    }
  }
  return late.sort((a, b) => b.lecturesSinceLastPayment - a.lecturesSinceLastPayment || b.amountDue - a.amountDue || a.name.localeCompare(b.name));
}

module.exports = { lateClients, LATE_AFTER_LECTURES };
