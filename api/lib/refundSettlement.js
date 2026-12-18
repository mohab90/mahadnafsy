'use strict';

// What follows once a client's money on a course has all gone back (18 Dec 2026, the owner: «العميل الاسترداد بعد ما اتعملو استرداد لسه موجود على بيانات
// النشطة … وموجود فى الرواند … ما تحولش للعملاء المستردين و مش عارفين نحوله», مريم سامي السيد). A refund decided on a course rather than on one payment
// (lib/refunds.js#applyUnlinkedRefund) wrote the money back and nothing else: the course stayed open, the client stayed seated and stayed active. And no refund,
// of either kind, ever made the client «مسترد» — the tab could only be reached by opening another refund, refused because nothing was left to refund.
//
// One step for both kinds of refund, run in the refund's own transaction:
//   1. every course of the item whose money is all back (the course's own payments and any track holding it, less what went back) closes;
//   2. the client leaves that course's open Dokki rounds, the seat kept on record and the attendance left on the round (lib/daqqiDeparture.js);
//   3. a client left with no money on any course and no course open is «مسترد».

const { revokeCourseEntitlement } = require('./entitlements');
const { leaveRound } = require('./daqqiDeparture');

const ITEM_TYPES = "(p.payment_type IS NULL OR p.payment_type IN ('COURSE','BUNDLE','OTHER'))";
const FOR_COURSE = `(p.course_id=? OR EXISTS (SELECT 1 FROM bundle_courses bc WHERE bc.tenant_id=p.tenant_id AND bc.bundle_id=p.bundle_id AND bc.course_id=?))`;

async function coursesOfItem(conn, tenantId, { courseId = null, bundleId = null }) {
  if (courseId) return [courseId];
  if (!bundleId) return [];
  const [rows] = await conn.query('SELECT course_id FROM bundle_courses WHERE tenant_id=? AND bundle_id=?', [tenantId, bundleId]);
  return [...new Set(rows.map(row => row.course_id))];
}

/** Money still in on a course, all currencies in pounds' weight ignored: what matters is whether anything is left, and refunds go back in the payment's currency. */
async function moneyLeftOn(conn, { tenantId, subscriberId, courseId }) {
  const [[row]] = await conn.query(
    `SELECT COALESCE(SUM(CASE WHEN p.amount>0 THEN p.amount ELSE 0 END),0) AS paid, COALESCE(SUM(p.amount),0) AS net
       FROM payments p
      WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND ${ITEM_TYPES} AND ${FOR_COURSE}`,
    [tenantId, subscriberId, courseId, courseId]);
  return { paid: Number(row?.paid) || 0, net: Number(row?.net) || 0 };
}

async function settleRefundedItem(conn, { tenantId, subscriberId, courseId = null, bundleId = null, actor = null }) {
  const settled = [];
  for (const course of await coursesOfItem(conn, tenantId, { courseId, bundleId })) {
    const money = await moneyLeftOn(conn, { tenantId, subscriberId, courseId: course });
    if (money.paid <= 0 || money.net > 0.01) continue;
    const [[open]] = await conn.query(
      "SELECT id FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND status='active' LIMIT 1", [tenantId, subscriberId, course]);
    if (open) {
      await revokeCourseEntitlement({ tenantId, subscriberId, courseId: course, source: 'refund', actor, reason: 'Course money refunded in full' }, conn);
    }
    const [seats] = await conn.query(
      `SELECT a.round_id FROM daqqi_attendees a JOIN daqqi_rounds r ON r.id=a.round_id AND r.tenant_id=a.tenant_id
        WHERE a.tenant_id=? AND a.subscriber_id=? AND r.course_id=? AND r.status<>'FINISHED'`, [tenantId, subscriberId, course]);
    for (const seat of seats) {
      await leaveRound(conn, { tenantId, roundId: seat.round_id, subscriberId, kind: 'REFUNDED', reason: 'استرداد فلوس الكورس', actor });
    }
    settled.push({ courseId: course, revoked: Boolean(open), roundsLeft: seats.length });
  }
  if (!settled.length) return { settled, refunded: false };
  const [[left]] = await conn.query(
    `SELECT
       (SELECT COUNT(*) FROM enrollments e WHERE e.tenant_id=? AND e.subscriber_id=? AND e.status='active' AND (e.expiry_date IS NULL OR e.expiry_date > NOW())) AS open_courses,
       (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND ${ITEM_TYPES}) AS money_in`,
    [tenantId, subscriberId, tenantId, subscriberId]);
  const refunded = Number(left.open_courses) === 0 && Number(left.money_in) <= 0.01;
  if (refunded) {
    // The tab a client shows in is read from crm_json when it names one (subscribers.client_status_shown), so both are set.
    await conn.query(
      `UPDATE subscribers SET client_status='refunded',
              crm_json = JSON_SET(IF(JSON_VALID(crm_json), crm_json, JSON_OBJECT()), '$.clientStatus', 'refunded', '$.status', 'refunded'), updated_at=NOW()
        WHERE id=? AND tenant_id=?`, [subscriberId, tenantId]);
  }
  return { settled, refunded };
}

module.exports = { settleRefundedItem, moneyLeftOn };
