'use strict';

// «المحاضرات المؤجلة … تتحسب تأجيل بس، مش بتتحسب في عدد أسابيع الكورس» (24 Nov 2026):
// the schedule counts the lectures HELD. A postponed week is shown as a postponement,
// moves nothing on, and a week postponed ahead of today takes nothing off today.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { lectureToday, roundProgress, nextHeldSession, roundHeldLectures, isHeldSessionDay } = require('../lib/daqqiLecture');
const { ROOT } = require('./support/repo');

// A round that starts on Tuesday 22 Sep 2026: sessions 22/9, 29/9, 6/10, 13/10, 20/10 …
const START = '2026-09-22';

test('a postponed week is not a lecture', () => {
  assert.equal(lectureToday(START, [], '2026-10-13'), 4);
  assert.equal(lectureToday(START, ['2026-09-28'], '2026-10-13'), 3, 'the week of 29/9 was postponed');
  assert.equal(lectureToday(START, ['2026-09-28', '2026-10-05'], '2026-10-13'), 2, 'two in a row');
  assert.deepEqual(roundProgress(START, ['2026-09-28'], '2026-10-13'),
    { started: true, held: 3, postponed: 1, postponedTotal: 1 });
});

test('a week postponed ahead of today takes nothing off today', () => {
  // The old count was weeks − every postponement, so planning one next month cut today's lecture.
  assert.equal(lectureToday(START, ['2026-11-02'], '2026-10-13'), 4);
  assert.deepEqual(roundProgress(START, ['2026-11-02'], '2026-10-13'),
    { started: true, held: 4, postponed: 0, postponedTotal: 1 });
});

test('the postponed week itself: the round stays on the lecture last held', () => {
  // Today is 13/10, its week postponed: three held, the fourth not yet.
  assert.equal(lectureToday(START, ['2026-10-12'], '2026-10-13'), 3);
  // A first session postponed: not started on paper, but the round is on lecture 1.
  assert.equal(lectureToday(START, ['2026-09-21'], '2026-09-23'), 1);
  assert.equal(roundProgress(START, ['2026-09-21'], '2026-09-23').held, 0);
  assert.equal(lectureToday(START, [], '2026-09-21'), 0, 'not started');
});

test('a key filed under the Sunday before (the old UTC week key) is its Monday', () => {
  assert.equal(lectureToday(START, ['2026-09-27'], '2026-10-13'), 3);
  assert.equal(lectureToday(START, ['2026-09-29'], '2026-10-13'), 3, 'a session date names its week');
  assert.equal(lectureToday(START, ['nonsense'], '2026-10-13'), 4);
});

test('the next session steps over a postponed week and carries the held number', () => {
  assert.deepEqual(nextHeldSession(START, ['2026-10-12'], '2026-10-08'), { date: '2026-10-20', lecture: 4 });
  assert.equal(isHeldSessionDay(START, ['2026-10-12'], '2026-10-13'), false, 'no reminder for a postponed week');
  assert.equal(isHeldSessionDay(START, [], '2026-10-13'), true);
  assert.equal(isHeldSessionDay(START, [], '2026-10-14'), false, 'not a session day');
  assert.equal(isHeldSessionDay(START, [], '2026-09-15'), false, 'before the start');
});

test('the reports read held lectures from the dates; a finished round keeps its record', () => {
  const row = { status: 'ACTIVE', start_date: START, current_lecture: 1, postponed_weeks_json: '["2026-09-28"]' };
  assert.equal(roundHeldLectures(row, '2026-10-13'), 3, 'not the stale current_lecture column');
  assert.equal(roundHeldLectures({ ...row, start_date: new Date(`${START}T00:00:00Z`) }, '2026-10-13'), 3);
  assert.equal(roundHeldLectures({ ...row, status: 'FINISHED', current_lecture: 12 }, '2027-06-01'), 12);
});

function adminCalc() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'daqqiScheduleUtils.ts')],
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test('the admin counts the same, and reads the marks as the server does', { skip: !adminCalc() }, () => {
  const { calcCurrentLecture, roundLecture } = adminCalc();
  for (const today of ['2026-09-23', '2026-10-13', '2026-10-20', '2026-11-30']) {
    for (const postponed of [[], ['2026-09-28'], ['2026-10-12', '2026-11-02'], ['2026-09-27'], ['2099-01-05']]) {
      assert.equal(calcCurrentLecture(START, postponed, today), lectureToday(START, postponed, today) || 1, `${today} ${postponed}`);
    }
  }
  // A finished round reads the server figure; a running one the weeks marked held (3 Dec 2026), counted the server's way.
  assert.equal(roundLecture({ startDate: START, postponedWeeks: [], status: 'finished', lecture: 7 }), 7);
  const { roundMarks: serverMarks } = require('../lib/daqqiLecture');
  const heldWeeks = ['2026-09-21', '2026-09-28'];
  assert.equal(roundLecture({ startDate: START, postponedWeeks: [], heldWeeks, status: 'active', lecture: 7 }), serverMarks(START, [], heldWeeks).held);
});
