'use strict';

const { pool } = require('./db');
const { resolveLectureAccess } = require('./learningAccess');

// The browser saves every 15 seconds of playback; these bound what one save
// may add. A first save may credit a minute and a half — a player that
// started where it left off last time on another device, say.
const FIRST_SAVE_SECONDS = 90;
const MAX_SPEED = 2;
// Slack for a save that arrives a moment late is a share of the time since the last one, capped: a flat half minute per save let a caller who saves every second
// be credited ~32 seconds for each (25 Nov 2026, comparison report F14); now the credit cannot outrun about 2.1 seconds of video per second that passed.
const SLACK_SECONDS = 30;
const SLACK_SHARE = 0.1;

const grows = since => since * MAX_SPEED + Math.min(SLACK_SECONDS, Math.ceil(since * SLACK_SHARE));

/**
 * The most watch time the next save may bring the stored figure to.
 * `sinceAny` is the seconds since the student's last save on ANY lecture: one person plays one video at a time, and a clock kept per lecture let ten
 * tabs each finish a lecture in the time of one (7 Dec 2026 review, L7).
 */
function allowedWatchSeconds(previous, sinceAny = null) {
  const lastAnywhere = sinceAny === null || sinceAny === undefined ? null : Math.max(0, Number(sinceAny));
  if (!previous) return lastAnywhere === null ? FIRST_SAVE_SECONDS : Math.min(FIRST_SAVE_SECONDS, grows(lastAnywhere));
  // Saved before this was kept: its figure stands, the next save is measured.
  if (previous.since === null || previous.since === undefined) return Infinity;
  const since = lastAnywhere === null ? Math.max(0, Number(previous.since)) : Math.min(lastAnywhere, Math.max(0, Number(previous.since)));
  return Number(previous.watch_seconds || 0) + grows(since);
}

/**
 * How long the lecture is. The editor's figure when it has one; else the length the player reports, learnt onto the lecture the first time — on 7 Dec
 * 2026 every one of the 2,589 lectures on live had none, so «watched to the end» was whatever the browser said (review, B8/S4). A length the player
 * reports can only lengthen the check, never shorten one the lecture already holds.
 */
function lectureLength(stored, reported) {
  const known = Math.max(0, Math.floor(Number(stored) || 0));
  const told = Math.floor(Number(reported) || 0);
  const fromPlayer = told >= 1 && told <= 86400 ? told : 0;
  return { seconds: Math.max(known, fromPlayer), learn: known === 0 && fromPlayer > 0 ? fromPlayer : 0 };
}

async function recordLectureProgress({
  tenantId, subscriberId, lectureId, progress, watchSeconds = 0, durationSeconds: reportedDuration = 0,
}, db = pool) {
  const requestedProgress = Math.min(100, Math.max(0, Number(progress) || 0));
  const normalizedWatchSeconds = Math.min(86400, Math.max(0, Math.floor(Number(watchSeconds) || 0)));
  const access = await resolveLectureAccess({ tenantId, subscriberId, lectureId }, db);
  if (!access.accessible) {
    const error = new Error(`Lecture access denied: ${access.reason}`);
    error.statusCode = 403;
    throw error;
  }
  const length = lectureLength(access.lecture.duration_seconds, reportedDuration);
  const durationSeconds = length.seconds;
  if (length.learn) {
    // course_lectures has no tenant_id of its own: the tenant is its course's. Filtering on cl.tenant_id answered «Unknown column» on every save of a lecture
    // with no length yet — about 17,000 lost saves on 7–8 Dec 2026 (the API log).
    await db.query(
      `UPDATE course_lectures cl JOIN courses c ON c.id=cl.course_id AND c.tenant_id=?
          SET cl.duration_seconds=? WHERE cl.id=? AND COALESCE(cl.duration_seconds,0)=0`,
      [tenantId, length.learn, lectureId]);
  }
  // What the browser says is how far into the video it is, and a seek moves
  // that as far as anyone likes: «watched 80%» was one request away. The time
  // credited grows only as fast as time passes since the last save — twice
  // as fast, for a video played at 2x, plus half a minute of slack — so the
  // lecture is finished by watching it, however the player reports.
  const [previousRows] = await db.query(
    `SELECT watch_seconds, TIMESTAMPDIFF(SECOND, progress_saved_at, NOW()) AS since
       FROM lecture_completions WHERE tenant_id=? AND subscriber_id=? AND lecture_id=? LIMIT 1`,
    [tenantId, subscriberId, lectureId]);
  const previous = Array.isArray(previousRows) ? previousRows[0] : null;
  const [lastRows] = await db.query(
    `SELECT TIMESTAMPDIFF(SECOND, MAX(progress_saved_at), NOW()) AS since_any
       FROM lecture_completions WHERE tenant_id=? AND subscriber_id=?`,
    [tenantId, subscriberId]);
  const sinceAny = Array.isArray(lastRows) && lastRows[0] ? lastRows[0].since_any : null;
  const allowed = allowedWatchSeconds(previous, sinceAny);
  const creditedSeconds = Math.min(normalizedWatchSeconds, allowed);
  // With no length from the editor or the player, nothing checks the claim: it may show progress, but not finish the lecture.
  const verifiedProgress = durationSeconds > 0
    ? Math.min(requestedProgress, Math.floor((creditedSeconds / durationSeconds) * 100))
    : Math.min(requestedProgress, 99);
  const normalizedProgress = requestedProgress >= 100 && durationSeconds > 0
    ? (creditedSeconds >= Math.ceil(durationSeconds * 0.8) ? 100 : Math.min(verifiedProgress, 99))
    : verifiedProgress;
  await db.query(
    `INSERT INTO lecture_completions
       (id,subscriber_id,lecture_id,course_id,progress_pct,watch_seconds,completed_at,tenant_id,progress_saved_at)
     VALUES (UUID(),?,?,?,?,?,IF(?=100,NOW(),NULL),?,NOW())
     ON DUPLICATE KEY UPDATE progress_pct=GREATEST(progress_pct,VALUES(progress_pct)),
       watch_seconds=GREATEST(watch_seconds,VALUES(watch_seconds)),
       completed_at=IF(GREATEST(progress_pct,VALUES(progress_pct))=100,COALESCE(completed_at,NOW()),completed_at),
       progress_saved_at=NOW(),
       tenant_id=VALUES(tenant_id)`,
    [subscriberId, lectureId, access.lecture.course_id, normalizedProgress, creditedSeconds, normalizedProgress, tenantId]
  );
  const [[saved]] = await db.query(
    `SELECT progress_pct,watch_seconds,completed_at FROM lecture_completions
      WHERE tenant_id=? AND subscriber_id=? AND lecture_id=? LIMIT 1`,
    [tenantId, subscriberId, lectureId]
  );
  return {
    courseId: access.lecture.course_id,
    progress: Number(saved?.progress_pct ?? normalizedProgress),
    watchSeconds: Number(saved?.watch_seconds ?? normalizedWatchSeconds),
    completedAt: saved?.completed_at || null,
  };
}

module.exports = { recordLectureProgress, allowedWatchSeconds, lectureLength, FIRST_SAVE_SECONDS, MAX_SPEED, SLACK_SECONDS };
