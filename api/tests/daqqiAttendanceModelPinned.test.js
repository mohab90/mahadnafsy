'use strict';
/**
 * «كشف الحضور» (DaqqiAttendanceTab.tsx): the colour of a percentage, the search, the average and the query were written in the component. They are a model now
 * (tabs/daqqi-attendance/attendanceModel.ts), run here at their edges: 60 and 80 exactly, no figure yet, an empty search.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/daqqi-attendance/attendanceModel.ts');
const skip = !m && 'admin dependencies are not installed here';
const att = (name, phone, pct) => ({ subscriberId: name, name, phone, bookedAt: '', amountPaid: 0, attendedLectures: 0, absentLectures: 0, attendancePct: pct });
const round = (id, over = {}) => ({ id, code: `R-${id}`, courseId: 'c', instructorName: 'د. منى', receptionName: '', dayOfWeek: '', startDate: '', timeSlot: '', status: 'active', totalSessions: 8, attendeeCount: 2, attendees: [att('علي', '0100', 90), att('سارة', '0111', 50)], ...over });

test('80 and over is good, 60 and over is watched, below is red, and no figure is grey — at the exact edges', { skip }, () => {
  assert.match(m.pctColor(80), /emerald/);
  assert.match(m.pctColor(79), /yellow/);
  assert.match(m.pctColor(60), /yellow/);
  assert.match(m.pctColor(59), /red/);
  assert.match(m.pctColor(0), /red/);
  assert.match(m.pctColor(null), /gray/);
  assert.deepEqual([80, 79, 60, 59, null].map(m.pctBarColor), ['bg-emerald-500', 'bg-yellow-500', 'bg-yellow-500', 'bg-red-500', 'bg-red-500']);
});

test('the search finds a round by its code, its instructor or one of its attendees by name or phone; an empty one keeps all', { skip }, () => {
  const rounds = [round('1'), round('2', { code: 'XY-9', instructorName: 'أ. هالة', attendees: [att('نور', '0122', 70)] })];
  assert.equal(m.searchRounds(rounds, '').length, 2);
  assert.equal(m.searchRounds(rounds, '   ').length, 2, 'spaces are no search');
  assert.deepEqual(m.searchRounds(rounds, 'xy-9').map(r => r.id), ['2'], 'any case');
  assert.deepEqual(m.searchRounds(rounds, 'هالة').map(r => r.id), ['2']);
  assert.deepEqual(m.searchRounds(rounds, 'سارة').map(r => r.id), ['1']);
  assert.deepEqual(m.searchRounds(rounds, '0122').map(r => r.id), ['2']);
  assert.deepEqual(m.searchRounds(rounds, 'nobody'), []);
});

test('the header counts the attendees and averages only those who have a figure; none yet is no average, not zero', { skip }, () => {
  assert.deepEqual(m.summaryOf([round('1')]), { totalAttendees: 2, avgPct: 70 });
  assert.deepEqual(m.summaryOf([round('1'), round('2', { attendeeCount: 1, attendees: [att('نور', '1', null)] })]), { totalAttendees: 3, avgPct: 70 }, 'a null is not a zero');
  assert.deepEqual(m.summaryOf([round('1', { attendees: [att('a', '1', null)], attendeeCount: 1 })]), { totalAttendees: 1, avgPct: null });
  assert.deepEqual(m.summaryOf([]), { totalAttendees: 0, avgPct: null });
});

test('the query names the branch and, when set, the status; a branch key is encoded; a round opens and closes', { skip }, () => {
  assert.equal(m.reportQuery('DAQQI', ''), '?branch=DAQQI');
  assert.equal(m.reportQuery('TAGAMOA', 'finished'), '?branch=TAGAMOA&status=finished');
  assert.equal(m.reportQuery('A&B', 'active'), '?branch=A%26B&status=active');
  const open = m.toggledSet(new Set(['a']), 'b');
  assert.deepEqual([...open], ['a', 'b']);
  assert.deepEqual([...m.toggledSet(open, 'a')], ['b']);
  assert.deepEqual([...new Set(['a'])], ['a'], 'the old set is not changed in place');
  assert.equal(m.STATUS_AR.finished, 'منتهية');
});
