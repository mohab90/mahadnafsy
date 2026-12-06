'use strict';
// The small rules of every department's report page (lib/teamHubKit.js) and the two new departments' own (lib/teamHubBranch.js, lib/teamHubMarketing.js),
// on known values — no database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-0123456789abcdef';
const kit = require('../lib/teamHubKit');
const { heldInPeriod } = require('../lib/teamHubBranch');
const { marketingCodes } = require('../lib/teamHubMarketing');

test('a share has one decimal and is null with no whole; the change is a whole percent and null with nothing before', () => {
  assert.equal(kit.pct(1, 3), 33.3); assert.equal(kit.pct(5, 0), null);
  assert.equal(kit.change(150, 100), 50); assert.equal(kit.change(50, 100), -50); assert.equal(kit.change(10, 0), null); assert.equal(kit.change(10, null), null);
});

test('the period before is the same length, ending the day before', () => {
  assert.deepEqual(kit.previousRange('2026-11-01', '2026-11-25'), { from: '2026-10-07', to: '2026-10-31' });
  assert.deepEqual(kit.previousRange('2026-03-01', '2026-03-01'), { from: '2026-02-28', to: '2026-02-28' });
});

test('the rank is by the figure, highest first, ties share it, nothing or zero has none', () => {
  const rows = [{ v: 5 }, { v: 9 }, { v: 5 }, { v: 0 }, { v: null }];
  kit.rank(rows, 'v');
  assert.deepEqual(rows.map(row => row.rank), [2, 1, 2, null, null]);
});

test('a card carries its trend only when there was a period before', () => {
  assert.equal(kit.kpi('k', 'ك', 120, 'int', { before: 100 }).change, 20);
  assert.equal(kit.kpi('k', 'ك', 120, 'int').change, null);
  assert.equal(kit.kpi('k', 'ك', 1, 'int', { goodWhenUp: false }).goodWhenUp, false);
});

test('a line has one zero-filled point per day, and one per month past two months', () => {
  const days = kit.daySeries('2026-11-01', '2026-11-05', [{ k: '2026-11-02', v: 3, v2: 1 }, { k: '2026-11-05', v: '7' }], { second: true });
  assert.equal(days.unit, 'day');
  assert.deepEqual(days.points.map(point => [point.key, point.value, point.second]), [
    ['2026-11-01', 0, 0], ['2026-11-02', 3, 1], ['2026-11-03', 0, 0], ['2026-11-04', 0, 0], ['2026-11-05', 7, 0]]);
  const months = kit.daySeries('2026-08-01', '2026-11-05', [{ k: '2026-08-03', v: 2 }, { k: '2026-08-20', v: 3 }, { k: '2026-11-01', v: 1 }]);
  assert.equal(months.unit, 'month');
  assert.deepEqual(months.points.map(point => [point.key, point.value]), [['2026-08', 5], ['2026-09', 0], ['2026-10', 0], ['2026-11', 1]]);
  assert.equal(months.points[0].second, undefined, 'no second figure unless asked');
});

test('an alert is there only when its count is above zero', () => {
  assert.deepEqual(kit.alertIf(0, { key: 'x' }), []); assert.deepEqual(kit.alertIf(null, { key: 'x' }), []);
  assert.deepEqual(kit.alertIf('2', { key: 'x' }), [{ key: 'x' }]);
});

test('a running round held the lectures between the two days; one not started held none; a finished one counts its marked sessions', () => {
  // Saturday 7 Nov 2026 start, weekly: by Saturday 21 Nov three lectures (7, 14, 21), by the day before 15 Nov two.
  const round = { status: 'ACTIVE', start_date: '2026-11-07', postponed_weeks_json: '[]' };
  assert.equal(heldInPeriod(round, '2026-11-15', '2026-11-21'), 1);
  assert.equal(heldInPeriod(round, '2026-11-01', '2026-11-21'), 3);
  assert.equal(heldInPeriod({ ...round, start_date: '2026-12-05' }, '2026-11-01', '2026-11-30'), 0);
  assert.equal(heldInPeriod({ ...round, status: 'FINISHED', current_lecture: 21 }, '2026-11-01', '2026-11-30', 4), 4);
  // attendance taken for more sessions than the weeks ticked held: the sessions count (L4)
  assert.equal(heldInPeriod(round, '2026-11-15', '2026-11-21', 3), 3);
  assert.equal(heldInPeriod(round, '2026-11-01', '2026-11-21', 1), 3);
});

test('the marketing spend is the MARKETING category and any category of the institute\'s list named for marketing or ads', () => {
  const codes = marketingCodes([{ code: 'RENT', label: 'إيجار' }, { code: 'ADS_FB', label: 'إعلانات فيسبوك' }, { code: 'MKT', label: 'تسويق' }, { code: 'OTHER', label: 'أخرى' }]);
  assert.deepEqual(codes.sort(), ['ADS_FB', 'MARKETING', 'MKT']);
  assert.deepEqual(marketingCodes([]), ['MARKETING']);
});
