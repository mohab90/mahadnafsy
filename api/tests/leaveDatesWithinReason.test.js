'use strict';
// 25 Nov 2026 (comparison report, S6): a leave dated 2020 was accepted. A new leave is asked for within a year behind today and two ahead.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertLeaveWithinReason } = require('../lib/hrPolicy');

const TODAY = '2026-11-25';
const refused = (a, b) => assert.throws(() => assertLeaveWithinReason(a, b, TODAY), error => error.statusCode === 400);

test('a leave this week, a sick day entered a month late, and a leave next year are accepted', () => {
  for (const [a, b] of [['2026-11-26', '2026-11-30'], ['2026-10-20', '2026-10-21'], ['2027-06-01', '2027-06-15'], ['2025-11-25', '2025-11-26']]) assert.doesNotThrow(() => assertLeaveWithinReason(a, b, TODAY));
});
test('2020, and a far-off year, are refused', () => {
  refused('2020-03-01', '2020-03-05');
  refused('2025-11-20', '2025-11-21');
  refused('2099-01-01', '2099-01-02');
  refused('2026-12-01', '2029-01-01');
});
