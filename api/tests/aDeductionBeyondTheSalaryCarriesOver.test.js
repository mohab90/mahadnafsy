'use strict';

// The owner, 14 Dec 2026 («خصومات أكبر من المرتب: الباقي يتنقل للشهر اللي بعده؟ مظبوط»): what the month's deductions take beyond its pay is not written off. The payslip
// takes what the pay can carry, says what is left, and the next month's run takes the rest.
const test = require('node:test');
const assert = require('node:assert/strict');
const { computePayrollLine } = require('../lib/payrollCalc');

const piasters = value => Math.round(value * 100);

test('deductions above the pay: net is zero, the rest is carried, and the payslip reconciles', () => {
  const line = computePayrollLine({ deduction_social_insurance: 400, deduction_tax: 300 }, { baseSalary: 3000, attendance: { absent_days: 12, absent_charged_days: 24 } });
  assert.equal(line.netSalary, 0);
  assert.equal(piasters(line.deductionCarried), piasters(100), '2,400 absence + 700 insurance and tax against 3,000');
  assert.equal(piasters(line.grossSalary - line.totalDeductions), piasters(line.netSalary), 'what the payslip took is what the pay could carry');
});

test('an advance waits behind them: it is carried as an advance, not as a deduction', () => {
  const line = computePayrollLine({ deduction_social_insurance: 500 }, { baseSalary: 3000, attendance: { absent_charged_days: 52 }, advanceDeduction: 1000 });
  assert.equal(piasters(line.deductionCarried), piasters(5200 + 500 - 3000));
  assert.equal(line.advanceApplied, 0);
  assert.equal(line.advanceCarried, 1000);
  assert.equal(piasters(line.grossSalary - line.totalDeductions), 0);
});

test('deductions within the pay carry nothing', () => {
  const line = computePayrollLine({ deduction_social_insurance: 400 }, { baseSalary: 3000, attendance: { absent_charged_days: 2 } });
  assert.equal(line.deductionCarried, 0);
  assert.equal(piasters(line.netSalary), piasters(3000 - 400 - 200));
});
