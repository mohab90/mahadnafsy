'use strict';
// 13 Dec 2026, the owner (decision 4): Friday each week, Eid al-Fitr 3 days, Eid al-Adha 4, Sham el-Nessim, the first day of Ramadan — nothing else.
const test = require('node:test');
const assert = require('node:assert/strict');
const { HOLIDAY_KINDS, daysOf } = require('../lib/officialHolidays');
const { evaluateMonth } = require('../lib/attendancePolicy');

test('the four holidays and their days are fixed', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(HOLIDAY_KINDS).map(([key, kind]) => [key, kind.days])), { EID_FITR: 3, EID_ADHA: 4, SHAM_NESSIM: 1, RAMADAN_FIRST: 1 });
  assert.deepEqual(daysOf({ kind: 'EID_ADHA', first_day: '2026-05-30' }), ['2026-05-30', '2026-05-31', '2026-06-01', '2026-06-02']);
});

test('a holiday with no punch is no absence; worked, it is overtime like a Friday', () => {
  const full = ['10:58', '18:35'];
  const r = evaluateMonth({
    policy: { weekend_days_json: [5], weekend_overtime_days: 1 }, month: '2026-04',
    punches: { '2026-04-14': full, '2026-04-15': ['12:00', '16:00'] }, firstDate: '2026-04-13', lastDate: '2026-04-16',
    holidays: new Map([['2026-04-13', 'شم النسيم'], ['2026-04-15', 'x']]),
  });
  const byDate = Object.fromEntries(r.days.map(day => [day.date, day]));
  assert.equal(byDate['2026-04-13'], undefined, 'no row on Sham el-Nessim');
  assert.equal(byDate['2026-04-14'].status, 'PRESENT');
  assert.equal(byDate['2026-04-15'].overtimeDays, 1);
  assert.equal(byDate['2026-04-16'].status, 'ABSENT');
  assert.equal(r.summary.absent, 1);
});
