'use strict';

// What a month's deductions take beyond its pay (the owner, 14 Dec 2026: «خصومات أكبر من المرتب: الباقي يتنقل للشهر اللي بعده؟ مظبوط»).
//
// The payslip takes what the pay can carry (lib/payrollCalc.js, deductionCarried) and the rest becomes an approved deduction of the next month in employee_bonuses
// (source PAYROLL_CARRY, calc_json naming the run it came from), which the next month's run takes like any deduction, and carries on again if that month cannot cover it
// either. The run owns its carry: recalculating or cancelling it takes the carry back first. Once the next month's run that took it is approved or paid, the carry is
// part of a closed payslip and is not taken back: recalculating or cancelling the earlier run is refused instead (PAYROLL_CARRY_USED).

const CARRY_SOURCE = 'PAYROLL_CARRY';

const nextMonthOf = (month, year) => (Number(month) === 12 ? { month: 1, year: Number(year) + 1 } : { month: Number(month) + 1, year: Number(year) });

function carryUsedError() {
  const error = new Error('الخصم اللي اترحّل من الشهر ده دخل في مسير الشهر اللي بعده واتعتمد — لو مسير الشهر اللي بعده لسه ماتصرفش الغيه الأول، ولو اتصرف سجّل الفرق على شهر مفتوح');
  error.statusCode = 409;
  error.status = 409;
  error.code = 'PAYROLL_CARRY_USED';
  return error;
}

/** The carry rows a run wrote, optionally for one employee. */
async function carriesOfRun(conn, { tenantId, runId, staffId = null }) {
  const [rows] = await conn.query(
    `SELECT id, staff_id, for_month, for_year FROM employee_bonuses
      WHERE tenant_id=? AND source=? AND JSON_UNQUOTE(JSON_EXTRACT(calc_json, '$.fromRunId'))=?${staffId ? ' AND staff_id=?' : ''}`,
    staffId ? [tenantId, CARRY_SOURCE, runId, staffId] : [tenantId, CARRY_SOURCE, runId]);
  return rows;
}

/** Takes back what a run carried (all of it, or one employee's). Refused when a run of the next month that is approved or paid already took it. */
async function clearCarry(conn, { tenantId, runId, staffId = null }) {
  const rows = await carriesOfRun(conn, { tenantId, runId, staffId });
  if (!rows.length) return 0;
  for (const row of rows) {
    const [[closed]] = await conn.query(
      `SELECT COUNT(*) AS n FROM payroll_items pi JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
        WHERE pi.tenant_id=? AND pi.staff_id=? AND pr.month=? AND pr.year=? AND pr.status IN ('APPROVED','PAID')`,
      [tenantId, row.staff_id, row.for_month, row.for_year]);
    if (Number(closed?.n) > 0) throw carryUsedError();
  }
  await conn.query('DELETE FROM employee_bonuses WHERE tenant_id=? AND id IN (?)', [tenantId, rows.map(row => row.id)]);
  return rows.length;
}

/** Writes what one payslip could not take as the next month's deduction. */
async function writeCarry(conn, { tenantId, runId, month, year, staffId, amount, actorId = null }) {
  const value = Math.round((Number(amount) || 0) * 100) / 100;
  if (!(value >= 0.01)) return null;
  const next = nextMonthOf(month, year);
  const [result] = await conn.query(
    `INSERT INTO employee_bonuses (id, tenant_id, staff_id, type, amount, currency, reason, for_month, for_year, created_by, status, approved_by, approved_at, source, calc_json)
     VALUES (UUID(), ?, ?, 'deduction', ?, 'EGP', ?, ?, ?, ?, 'APPROVED', ?, NOW(), ?, ?)`,
    [tenantId, staffId, value, `خصم مترحّل من مرتب شهر ${Number(month)}/${Number(year)} (الخصومات كانت أكبر من المرتب)`, next.month, next.year, actorId, actorId || 'system',
      CARRY_SOURCE, JSON.stringify({ fromRunId: runId, fromMonth: Number(month), fromYear: Number(year) })]);
  return result;
}

module.exports = { CARRY_SOURCE, nextMonthOf, clearCarry, writeCarry, carriesOfRun };
