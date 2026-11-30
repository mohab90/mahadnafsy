'use strict';

/**
 * 19 Nov 2026, the owner: «أي مسار يطلع شهادة واحدة بالمسار كله». A client who booked a TRACK (مسار) gets one certificate from the institute for the whole
 * track — not one per course inside it. Which tracks a client holds: a track enrolment, a confirmed payment for the track, or «مدفوع قبل السيستم» for it.
 * Every place a certificate is issued, asked for or priced reads the track through here.
 */

/** Every (client, track, course of that track) the client holds, for the tenant, for one client or for a list of them (a round's). */
async function trackHoldings(db, { tenantId, subscriberId = null, subscriberIds = null }) {
  if (subscriberIds && !subscriberIds.length) return [];
  const one = subscriberIds ? ' AND subscriber_id IN (?)' : subscriberId ? ' AND subscriber_id=?' : '';
  const own = subscriberIds ? [subscriberIds] : subscriberId ? [subscriberId] : [];
  const [rows] = await db.query(
    `SELECT DISTINCT h.subscriber_id, h.bundle_id, bc.course_id FROM (
        SELECT subscriber_id, bundle_id FROM enrollments WHERE tenant_id=? AND bundle_id IS NOT NULL AND status='active'${one}
        UNION SELECT subscriber_id, bundle_id FROM payments WHERE tenant_id=? AND bundle_id IS NOT NULL AND status='paid' AND deleted_at IS NULL${one}
        UNION SELECT subscriber_id, SUBSTRING(item_key, 8) COLLATE utf8mb4_unicode_ci FROM client_item_money WHERE tenant_id=? AND item_key LIKE 'bundle:%' AND prior_paid > 0${one}
      ) h
      JOIN bundle_courses bc ON bc.tenant_id=? AND bc.bundle_id = h.bundle_id COLLATE utf8mb4_unicode_ci`,
    [tenantId, ...own, tenantId, ...own, tenantId, ...own, tenantId]);
  return rows.map(row => ({ subscriberId: String(row.subscriber_id), bundleId: String(row.bundle_id), courseId: String(row.course_id) }));
}

/** `${subscriberId}|${courseId}` → the track it is held through: the courses whose certificate is the track's. */
async function trackOfCourseMap(db, { tenantId, subscriberId = null, subscriberIds = null }) {
  const map = new Map();
  for (const row of await trackHoldings(db, { tenantId, subscriberId, subscriberIds })) {
    const key = `${row.subscriberId}|${row.courseId}`;
    if (!map.has(key)) map.set(key, row.bundleId);
  }
  return map;
}

/** The track a client holds this course through, or null. */
async function trackOfCourse(db, { tenantId, subscriberId, courseId }) {
  if (!subscriberId || !courseId) return null;
  return (await trackOfCourseMap(db, { tenantId, subscriberId })).get(`${subscriberId}|${courseId}`) || null;
}

/**
 * A certificate request of this type already made for the track — for the track itself or for any course inside it. The track has one certificate.
 * Returns the request's id, or null.
 */
async function trackRequestOf(db, { tenantId, subscriberId, bundleId, type }) {
  const [[row]] = await db.query(
    `SELECT cr.id FROM certificate_requests cr
      WHERE cr.tenant_id=? AND cr.subscriber_id=? AND cr.type=?
        AND (cr.bundle_id=? OR cr.course_id IN (SELECT course_id FROM bundle_courses WHERE tenant_id=? AND bundle_id=?))
      LIMIT 1`, [tenantId, subscriberId, String(type || '').toUpperCase(), bundleId, tenantId, bundleId]);
  return row ? row.id : null;
}

/**
 * The request of this type, for the track or the course, that a payment naming no request pays towards: one not yet paid up, in the payment's currency. An instalment of
 * the track's one certificate was taken for a second certificate and refused (29 Nov 2026), and a single course's, added as a row of another payment, too (1 Dec 2026).
 */
async function openCertificateRequest(db, { tenantId, subscriberId, courseId = null, bundleId = null, type, currency = 'EGP' }) {
  const track = courseId ? await trackOfCourse(db, { tenantId, subscriberId, courseId }) : bundleId;
  if (!track && !courseId) return null;
  const [[row]] = await db.query(
    `SELECT cr.id FROM certificate_requests cr
      WHERE cr.tenant_id=? AND cr.subscriber_id=? AND cr.type=? AND cr.status IN ('PENDING','PRICED') AND COALESCE(cr.currency, ?)=?
        AND ${track ? '(cr.bundle_id=? OR cr.course_id IN (SELECT course_id FROM bundle_courses WHERE tenant_id=? AND bundle_id=?))' : 'cr.course_id=?'}
      ORDER BY cr.requested_at DESC, cr.id LIMIT 1`,
    [tenantId, subscriberId, String(type || '').toUpperCase(), currency, currency, ...(track ? [track, tenantId, track] : [courseId])]);
  return row ? row.id : null;
}

const ONE_PER_TRACK = Object.freeze({
  status: 409,
  body: { error: 'العميل ده حاجز مسار — المسار ليه شهادة واحدة بس، واتطلبت قبل كده', code: 'TRACK_CERTIFICATE_EXISTS' },
});

module.exports = { trackHoldings, trackOfCourseMap, trackOfCourse, trackRequestOf, openCertificateRequest, ONE_PER_TRACK };
