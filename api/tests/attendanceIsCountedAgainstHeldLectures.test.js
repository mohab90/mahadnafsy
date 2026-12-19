'use strict';

// Live test, 17 Dec 2026: the attendance sheet read «1 جلسة · 418%» for DBT round 3019 and its students «غاب 5 من 6» while the round was at its
// first lecture — a client's attended count carried from an earlier round stood as the denominator for everyone. Attendance is now counted against
// the lectures the round has HELD (roundHeldLectures), the share capped at 100%, absences only of held lectures — one rule (attendanceAgainstHeld)
// for the sheet, its CSV, «عملاء في خطر» and the absence follow-up.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { attendanceAgainstHeld } = require('../lib/daqqiLecture');
const { riskOf } = require('../lib/clientsAtRisk');

test('a count above the held lectures never reads above 100% nor as absences of lectures not held', () => {
  assert.deepEqual(attendanceAgainstHeld(5, 1), { held: 1, attended: 1, absent: 0, pct: 100, recordedAbove: 4 });
  assert.deepEqual(attendanceAgainstHeld(1, 6), { held: 6, attended: 1, absent: 5, pct: 17, recordedAbove: 0 });
  assert.deepEqual(attendanceAgainstHeld(0, 0), { held: 0, attended: 0, absent: 0, pct: null, recordedAbove: 0 });
  assert.deepEqual(attendanceAgainstHeld('3', '4'), { held: 4, attended: 3, absent: 1, pct: 75, recordedAbove: 0 });
  assert.deepEqual(attendanceAgainstHeld(null, -2), { held: 0, attended: 0, absent: 0, pct: null, recordedAbove: 0 });
});

test('«عملاء في خطر» counts absences against the held lectures', () => {
  assert.equal(riskOf({ sessions: 1, attended: 0 }).missed, 1);
  assert.equal(riskOf({ sessions: 1, attended: 5 }).missed, 0);
  assert.deepEqual(riskOf({ sessions: 3, attended: 1, owed: 100 }).reasons, ['غاب 2 محاضرات', 'عليه 100 ج.م']);
});

test('every place that shows attendance asks the one rule, with the held lectures as denominator', () => {
  const routes = read('api/routes/daqqi-rounds.js');
  assert.match(routes, /attendanceAgainstHeld\(a\.attended_lectures, totalSessions\)/);
  assert.match(routes, /attendanceAgainstHeld\(a\.attended_lectures, total\)/);
  assert.doesNotMatch(routes, /Math\.round\(\(Number\(a\.attended_lectures \|\| 0\) \/ total/);
  assert.match(read('api/lib/clientsAtRisk.js'), /new Map\(rounds\.map\(round => \[round\.id, roundHeldLectures\(round\)\]\)\)/);
  const followUp = read('api/lib/dokkiAbsenceFollowUp.js');
  assert.match(followUp, /attendanceAgainstHeld\(row\.attended_lectures, roundHeldLectures\(row\)\)/);
  assert.doesNotMatch(followUp, /MAX\(x\.attended_lectures\)/);
  assert.match(read('admin/pages/dashboard/tabs/daqqi/DaqqiRoundRow.tsx'), /sessions: roundLecture\(round\)/);
});
