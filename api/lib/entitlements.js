'use strict';

const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { notifyWaitlistForFreedSeats } = require('./courseWaitlist');
const { assertLearningPrerequisites } = require('./learningPrerequisites');
// Required when used: trackNaming reads agreedPrice and clientHistory, and
// neither may be half-loaded here.
const nameCompletedTracks = (...args) => require('./trackNaming').nameCompletedTracks(...args);

// Grants that follow money rather than a person deciding. A recomputation on
// one of these must never take away access the client has already paid for.
const PAYMENT_DRIVEN_SOURCES = new Set([
  'manual_payment', 'payment_proof', 'manual_order_payment',
  'payment_status_review', 'paymob',
  // A card payment finished by lib/paymobFinalise.js grants under this name.
  // Without it a card instalment on a course the client already had in full
  // lowered them to limited, the very thing this set exists to stop.
  'paymob_order',
]);
function accessPolicy(accessType, lectureLimit) {
  const mode = String(accessType || 'full').toLowerCase() === 'limited' ? 'limited' : 'full';
  const limit = mode === 'limited' ? Math.max(Number(lectureLimit) || 0, 1) : null;
  return { mode, lectureLimit: limit };
}

/**
 * Lectures proportional to what has actually been paid.
 *
 * 'limited' was binary, and its floor is one lecture — so a client who had paid
 * 90% of the price saw exactly as much as one who had paid 6%. Paying in
 * instalments is not the exception here, it is how nearly every client buys:
 * of the eight the reconciliation check flagged, every one had paid between 6%
 * and 29%, and the desk was closing the gap by hand, course by course.
 *
 * Rounds up, so any payment at all opens at least the first lecture and the
 * last instalment is not needed to reach the final one. Returns null when the
 * course has no published lectures to divide, which leaves the previous
 * behaviour — the caller's own floor of one — untouched.
 */
async function proportionalLectureLimit(conn, tenantId, courseId, paidRatio) {
  const ratio = Number(paidRatio);
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const [[row]] = await conn.query(
    `SELECT COUNT(*) AS n FROM course_lectures
      WHERE course_id=? AND is_published=1`, [courseId]);
  const published = Number(row?.n || 0);
  if (published <= 0) return null;
  return Math.min(published, Math.max(1, Math.ceil(published * ratio)));
}

async function ownedSubject(conn, tenantId, subscriberId, courseId) {
  const [[row]] = await conn.query(
    `SELECT s.id AS subscriber_id,s.branch_id,c.id AS course_id
       FROM subscribers s JOIN courses c ON c.id=? AND c.tenant_id=s.tenant_id AND c.deleted_at IS NULL
      WHERE s.id=? AND s.tenant_id=? LIMIT 1 FOR UPDATE`,
    [courseId, subscriberId, tenantId]
  );
  if (!row) {
    const error = new Error('Tenant subscriber/course entitlement subject not found');
    error.statusCode = 404;
    throw error;
  }
  return row;
}

// «اي عميل اعمله سنه صلاحيه الكورسات من تاريخ اشتراكه» (31 Oct 2026): a course is open for a year from the day the client subscribed unless the
// course itself names another duration (courses.access_months). It used to be open-ended until someone set one.
const DEFAULT_ACCESS_MONTHS = 12;

async function grantCourseEntitlement({
  tenantId, subscriberId, courseId, accessType = 'full', lectureLimit = null,
  branchId = null, bundleId = null, enrolledAt = null, source = 'admin', actor = null,
  /**
   * How much of the price is paid, 0..1, from resolvePaymentAccess. Only used
   * when the grant is limited and no explicit lectureLimit was given, so an
   * admin naming a number still wins over the arithmetic.
   */
  paidRatio = null,
}, db = null) {
  const ownsConnection = !db;
  const conn = db || await pool.getConnection();
  try {
    if (ownsConnection) await conn.beginTransaction();
    await assertLearningPrerequisites({
      tenantId, subscriberId, subjectType: 'course', subjectId: courseId,
    }, conn);
    const subject = await ownedSubject(conn, tenantId, subscriberId, courseId);
    const resolvedLimit = lectureLimit != null
      ? lectureLimit
      : await proportionalLectureLimit(conn, tenantId, courseId, paidRatio);
    const policy = accessPolicy(accessType, resolvedLimit);
    // How long this course is sold for: the months the course names, else a year (DEFAULT_ACCESS_MONTHS), counted from the subscription day.
    // Read defensively: granting access must not fail because a duration lookup came back in an unexpected shape.
    const durationResult = await conn.query(
      'SELECT access_months FROM courses WHERE id=? AND tenant_id=? LIMIT 1', [courseId, tenantId]);
    let accessMonths = Number(durationResult?.[0]?.[0]?.access_months) > 0
      ? Number(durationResult[0][0].access_months) : DEFAULT_ACCESS_MONTHS;
    // A track that names its own window (bundles.access_months — a year and a half for «المعالج النفسي المحترف», two years for «العلاج النفسي المتكامل»)
    // gives it to the courses it enrols: the client subscribed to the track.
    if (bundleId) {
      const trackResult = await conn.query('SELECT access_months FROM bundles WHERE id=? AND tenant_id=? LIMIT 1', [bundleId, tenantId]);
      if (Number(trackResult?.[0]?.[0]?.access_months) > 0) accessMonths = Number(trackResult[0][0].access_months);
    }
    const [[existing]] = await conn.query(
      `SELECT id,status,access_type,lecture_limit FROM enrollments
        WHERE tenant_id=? AND subscriber_id=? AND course_id=? LIMIT 1 FOR UPDATE`,
      [tenantId, subscriberId, courseId]
    );
    // A client who has paid in full keeps full access. resolvePaymentAccess
    // answers 'limited' whenever it cannot prove the course is covered — a
    // missing course_expected is enough — and the upsert below writes that
    // straight over an existing grant. So a later bookkeeping row could lock a
    // paid-up client out of lectures they had already been given. 26 of them
    // were locked out that way, which is what reached the desk as
    // "المحاضرات مقفوله".
    //
    // Only payment-driven grants are held back. An admin setting someone to
    // limited is a decision, not a recomputation, and still applies.
    const paymentDriven = PAYMENT_DRIVEN_SOURCES.has(source);
    let effective = paymentDriven && existing?.access_type === 'full' && policy.mode === 'limited'
      ? accessPolicy('full', null)
      : policy;
    // The same rule, one level down: a recomputation may raise a limited grant
    // as instalments come in, and must never lower it. Without this the ratio
    // could shrink a client's access — a later bookkeeping row against a bigger
    // expected total, or a lecture published after they paid, both move the
    // proportion down — and taking back lectures someone has already been
    // given is the exact complaint the full-access guard above exists for.
    //
    // An admin setting a number is still a decision, not a recomputation, so it
    // is left alone.
    if (paymentDriven && effective.mode === 'limited' && existing?.access_type === 'limited') {
      const held = Number(existing.lecture_limit || 0);
      if (held > Number(effective.lectureLimit || 0)) effective = accessPolicy('limited', held);
    }
    const changed = !existing || existing.status !== 'active' ||
      existing.access_type !== effective.mode || Number(existing.lecture_limit || 0) !== Number(effective.lectureLimit || 0);
    // A re-grant (the next instalment, a recomputation) leaves a live enrollment's window where it was, a year from its own subscription day;
    // a lapsed or revoked one starts again from now. GREATEST never shortens a window an admin extended. An enrollment with NO expiry (the
    // open-ended ones from before this rule) stays as it is: paying an instalment must not be what closes it. They are converted, deliberately,
    // by tools/set-year-access.cjs.
    const enrollmentId = existing?.id || uuidv4();
    await conn.query(
      `INSERT INTO enrollments
       (id,tenant_id,subscriber_id,course_id,bundle_id,enrolled_at,expiry_date,access_type,lecture_limit,status,
        entitlement_source,granted_by,branch_id)
       VALUES (?,?,?,?,?,COALESCE(?,NOW()),
              CASE WHEN ? > 0 THEN DATE_ADD(COALESCE(?,NOW()), INTERVAL ? MONTH) ELSE NULL END,
              ?,?,'active',?,?,?)
       ON DUPLICATE KEY UPDATE expiry_date=CASE WHEN ? > 0 AND expiry_date IS NOT NULL THEN GREATEST(
           expiry_date,
           DATE_ADD(IF(status='active' AND expiry_date > NOW(),enrolled_at,NOW()), INTERVAL ? MONTH)) ELSE expiry_date END,
         access_type=VALUES(access_type),lecture_limit=VALUES(lecture_limit),
         status='active',entitlement_source=VALUES(entitlement_source),granted_by=VALUES(granted_by),
         bundle_id=COALESCE(VALUES(bundle_id),bundle_id),revoked_at=NULL,revoked_by=NULL,
         branch_id=VALUES(branch_id),updated_at=NOW()`,
      [enrollmentId, tenantId, subscriberId, courseId, bundleId, enrolledAt,
        accessMonths, enrolledAt, accessMonths,
        effective.mode, effective.lectureLimit,
        source, actor, branchId || subject.branch_id || 'branch-other',
        accessMonths, accessMonths]
    );
    if (changed) {
      await conn.query(
        `INSERT INTO entitlement_events
         (id,tenant_id,enrollment_id,subscriber_id,course_id,event_type,source,actor,meta_json)
         VALUES (?,?,?,?,?,'granted',?,?,?)`,
        [uuidv4(), tenantId, enrollmentId, subscriberId, courseId, source, actor,
          JSON.stringify({ accessType: effective.mode, lectureLimit: effective.lectureLimit, bundleId })]
      );
    }
    if (ownsConnection) await conn.commit();
    return { id: enrollmentId, changed, ...policy };
  } catch (error) {
    if (ownsConnection) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    if (ownsConnection) conn.release();
  }
}

async function revokeCourseEntitlement({
  tenantId, subscriberId, courseId, source = 'admin', actor = null, reason = null,
}, db = null) {
  const ownsConnection = !db;
  const conn = db || await pool.getConnection();
  try {
    if (ownsConnection) await conn.beginTransaction();
    const [[enrollment]] = await conn.query(
      `SELECT id,status FROM enrollments
        WHERE tenant_id=? AND subscriber_id=? AND course_id=? LIMIT 1 FOR UPDATE`,
      [tenantId, subscriberId, courseId]
    );
    if (!enrollment || enrollment.status !== 'active') {
      if (ownsConnection) await conn.commit();
      return { changed: false };
    }
    await conn.query(
      `UPDATE enrollments SET status='revoked',revoked_at=NOW(),revoked_by=?,updated_at=NOW()
        WHERE id=? AND tenant_id=?`,
      [actor, enrollment.id, tenantId]
    );
    await conn.query(
      `INSERT INTO entitlement_events
       (id,tenant_id,enrollment_id,subscriber_id,course_id,event_type,source,actor,meta_json)
       VALUES (?,?,?,?,?,'revoked',?,?,?)`,
      [uuidv4(), tenantId, enrollment.id, subscriberId, courseId, source, actor, JSON.stringify({ reason })]
    );
    await notifyWaitlistForFreedSeats(tenantId, courseId, conn).catch(() => {});
    if (ownsConnection) await conn.commit();
    return { changed: true, id: enrollment.id };
  } catch (error) {
    if (ownsConnection) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    if (ownsConnection) conn.release();
  }
}

/**
 * The courses this client has money on: a paid course or track payment whose money did not all go back (refund rows are negative and count against it).
 * A track's money is on every course it holds.
 */
async function paidCourseIds(db, { tenantId, subscriberId }) {
  const [rows] = await db.query(
    `SELECT x.course_id FROM (
        SELECT p.course_id AS course_id, p.amount FROM payments p
         WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status='paid' AND p.course_id IS NOT NULL AND p.bundle_id IS NULL
           AND COALESCE(p.payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER')
        UNION ALL
        SELECT bc.course_id, p.amount FROM payments p JOIN bundle_courses bc ON bc.bundle_id=p.bundle_id AND bc.tenant_id=p.tenant_id
         WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status='paid' AND p.bundle_id IS NOT NULL
           AND COALESCE(p.payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER')
      ) x GROUP BY x.course_id HAVING SUM(x.amount) > 0.01`,
    [tenantId, subscriberId, tenantId, subscriberId]);
  return new Set(rows.map(row => String(row.course_id)));
}

/** Whether the client can open the item today: a live enrolment (active, not past its end) on the course, or on every course of the track. */
async function itemAccessOpen(db, { tenantId, subscriberId, courseId = null, bundleId = null }) {
  const live = "e.status='active' AND (e.expiry_date IS NULL OR e.expiry_date > NOW())";
  if (bundleId) {
    const [[row]] = await db.query(
      `SELECT COUNT(*) AS courses,
              SUM(EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=bc.tenant_id AND e.subscriber_id=? AND e.course_id=bc.course_id AND ${live})) AS open
         FROM bundle_courses bc WHERE bc.tenant_id=? AND bc.bundle_id=?`,
      [subscriberId, tenantId, bundleId]);
    return Number(row?.courses) > 0 && Number(row?.open) >= Number(row?.courses);
  }
  const [[row]] = await db.query(
    `SELECT 1 AS yes FROM enrollments e WHERE e.tenant_id=? AND e.subscriber_id=? AND e.course_id=? AND ${live} LIMIT 1`,
    [tenantId, subscriberId, courseId]);
  return Boolean(row);
}

async function syncCourseEntitlements({
  tenantId, subscriberId, courses, branchId = null, source = 'admin', actor = null,
}, db) {
  if (!db) throw new Error('syncCourseEntitlements requires a transaction connection');
  const desired = new Map((courses || []).map(course => {
    const courseId = String(course.courseId || course.id || '');
    return [courseId, { courseId, ...accessPolicy(course.accessType, course.lectureLimit) }];
  }).filter(([courseId]) => courseId));
  const [existing] = await db.query(
    `SELECT course_id FROM enrollments
      WHERE tenant_id=? AND subscriber_id=? AND status='active' AND course_id IS NOT NULL FOR UPDATE`,
    [tenantId, subscriberId]
  );
  // A course the client paid for is never closed by a list (17 Dec 2026: «10 دفعوا ومش قادرين يفتحوا حاجة», every day). The client save re-syncs
  // the course list the screen sent, and a screen that held a stale or empty list — opened before the payment that granted the course, or a form
  // that never loaded the courses — closed every paid course with no reason written anywhere. Taking a paid course off is a decision with a reason
  // and its own door: «مسح كورس» / «تحويل» (lib/clientCourseActions.js), «قفل الكورس» (routes/core/content.js course-access), or a refund.
  const toRevoke = existing.filter(row => !desired.has(String(row.course_id)));
  const paid = toRevoke.length ? await paidCourseIds(db, { tenantId, subscriberId }) : new Set();
  const kept = [];
  for (const row of toRevoke) {
    if (paid.has(String(row.course_id))) { kept.push(String(row.course_id)); continue; }
    await revokeCourseEntitlement({ tenantId, subscriberId, courseId: row.course_id, source, actor }, db);
  }
  for (const course of desired.values()) {
    await grantCourseEntitlement({
      tenantId, subscriberId, courseId: course.courseId, accessType: course.mode,
      lectureLimit: course.lectureLimit, branchId, source, actor,
    }, db);
  }
  // Every course of a track, given one by one, is the track (lib/trackNaming.js).
  await nameCompletedTracks(db, { tenantId, subscriberId, actor });
  return { active: desired.size + kept.length, kept };
}

async function grantCourseSelections({
  tenantId, subscriberId, selections, branchId = null, source = 'admin', actor = null,
}, db) {
  if (!db) throw new Error('grantCourseSelections requires a transaction connection');
  const selected = (selections || []).filter(item => String(item.courseId || '').trim());
  const bundleIds = [...new Set(selected
    .map(item => String(item.courseId).trim())
    .filter(id => id.startsWith('bundle:'))
    .map(id => id.slice(7)))];
  const bundleCourses = new Map();
  if (bundleIds.length) {
    const [rows] = await db.query(
      `SELECT bc.bundle_id,bc.course_id FROM bundle_courses bc
       JOIN bundles b ON b.id=bc.bundle_id AND b.tenant_id=bc.tenant_id
       JOIN courses c ON c.id=bc.course_id AND c.tenant_id=bc.tenant_id AND c.deleted_at IS NULL
       WHERE bc.tenant_id=? AND bc.bundle_id IN (${bundleIds.map(() => '?').join(',')})`,
      [tenantId, ...bundleIds]
    );
    for (const row of rows) {
      const list = bundleCourses.get(row.bundle_id) || [];
      list.push(row.course_id);
      bundleCourses.set(row.bundle_id, list);
    }
  }
  const expanded = new Map();
  for (const item of selected) {
    const id = String(item.courseId).trim();
    if (id.startsWith('bundle:')) {
      await assertLearningPrerequisites({
        tenantId, subscriberId, subjectType: 'bundle', subjectId: id.slice(7),
      }, db);
    }
    const explicitLimit = item.videoCount ?? item.lectureLimit ?? null;
    const policy = accessPolicy(item.accessType, explicitLimit);
    const bundleId = id.startsWith('bundle:') ? id.slice(7) : null;
    const ids = bundleId ? (bundleCourses.get(bundleId) || []) : [id];
    // The ratio travels per selection, and only where no explicit limit was
    // named. A bundle spreads it across every course it contains, which is what
    // "half paid" should mean for a diploma: half of each course, not all of
    // the first half of them.
    for (const courseId of ids) {
      expanded.set(courseId, {
        courseId, bundleId, ...policy,
        explicitLimit, paidRatio: item.paidRatio ?? null,
      });
    }
  }
  for (const course of expanded.values()) {
    await grantCourseEntitlement({
      tenantId, subscriberId, courseId: course.courseId, accessType: course.mode,
      lectureLimit: course.explicitLimit == null ? null : course.lectureLimit,
      paidRatio: course.paidRatio,
      branchId, bundleId: course.bundleId, source, actor,
    }, db);
  }
  await nameCompletedTracks(db, { tenantId, subscriberId, actor });
  return { granted: expanded.size, courseIds: [...expanded.keys()] };
}

module.exports = {
  DEFAULT_ACCESS_MONTHS,
  accessPolicy,
  itemAccessOpen,
  paidCourseIds,
  grantCourseEntitlement,
  grantCourseSelections,
  revokeCourseEntitlement,
  syncCourseEntitlements,
};
