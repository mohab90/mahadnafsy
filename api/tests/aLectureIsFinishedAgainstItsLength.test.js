'use strict';
// 7 Dec 2026 review, B8/S4/L7. Every one of the 2,589 lectures on live had no length, so «watched to the end» was whatever the browser said; the
// editor saved a length it could not read as 0; and the clock that bounds watch time ran per lecture, so ten tabs finished ten lectures at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install, run } = require('./_routeHarness');

const harness = install();
const ADMIN = { id: 'st-admin', role: 'admin' };
const { allowedWatchSeconds, lectureLength, recordLectureProgress, FIRST_SAVE_SECONDS } = require('../lib/learningProgress');

test('the length is the editor\'s; the player\'s is learnt only when the lecture has none, and never shortens one it has', () => {
  assert.deepEqual(lectureLength(0, 1800), { seconds: 1800, learn: 1800 });
  assert.deepEqual(lectureLength(1800, 60), { seconds: 1800, learn: 0 });
  assert.deepEqual(lectureLength(600, 1800), { seconds: 1800, learn: 0 });
  assert.deepEqual(lectureLength(0, 0), { seconds: 0, learn: 0 });
  assert.deepEqual(lectureLength(0, 'x'), { seconds: 0, learn: 0 });
  assert.deepEqual(lectureLength(0, 999999), { seconds: 0, learn: 0 }, 'a length past a day is not a video\'s');
});

test('the watch clock is the student\'s, across every lecture', () => {
  // A save on another lecture five seconds ago: this one may add about five seconds of video at 2x, not a whole save's worth.
  assert.ok(allowedWatchSeconds({ watch_seconds: 100, since: 600 }, 5) <= 100 + 5 * 2 + 1);
  // A first save right after a save elsewhere is not the minute and a half a resumed video gets.
  assert.ok(allowedWatchSeconds(null, 3) < FIRST_SAVE_SECONDS);
  assert.equal(allowedWatchSeconds(null, 3600), FIRST_SAVE_SECONDS);
  assert.equal(allowedWatchSeconds(null, null), FIRST_SAVE_SECONDS, 'a student\'s first save anywhere');
});

function lectureDb({ duration = 0, previous = null, sinceAny = null, calls = [] } = {}) {
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('LEFT JOIN enrollments')) {
        return [[{ id: 'lec-1', course_id: 'course-1', access_type: 'full', enrolled_at: '2026-01-01', duration_seconds: duration }]];
      }
      if (sql.includes('AS since_any')) return [[{ since_any: sinceAny }]];
      if (sql.includes('TIMESTAMPDIFF(SECOND, progress_saved_at')) return [previous ? [previous] : []];
      if (sql.includes('SELECT progress_pct')) {
        const insert = calls.find(call => call.sql.includes('INSERT INTO lecture_completions'));
        return [[{ progress_pct: insert.params[3], watch_seconds: insert.params[4], completed_at: null }]];
      }
      return [{ affectedRows: 1 }];
    },
  };
}

test('a lecture with no length anywhere may show progress but is not finished by saying so', async () => {
  const db = lectureDb({ previous: { watch_seconds: 0, since: 3600 } });
  const result = await recordLectureProgress({ tenantId: 't', subscriberId: 's', lectureId: 'lec-1', progress: 100, watchSeconds: 3000 }, db);
  assert.equal(result.progress, 99);
});

test('the player\'s length is learnt onto the lecture and the 80% mark is checked against it', async () => {
  const early = lectureDb({ previous: { watch_seconds: 0, since: 60 }, sinceAny: 60 });
  const tooSoon = await recordLectureProgress({ tenantId: 't', subscriberId: 's', lectureId: 'lec-1', progress: 100, watchSeconds: 1800, durationSeconds: 1800 }, early);
  assert.ok(tooSoon.progress < 100, 'a minute after the last save, half an hour is not watched');
  const learn = early.calls.find(call => /^UPDATE course_lectures cl JOIN courses c/.test(call.sql.trim()));
  assert.ok(learn, 'the length is kept on the lecture');
  assert.deepEqual(learn.params, ['t', 1800, 'lec-1']);
  assert.match(learn.sql, /COALESCE\(cl\.duration_seconds,0\)=0/, 'only when it has none');
  // course_lectures has no tenant_id column on the live database (8 Dec 2026: «Unknown column 'tenant_id'» on ~17,000 saves): the tenant is the course's.
  assert.match(learn.sql, /c\.tenant_id=\?/);
  assert.doesNotMatch(learn.sql, /cl\.tenant_id|WHERE[^]*[^.]tenant_id/, 'the lecture is scoped through its course, never by a tenant_id of its own');

  const later = lectureDb({ previous: { watch_seconds: 1430, since: 15 }, sinceAny: 15 });
  const watched = await recordLectureProgress({ tenantId: 't', subscriberId: 's', lectureId: 'lec-1', progress: 100, watchSeconds: 1450, durationSeconds: 1800 }, later);
  assert.equal(watched.progress, 100, '24 of 30 minutes watched by the clock');
});

test('a lecture that has a length does not take a shorter one from the player', async () => {
  const db = lectureDb({ duration: 1800, previous: { watch_seconds: 100, since: 15 }, sinceAny: 15 });
  const result = await recordLectureProgress({ tenantId: 't', subscriberId: 's', lectureId: 'lec-1', progress: 100, watchSeconds: 130, durationSeconds: 120 }, db);
  assert.ok(result.progress < 100);
  assert.ok(!db.calls.some(call => /^UPDATE course_lectures/.test(call.sql)));
});

test('the editor refuses a length it cannot read, and an empty one keeps the length the lecture has', async () => {
  const lmsAdmin = require('../routes/lms-admin');
  harness.state.answer = sql => (/FROM courses WHERE id=\?/.test(sql) ? [{ id: 'c1' }] : undefined);
  const body = extra => ({ courseId: 'c1', title: 'محاضرة', lectureType: 'live', ...extra });
  const unreadable = await run(lmsAdmin, 'POST', '/api/admin/lectures', { as: ADMIN, harness, body: body({ duration: 'https://youtu.be/x' }) });
  assert.equal(unreadable.status, 400);
  assert.equal(unreadable.body.code, 'DURATION_UNREADABLE');

  for (const [text, seconds] of [['45', 2700], ['45:30', 2730], ['1:05:00', 3900]]) {
    harness.calls.length = 0;
    const saved = await run(lmsAdmin, 'POST', '/api/admin/lectures', { as: ADMIN, harness, body: body({ duration: text }) });
    assert.equal(saved.status, 200, text);
    const insert = harness.calls.find(call => call.sql.startsWith('INSERT INTO course_lectures'));
    assert.equal(insert.params[7], seconds, text);
  }
  harness.calls.length = 0;
  await run(lmsAdmin, 'POST', '/api/admin/lectures', { as: ADMIN, harness, body: body({ duration: '' }) });
  const insert = harness.calls.find(call => call.sql.startsWith('INSERT INTO course_lectures'));
  assert.equal(insert.params[7], 0);
  assert.match(insert.sql, /duration_seconds=IF\(VALUES\(duration_seconds\)>0, VALUES\(duration_seconds\), duration_seconds\)/);
});
