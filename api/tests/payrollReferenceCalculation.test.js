'use strict';
// 14 Nov 2026, the owner: «أنا بحسبها بإيدي تطلع غير اللي أنت حاسبها». A payslip is worked out twice here — by lib/payrollCalc.js and by an independent hand calculation written from
// the rules (tests/support/payrollReference.js) — over a grid of months and cases, and the two must agree to the piaster, line by line. The payslip is what a person can check
// with a calculator: every line is a figure rounded to the piaster and the net is the lines added up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { computePayrollLine, ABSENCE_CHARGED_DAYS_SQL } = require('../lib/payrollCalc');
const { employmentWindow } = require('../lib/payrollProration');
const { referencePayslip, paidDaysOf, piasters } = require('./support/payrollReference');

const cents = value => Math.round(Number(value) * 100 + 1e-7);

// What the SQL of the run gives for the day records of a scenario (the attendance statuses are summed there; the integration test checks that part against a database).
function attendanceOf(s) {
  const typed = (s.typedAbsenceDays || []).reduce((a, b) => a + b, 0);
  const absences = (s.unexcusedAbsences || 0) + (s.excusedAbsences || 0) + (s.typedAbsenceDays || []).length;
  return {
    absent_days: absences,
    unexcused_absent_days: (s.unexcusedAbsences || 0) + (s.typedAbsenceDays || []).length,
    absent_charged_days: 2 * (s.unexcusedAbsences || 0) + (s.excusedAbsences || 0) + typed + 0.5 * (s.halfDays || 0),
    unpaid_leave_days: s.unpaidLeaveDays || 0,
    late_minutes: s.lateMinutes || 0,
    late_deduction_days: s.lateTierDays || 0,
    overtime_days: s.overtimeDays || 0,
  };
}

function codeSlip(s) {
  const emp = { housing_allowance: s.housing, transport_allowance: s.transport, food_allowance: s.food, other_fixed: s.other, deduction_social_insurance: s.social, deduction_tax: s.tax };
  return computePayrollLine(emp, {
    baseSalary: s.base, paidDays: s.paidDays, workdayMinutes: 480, attendance: attendanceOf(s), advanceDeduction: s.advance || 0,
    instructorEarnings: s.teachingFees || 0, commission: s.commission || 0, bonus: s.bonus || 0, deduction: s.deduction || 0,
  });
}

const FULL = { base: 9000, housing: 900, transport: 450, food: 300, other: 150, social: 990, tax: 410 };
const SCENARIOS = {
  'a full month, nothing else': { ...FULL },
  'one absence without permission (two days)': { ...FULL, unexcusedAbsences: 1 },
  'one absence with permission (one day)': { ...FULL, excusedAbsences: 1 },
  'three absences, mixed, and a half day': { ...FULL, unexcusedAbsences: 1, excusedAbsences: 2, halfDays: 1 },
  'an absence HR typed half a day on': { ...FULL, typedAbsenceDays: [0.5] },
  'lateness in minutes (an old row)': { ...FULL, lateMinutes: 47 },
  'lateness in tiers (a quarter and a half day)': { ...FULL, lateTierDays: 0.75 },
  'minutes and tiers together': { ...FULL, lateMinutes: 13, lateTierDays: 0.25 },
  'Friday worked, one and a half days of overtime': { ...FULL, overtimeDays: 1.5 },
  'unpaid leave, three days': { ...FULL, unpaidLeaveDays: 3 },
  'an advance the salary carries': { ...FULL, advance: 1500 },
  'bonus and a manager deduction': { ...FULL, bonus: 1234.56, deduction: 321.09 },
  'commission and teaching fees': { ...FULL, commission: 777.77, teachingFees: 2345.67 },
  'an odd salary that does not divide by 30': { ...FULL, base: 7777, housing: 333.33, transport: 111.11, social: 855.47, tax: 143.21, unexcusedAbsences: 1, lateMinutes: 19 },
  'everything at once': { ...FULL, base: 8333.33, unexcusedAbsences: 2, excusedAbsences: 1, halfDays: 2, lateMinutes: 31, lateTierDays: 0.5, overtimeDays: 2, advance: 900, bonus: 250.5, deduction: 99.99, commission: 100.1, teachingFees: 640.4, unpaidLeaveDays: 1 },
  'deductions larger than the pay: the advance waits, the net is zero': { ...FULL, base: 3000, housing: 0, transport: 0, food: 0, other: 0, social: 400, tax: 300, unexcusedAbsences: 12, advance: 5000 },
};
const PAID_DAYS = {
  'whole month': 30,
  'joined on the 16th of a 30-day month': paidDaysOf({ year: 2027, month: 6, hire: '2027-06-16' }),
  'left on the 10th of a 31-day month': paidDaysOf({ year: 2027, month: 7, leave: '2027-07-10' }),
  'joined on the 2nd of a 31-day month (29 days, one day less)': paidDaysOf({ year: 2027, month: 7, hire: '2027-07-02' }),
  'joined on the 16th of February (30 - 15 = 15 days)': paidDaysOf({ year: 2027, month: 2, hire: '2027-02-16' }),
  'left on the 20th of a leap February (30 - 9 = 21 days)': paidDaysOf({ year: 2028, month: 2, leave: '2028-02-20' }),
};

for (const [paidName, paidDays] of Object.entries(PAID_DAYS)) {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    test(`${name} — ${paidName}: every line and the net equal the hand calculation to the piaster`, () => {
      const s = { ...scenario, paidDays };
      const want = referencePayslip(s);
      const got = codeSlip(s);
      const lines = {
        base: got.paidBase, allowances: got.totalAllowances, commission: got.commission, teachingFees: got.instructorEarnings, bonus: got.bonus,
        overtime: got.overtimePay, absence: got.absenceDeduction, late: got.lateDeduction, insurance: got.dedSocial, tax: got.dedTax, deduction: got.deduction,
        gross: got.grossSalary, advance: got.advanceApplied, advanceCarried: got.advanceCarried, net: got.netSalary,
      };
      for (const [line, expected] of Object.entries(want)) assert.equal(cents(lines[line]), expected, `${line}: the code gives ${lines[line]}, the hand calculation ${expected / 100}`);
      // Lines are shown to the piaster while the net is rounded once: the lines a person adds up are within two piasters of it, never more.
      const added = cents(got.paidBase) + cents(got.totalAllowances) + cents(got.commission) + cents(got.instructorEarnings) + cents(got.bonus) + cents(got.overtimePay);
      const taken = cents(got.absenceDeduction) + cents(got.lateDeduction) + cents(got.dedSocial) + cents(got.dedTax) + cents(got.deduction) + cents(got.advanceApplied);
      assert.ok(Math.abs(Math.max(0, added - taken) - cents(got.netSalary)) <= 2, 'the lines on the payslip add up to its net within two piasters');
    });
  }
}

test('the days of the month a person belonged to follow the calendar for 28, 29, 30 and 31-day months', () => {
  const cases = [
    [2027, 2, '2027-02-01', null], [2027, 2, '2027-02-02', null], [2027, 2, '2027-02-16', null], [2027, 2, null, '2027-02-10'], [2027, 2, '2027-02-05', '2027-02-20'],
    [2028, 2, '2028-02-01', null], [2028, 2, '2028-02-02', null], [2028, 2, null, '2028-02-29'], [2028, 2, null, '2028-02-28'],
    [2027, 4, '2027-04-01', null], [2027, 4, '2027-04-30', null], [2027, 4, null, '2027-04-29'],
    [2027, 7, '2027-07-01', null], [2027, 7, '2027-07-02', null], [2027, 7, '2027-07-03', null], [2027, 7, null, '2027-07-30'], [2027, 7, null, '2027-07-31'], [2027, 7, '2027-07-31', null],
    [2027, 7, null, '2027-06-30'], [2027, 7, '2027-08-01', null],
  ];
  for (const [year, month, hire, leave] of cases) {
    const window = employmentWindow({ hireDate: hire, terminationDate: leave, isActive: leave ? 0 : 1, year, month });
    assert.equal(window.paidDays, paidDaysOf({ year, month, hire, leave }), `${year}-${month} hire ${hire} leave ${leave}`);
  }
});

test('ABSENCE_CHARGED_DAYS_SQL charges a half day with no leave at half a day, and never an absence with a leave', () => {
  assert.ok(ABSENCE_CHARGED_DAYS_SQL.includes("a.status='HALF_DAY' AND a.leave_id IS NULL THEN IF(a.deduction_days > 0, a.deduction_days, 0.5)"));
});

test('the hand calculation itself: 9,000 a month, one absence without permission, is 600 off', () => {
  const slip = referencePayslip({ base: 9000, unexcusedAbsences: 1 });
  assert.equal(slip.absence, piasters(600));
  assert.equal(slip.net, piasters(8400));
});
