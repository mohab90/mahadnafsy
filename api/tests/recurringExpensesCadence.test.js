'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// Run, not read (7 Dec 2026 review, B1/B2): the day each cadence falls due. Quarterly and yearly ones were saved and never posted, and a monthly
// one whose 08:00 window was missed waited for the same day next month.
const { dueDateOf } = require('../lib/recurringExpenseRun');

test('a monthly expense falls due on its day every month, and a missed day is still due until the next one', () => {
  const rent = { frequency: 'monthly', day_of_month: 5, created_on: '2026-01-10' };
  assert.equal(dueDateOf(rent, '2026-12-05'), '2026-12-05');
  assert.equal(dueDateOf(rent, '2026-12-06'), '2026-12-05', 'the day after a missed run, it is still December\'s');
  assert.equal(dueDateOf(rent, '2026-12-04'), '2026-11-05', 'before its day, the last one due is November\'s');
  assert.equal(dueDateOf(rent, '2027-01-02'), '2026-12-05', 'across the year');
});

test('quarterly and yearly ones count from the month they were made in', () => {
  const quarterly = { frequency: 'quarterly', day_of_month: 1, created_on: '2026-02-01' };
  assert.equal(dueDateOf(quarterly, '2026-05-01'), '2026-05-01');
  assert.equal(dueDateOf(quarterly, '2026-07-15'), '2026-05-01', 'June and July are not its months');
  assert.equal(dueDateOf(quarterly, '2026-08-03'), '2026-08-01');
  const yearly = { frequency: 'yearly', day_of_month: 10, created_on: '2025-03-01' };
  assert.equal(dueDateOf(yearly, '2026-03-10'), '2026-03-10');
  assert.equal(dueDateOf(yearly, '2026-12-06'), '2026-03-10');
  assert.equal(dueDateOf(yearly, '2027-03-09'), '2026-03-10');
});

test('nothing is due before the expense existed, and a cadence the table cannot hold is never due', () => {
  assert.equal(dueDateOf({ frequency: 'monthly', day_of_month: 1, created_on: '2026-12-03' }, '2026-12-06'), null, 'made after this month\'s day');
  assert.equal(dueDateOf({ frequency: 'monthly', day_of_month: 3, created_on: '2026-12-03' }, '2026-12-06'), '2026-12-03', 'made on its day');
  assert.equal(dueDateOf({ frequency: 'weekly', day_of_month: 1, created_on: '2026-01-01' }, '2026-12-06'), null);
  assert.equal(dueDateOf({ frequency: 'monthly', day_of_month: 31 }, '2026-02-28'), '2026-02-28', 'days past the 28th are the 28th');
});
