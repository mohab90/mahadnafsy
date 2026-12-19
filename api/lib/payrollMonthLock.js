'use strict';
// A month whose payroll run is approved or paid is closed for attendance (19 Dec 2026, the HR review). Its slips were drawn from its
// attendance: a day changed after that (a manual entry, a fingerprint upload, a leave approved on its days, an official holiday added)
// changed the attendance screens and the employee's month page and left the slip as it was, with nothing to say they now disagree.
// Asked by the one writer of attendance_logs (lib/attendanceDays.js) and the one writer of employee_bonuses (lib/salaryAdjustments.js). To correct a closed month, the approved run is cancelled first (that refuses
// a run with payouts out of a box), corrected, and calculated again. A paid run cannot be reopened (routes/hr/payroll.js transitions):
// its difference goes into the next month.

const CLOSED = "('APPROVED','PAID')";

const monthOf = day => String(day || '').slice(0, 7);

/** The months among `days` (YYYY-MM-DD) whose run is approved or paid: a Set of 'YYYY-MM'. */
async function closedMonthsAmong(db, tenantId, days) {
  const months = [...new Set((days || []).map(monthOf).filter(month => /^\d{4}-\d{2}$/.test(month)))];
  if (!months.length) return new Set();
  const [rows] = await db.query(
    `SELECT DISTINCT CONCAT(year, '-', LPAD(month, 2, '0')) AS ym FROM payroll_runs
      WHERE tenant_id=? AND status IN ${CLOSED} AND CONCAT(year, '-', LPAD(month, 2, '0')) IN (?)`,
    [tenantId, months]);
  return new Set(rows.map(row => row.ym));
}

const refusalFor = ym => {
  const [year, month] = ym.split('-').map(Number);
  return {
    error: `مرتبات شهر ${month}/${year} اتعتمدت — حضور الشهر ده اتقفل عشان القسيمة متختلفش عن الحضور. لو المسير معتمد ولسه ماتصرفش: الغيه، صلّح الحضور، واحسبه من جديد. ولو اتصرف: سجّل الفرق مكافأة أو خصم على الشهر اللي بعده.`,
    code: 'PAYROLL_MONTH_CLOSED', month, year,
  };
};

/** null, or the refusal for the first closed month among `days`. */
async function closedMonthRefusal(db, tenantId, days) {
  const closed = await closedMonthsAmong(db, tenantId, Array.isArray(days) ? days : [days]);
  if (!closed.size) return null;
  return refusalFor([...closed].sort()[0]);
}

/** The first month from (month, year) on whose payroll is not approved or paid: money dated in a closed month is never read by a run. */
async function openMonthFrom(db, tenantId, month, year) {
  let m = Number(month); let y = Number(year);
  for (let step = 0; step < 24; step += 1) {
    if (!(await closedMonthsAmong(db, tenantId, [`${y}-${String(m).padStart(2, '0')}-01`])).size) break;
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return { month: m, year: y, moved: m !== Number(month) || y !== Number(year) };
}

module.exports = { closedMonthsAmong, closedMonthRefusal, openMonthFrom, refusalFor };
