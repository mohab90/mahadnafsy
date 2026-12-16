'use strict';
// 14 Dec 2026, the owner: insurance and tax are entered by hand, and only an insured employee has insurance taken off.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computePayrollLine } = require('../lib/payrollCalc');

test('a structure marked not insured takes no insurance off, whatever amount is left in it; tax still applies', () => {
  const line = computePayrollLine({ is_insured: 0, deduction_social_insurance: 990, deduction_tax: 410 }, { baseSalary: 9000, attendance: {} });
  assert.equal(line.totalDeductions, 410);
});

test('an insured employee has the amount HR typed taken off', () => {
  const line = computePayrollLine({ is_insured: 1, deduction_social_insurance: 990, deduction_tax: 410 }, { baseSalary: 9000, attendance: {} });
  assert.equal(line.totalDeductions, 1400);
});
