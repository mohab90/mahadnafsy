'use strict';
// What a leaver is owed and owes (19 Dec 2026): the days worked in the last month, the leave days left, the month's bonuses and deductions, less what is still owed on
// advances. The money itself goes through the last payroll run like any month's; nothing is paid from here. The owner's rules it applies: an advance comes off the last
// salary whole (13 Dec 2026), and unused leave is money (11 Nov 2026, lib/leaveEncashment.js). Ticking «المخالصة المالية النهائية» used to be all there was.

const { getFxToEgp } = require('./finance');
const { employmentWindow } = require('./payrollProration');
const { dayPayEgp } = require('./payrollSalary');
const { closedMonthsAmong } = require('./payrollMonthLock');
const { dueInFinalMonth, owedOf } = require('./salaryAdvances');
const { SOURCE: LEAVE_SOURCE, encashmentList, saveEncashment } = require('./leaveEncashment');

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const periodOf = lastDay => ({ year: Number(lastDay.slice(0, 4)), month: Number(lastDay.slice(5, 7)) });

/**
 * The statement, before or after the leaving is approved. `lastDay` is the last working day (YYYY-MM-DD).
 * `total` is before the month's lateness and absence, which the payroll run takes; `monthClosed` says that run is already approved, so it will take none of this.
 */
async function settlementOf(db, { tenantId, staffId, lastDay }) {
  const { year, month } = periodOf(lastDay);
  const [[person]] = await db.query('SELECT id, name, hire_date FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [staffId, tenantId]);
  if (!person) return null;
  const fx = await getFxToEgp(tenantId);
  const inEgp = (amount, currency) => (Number(amount) || 0) * Number(fx[String(currency || 'EGP').toUpperCase()] || 1);
  const window = employmentWindow({ hireDate: person.hire_date, terminationDate: lastDay, isActive: false, year, month });
  const dayRate = await dayPayEgp(db, tenantId, staffId, year, month, fx);
  const [leave] = (await encashmentList(db, { tenantId, year, month, payYear: year, staffId, lastDay })).rows;
  const [adjustments] = await db.query(
    `SELECT type, amount, currency, status, reason FROM employee_bonuses
      WHERE tenant_id=? AND staff_id=? AND for_year=? AND for_month=? AND status IN ('PENDING','APPROVED') AND (source IS NULL OR source<>?) ORDER BY created_at`,
    [tenantId, staffId, year, month, LEAVE_SOURCE]);
  const [advances] = await db.query("SELECT amount, recovered_amount, currency FROM salary_advances WHERE tenant_id=? AND staff_id=? AND status='DISBURSED'", [tenantId, staffId]);
  const sumOf = type => round2(adjustments.filter(row => row.type === type && row.status === 'APPROVED').reduce((sum, row) => sum + inEgp(row.amount, row.currency), 0));
  const salary = round2((dayRate || 0) * window.paidDays);
  const bonuses = sumOf('bonus');
  const deductions = sumOf('deduction');
  const advancesOwed = round2(advances.reduce((sum, row) => sum + inEgp(owedOf(row), row.currency), 0));
  const leavePay = leave?.amount || 0;
  return {
    staffId, name: person.name, lastDay, year, month, paidDays: window.paidDays, dayRate: dayRate ? round2(dayRate) : null, noSalary: !(dayRate > 0),
    salary, leaveDays: leave?.remaining || 0, leavePay, leaveStatus: leave?.saved?.status || null, bonuses, deductions, advancesOwed,
    waiting: adjustments.filter(row => row.status === 'PENDING').length,
    total: round2(salary + leavePay + bonuses - deductions - advancesOwed),
    monthClosed: (await closedMonthsAmong(db, tenantId, [lastDay])).size > 0,
  };
}

/**
 * The leaving is approved (inside its transaction, the last day already on the employee's file): what is owed on advances falls due in the last month, and the leave days
 * left become a bonus of that month, PENDING for a second person like every bonus. A month whose run is already approved takes neither: the statement says so.
 */
async function settleLeaver(conn, { tenantId, staffId, lastDay, actorId = null }) {
  const { year, month } = periodOf(lastDay);
  await dueInFinalMonth(conn, { tenantId, staffId, year, month });
  if (!(await closedMonthsAmong(conn, tenantId, [lastDay])).size) {
    await saveEncashment(conn, { tenantId, year, month, payYear: year, actorId, staffId, lastDay });
  }
  return settlementOf(conn, { tenantId, staffId, lastDay });
}

module.exports = { settlementOf, settleLeaver };
