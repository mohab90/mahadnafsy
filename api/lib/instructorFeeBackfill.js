'use strict';

// The weeks a Dokki / Tagamoa round has marked held that produced no instructor fee: a lecturer whose rate was set (or approved) after the weeks were marked, so nothing was
// recorded at the time. Each is listed with what it would earn now by the instructor's CURRENT rate, or why it still earns nothing. Applying records the fees through the same
// function the screen uses (recordDeliveredLecture: one row per lecture, keyed by the round and the week, 'pending' for approval), so running it twice records nothing twice.

const { recordDeliveredLecture, instructorStaffId, instructorRate, lectureFee, lectureFeeProblem, parseWeeks } = require('./instructorPay');

/**
 * @returns {Promise<{ candidates: object[], recorded: number, skipped: object[] }>}
 */
async function backfillHeldWeeks(db, { tenantId, branch = null, apply = false, actor = null }) {
  const [rounds] = await db.query(
    `SELECT r.id, r.code, r.branch, r.course_id, r.instructor_id, r.instructor_name, r.held_weeks_json
       FROM daqqi_rounds r WHERE r.tenant_id = ? AND r.status IN ('ACTIVE', 'FINISHED')${branch ? ' AND r.branch = ?' : ''}`, branch ? [tenantId, branch] : [tenantId]);
  const candidates = [];
  const skipped = [];
  let recorded = 0;
  for (const round of rounds) {
    for (const week of parseWeeks(round.held_weeks_json)) {
      const sourceKey = `daqqi:${round.id}:${week}`;
      const [[have]] = await db.query('SELECT 1 AS ok FROM instructor_fees WHERE tenant_id = ? AND source_key = ? LIMIT 1', [tenantId, sourceKey]);
      if (have) continue;
      const staffId = await instructorStaffId(db, { tenantId, instructorId: round.instructor_id });
      const rate = staffId ? await instructorRate(db, { tenantId, staffId }) : null;
      const fee = lectureFee(rate, null, 'branch');
      const entry = { roundId: round.id, roundCode: round.code, branch: round.branch, week, sourceKey, instructor: round.instructor_name, staffId, fee: fee ? fee.total : null, currency: rate?.currency || 'EGP' };
      if (!staffId || !fee) { skipped.push({ ...entry, reason: staffId ? lectureFeeProblem(rate, 'branch') : 'no_staff' }); continue; }
      candidates.push(entry);
      if (apply) {
        const result = await recordDeliveredLecture(db, {
          tenantId, instructorId: round.instructor_id, courseId: round.course_id || null, roundId: round.id, sourceKey, date: week, actor, kind: 'branch',
          note: `محاضرة روند ${round.code || ''} — أسبوع ${week} (استرجاع)`.trim(),
        });
        if (result.recorded) recorded += 1;
      }
    }
  }
  return { candidates, recorded, skipped };
}

module.exports = { backfillHeldWeeks };
