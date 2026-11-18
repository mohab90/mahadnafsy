'use strict';
/**
 * «جدول الدقي» for the sales team (SalesDaqqiScheduleTab.tsx): its filters and its calendar week were written in the component. They are a model now
 * (tabs/sales-daqqi-schedule/salesScheduleModel.ts). The server already hides who sits in a round and any money; what is run here is the filter over what it sent.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/sales-daqqi-schedule/salesScheduleModel.ts');
const skip = !m && 'admin dependencies are not installed here';
const round = (id, over = {}) => ({ id, courseId: 'c1', courseTitle: 'علم نفس', instructorId: 'i1', instructorName: 'د. منى', dayOfWeek: 'السبت', timeSlot: '10:00 ص', lecture: 0, startDate: '2026-11-20', ...over });
const all = [round('a', { startDate: '2026-11-25' }), round('b', { courseId: 'c2', courseTitle: '', lecture: 1, dayOfWeek: 'الأحد', startDate: '2026-11-21' }), round('c', { instructorId: '', instructorName: '', lecture: 2, timeSlot: '2:00 م', startDate: '2026-11-22' })];

test('the filters narrow together, the earliest start comes first, and the input is left in its order', { skip }, () => {
  assert.deepEqual(m.filterRounds(all, m.NO_FILTERS).map(r => r.id), ['b', 'c', 'a']);
  assert.deepEqual(all.map(r => r.id), ['a', 'b', 'c'], 'not sorted in place');
  assert.deepEqual(m.filterRounds(all, { ...m.NO_FILTERS, course: 'c1' }).map(r => r.id), ['c', 'a']);
  assert.deepEqual(m.filterRounds(all, { ...m.NO_FILTERS, stage: '0' }).map(r => r.id), ['a'], 'a new round is lecture 0');
  assert.deepEqual(m.filterRounds(all, { ...m.NO_FILTERS, stage: '2' }).map(r => r.id), ['c']);
  assert.deepEqual(m.filterRounds(all, { ...m.NO_FILTERS, day: 'الأحد', slot: '10:00 ص' }).map(r => r.id), ['b']);
  assert.deepEqual(m.filterRounds(all, { ...m.NO_FILTERS, instructor: 'i1', stage: '2' }), [], 'the instructor and the stage must both match');
  assert.deepEqual(m.filterRounds([], m.NO_FILTERS), []);
  assert.equal(m.anyFilter(m.NO_FILTERS), false);
  assert.equal(m.anyFilter({ ...m.NO_FILTERS, stage: '0' }), true, 'stage 0 is a filter: «جديد»');
});

test('the options: each course and instructor once, a missing title shows the id, a round with no instructor adds none', { skip }, () => {
  assert.deepEqual(m.courseOptions(all), [['c1', 'علم نفس'], ['c2', 'c2']]);
  assert.deepEqual(m.instructorOptions(all), [['i1', 'د. منى']]);
  assert.deepEqual(m.courseOptions([]), []);
});

test('a calendar week is seven days with the weekday’s name, the number and the month, from the dates it is given', { skip }, () => {
  const names = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const days = m.weekDays(i => `2026-11-${String(15 + i).padStart(2, '0')}`, names);
  assert.equal(days.length, 7);
  assert.deepEqual(days[0], { dateStr: '2026-11-15', dayName: 'الأحد', dayNum: 15, month: 'نوفمبر' });
  assert.equal(days[6].dayName, 'السبت');
  const across = m.weekDays(i => ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'][i], names);
  assert.deepEqual([across[2].month, across[3].month, across[3].dayNum], ['ديسمبر', 'يناير', 1], 'a week across the new year');
});
