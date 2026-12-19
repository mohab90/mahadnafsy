'use strict';
/**
 * Two picks on /enroll that hold the same course (17 Dec 2026 live test): a course alone and a track that already includes it were both taken,
 * and the visitor was quoted — and would pay — for the course twice. The page no longer offers such a pair (shared/enrollmentOverlap.ts);
 * the server refuses it too, from the tenant's own bundle_courses rather than what the browser says a track holds.
 */

/** The first two picks ({ id, type: 'course'|'bundle' }) that share a course, given each track's courses, or null. */
function firstClash(picks, bundleCourses) {
  const coursesOf = pick => (pick.type === 'bundle' ? (bundleCourses.get(String(pick.id)) || []) : [String(pick.id)]);
  for (let i = 0; i < picks.length; i += 1) {
    const mine = new Set(coursesOf(picks[i]));
    for (let j = i + 1; j < picks.length; j += 1) {
      if (picks[j].type === picks[i].type && String(picks[j].id) === String(picks[i].id)) continue;
      if (coursesOf(picks[j]).some(id => mine.has(id))) return [picks[i], picks[j]];
    }
  }
  return null;
}

/** Reads the courses of the tracks among `picks` and answers firstClash. */
async function enrollmentClash(db, tenantId, picks) {
  const bundleIds = [...new Set(picks.filter(pick => pick.type === 'bundle').map(pick => String(pick.id)))];
  if (!picks.length || (bundleIds.length === 0)) return null;
  const [rows] = await db.query(
    `SELECT bundle_id, course_id FROM bundle_courses WHERE tenant_id=? AND bundle_id IN (${bundleIds.map(() => '?').join(',')})`,
    [tenantId, ...bundleIds]
  );
  const bundleCourses = new Map();
  for (const row of rows || []) {
    const key = String(row.bundle_id);
    if (!bundleCourses.has(key)) bundleCourses.set(key, []);
    bundleCourses.get(key).push(String(row.course_id));
  }
  return firstClash(picks, bundleCourses);
}

const clashMessage = ([a, b]) => ({
  code: 'ENROLLMENT_OVERLAP',
  error: `«${a.title || a.id}» و«${b.title || b.id}» فيهم نفس الكورس — اختار واحد بس منهم عشان متدفعش الكورس مرتين`,
});

module.exports = { firstClash, enrollmentClash, clashMessage };
