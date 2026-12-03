'use strict';

// 3 Dec 2026, the owner: «متغيرش عدد محاضرات الكورس غير لما بنضغط ان المحاضرة اشتغلت او مشتغلتش … ولو عدي اسبوع ومتحطش اشتغلت او لاء اعمل علامه مهم».
// The lecture a running round is on is the weeks marked held; a past week nobody marked shows, and is overdue a week after its day.

const test = require('node:test');
const assert = require('node:assert/strict');

const { roundFigures, roundHeldLectures, roundMarks } = require('../lib/daqqiLecture');
const { heldSessions } = require('../lib/instructorPay');

const TODAY = '2026-10-13'; // a Tuesday; sessions on Tuesdays 22/9, 29/9, 6/10, 13/10
const row = extra => ({ status: 'ACTIVE', start_date: '2026-09-22', current_lecture: 1, postponed_weeks_json: '[]', held_weeks_json: '[]', ...extra });

test('no marks: no lecture counted, the past weeks are unmarked and the old ones overdue', () => {
  const figures = roundFigures(row(), TODAY);
  assert.equal(figures.lecture, 0);
  assert.equal(figures.unmarkedCount, 4);
  assert.equal(figures.overdueCount, 2, '22/9 and 29/9 are more than a week back; 6/10 is exactly a week');
  assert.deepEqual(figures.sessions.map(s => s.state), ['unmarked', 'unmarked', 'unmarked', 'unmarked']);
});

test('each mark moves the count, and only a held mark', () => {
  const figures = roundFigures(row({ held_weeks_json: '["2026-09-21","2026-09-28"]', postponed_weeks_json: '["2026-10-05"]' }), TODAY);
  assert.equal(figures.lecture, 2);
  assert.deepEqual(figures.sessions.map(s => s.state), ['held', 'held', 'postponed', 'unmarked']);
  assert.equal(figures.overdueCount, 0);
});

test('this week marked before its day counts; a later week does not', () => {
  const marks = roundMarks('2026-09-22', [], ['2026-10-12', '2026-10-19'], '2026-10-12');
  assert.equal(marks.held, 1);
});

test('a finished round keeps the lectures recorded on it', () => {
  assert.equal(roundHeldLectures(row({ status: 'FINISHED', current_lecture: 8 }), TODAY), 8);
});

test('the lecturer fee follows the same marks', () => {
  const sessions = heldSessions(row({ held_weeks_json: '["2026-09-28"]' }), TODAY);
  assert.deepEqual(sessions, [{ week: '2026-09-28', date: '2026-09-29' }]);
});
