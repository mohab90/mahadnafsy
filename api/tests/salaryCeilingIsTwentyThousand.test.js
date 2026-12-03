'use strict';
// The owner, 3 Dec 2026: the fixed salary is at most 20,000 a month, and an advance at most the salary itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { salaryCeilingRefusal, advanceCapRefusal } = require('../lib/hrLimits');

test('a fixed salary over 20,000 is refused, 20,000 is kept', () => {
  assert.equal(salaryCeilingRefusal({ base_salary: 15000, housing_allowance: 5000 }), null);
  assert.equal(salaryCeilingRefusal({ base_salary: 15000, housing_allowance: 5001 }).code, 'SALARY_ABOVE_CEILING');
});

test('an advance is at most the salary', () => {
  assert.equal(advanceCapRefusal(8000, { salary: 8000, cap: 8000, fourEyesAbove: 4000 }), null);
  assert.ok(advanceCapRefusal(8001, { salary: 8000, cap: 8000, fourEyesAbove: 4000 }));
});
