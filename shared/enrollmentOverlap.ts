/**
 * Two picks on /enroll that hold the same course (17 Dec 2026 live test): «العلاج السلوكي المعرفي» alone and the track «التشخيص الإكلينيكي
 * والعلاج السلوكي المعرفي», which already includes it, could both be picked, and the visitor was quoted — and would pay — for the course twice.
 * A course a chosen track holds is not offered beside it, and a track that holds a chosen course is not offered beside it. The server refuses
 * the same pair (api/lib/enrollmentOverlap.js, held equal by api/tests/aCourseIsNotSoldTwiceInOneEnrolment.test.js).
 */
export type Pick = { key: string; kind: 'course' | 'bundle'; title?: string; courseIds: readonly string[] };

/** The courses a pick holds: a course is itself, a track its courses. */
export const coursesOf = (pick: Pick): string[] =>
  pick.kind === 'course' ? [pick.key.replace(/^course:/, '')] : [...pick.courseIds];

/** The chosen pick `candidate` shares a course with, or null. A pick never clashes with itself. */
export function clashWith(candidate: Pick, chosen: readonly Pick[]): Pick | null {
  const mine = new Set(coursesOf(candidate));
  return chosen.find(other => other.key !== candidate.key && coursesOf(other).some(id => mine.has(id))) || null;
}

/** The first two picks that share a course, or null. */
export function firstClash(chosen: readonly Pick[]): [Pick, Pick] | null {
  for (let i = 0; i < chosen.length; i += 1) {
    const other = clashWith(chosen[i], chosen.slice(i + 1));
    if (other) return [chosen[i], other];
  }
  return null;
}
