'use strict';

// An independent hand calculation of a payslip, written from docs/PAYROLL_RULES_AR.md and not from lib/payrollCalc.js. Worked exactly, the way the owner's sheet does, and rounded to piasters once at the end. A scenario that disagrees with the code names the rule that decides.

const MONTH_DAYS = 30;
const WORKDAY_MINUTES = 480;
const piasters = pounds => Math.round(Number(pounds) * 100 + 1e-7);

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Rule 4: the days of the month he belonged to, counted by calendar, at most thirty; a month from first to last day is a whole month whatever its length. */
function paidDaysOf({ year, month, hire = null, leave = null }) {
  const length = daysInMonth(year, month);
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = `${year}-${String(month).padStart(2, '0')}-${String(length).padStart(2, '0')}`;
  if ((hire && hire > last) || (leave && leave < first)) return 0;
  const joined = Boolean(hire && hire > first);
  const left = Boolean(leave && leave < last);
  if (!joined && !left) return MONTH_DAYS;
  const from = joined ? Number(hire.slice(8, 10)) : 1;
  const to = left ? Number(leave.slice(8, 10)) : length;
  return Math.max(0, Math.min(MONTH_DAYS, MONTH_DAYS - (length - (to - from + 1))));
}

/**
 * @param s { base, housing, transport, food, other, social, tax, paidDays,
 *            unexcusedAbsences, excusedAbsences, typedAbsenceDays[], halfDays, unpaidLeaveDays, lateMinutes, lateTierDays,
 *            overtimeDays, advance, bonus, deduction, commission, teachingFees }
 * @returns every line in piasters and the net
 */
function referencePayslip(s) {
  const base = Number(s.base);
  const factor = (s.paidDays ?? MONTH_DAYS) / MONTH_DAYS;
  const day = base / MONTH_DAYS;
  const minute = base / MONTH_DAYS / WORKDAY_MINUTES;
  // Rule 5: absence without permission two days of pay, with permission one, a figure typed by HR instead; a half day half; unpaid leave one a day.
  const chargedDays = 2 * (s.unexcusedAbsences || 0) + (s.excusedAbsences || 0) + (s.typedAbsenceDays || []).reduce((a, b) => a + b, 0)
    + 0.5 * (s.halfDays || 0) + (s.unpaidLeaveDays || 0);
  const exact = {
    base: base * factor,
    allowances: ((s.housing || 0) + (s.transport || 0) + (s.food || 0) + (s.other || 0)) * factor,
    commission: s.commission || 0,
    teachingFees: s.teachingFees || 0,
    bonus: s.bonus || 0,
    overtime: day * (s.overtimeDays || 0),
    absence: day * chargedDays,
    late: minute * (s.lateMinutes || 0) + day * (s.lateTierDays || 0),
    insurance: s.social || 0,
    tax: s.tax || 0,
    deduction: s.deduction || 0,
  };
  const gross = exact.base + exact.allowances + exact.commission + exact.teachingFees + exact.bonus + exact.overtime;
  const others = exact.absence + exact.late + exact.insurance + exact.tax + exact.deduction;
  // Rule 9: an advance is taken only as far as what is left of the salary reaches; the rest waits for next month.
  const advance = Math.min(s.advance || 0, Math.max(0, gross - others));
  // Rule 10: the net is never below zero. Rule 11: worked exactly like the owner's sheet and rounded to the piaster once, at the end; each line shown is that line rounded.
  const net = Math.max(0, gross - others - advance);
  const out = {};
  for (const [line, value] of Object.entries({ ...exact, gross, advance, advanceCarried: (s.advance || 0) - advance, net })) out[line] = piasters(value);
  return out;
}

module.exports = { referencePayslip, paidDaysOf, daysInMonth, piasters, MONTH_DAYS };
