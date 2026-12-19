'use strict';
// A month whose payroll run is approved or paid is closed for attendance (19 Dec 2026, the HR review). Its slips were drawn from its
// attendance: a day changed after that (a manual entry, a fingerprint upload, a leave approved on its days, an official holiday added)
// changed the attendance screens and the employee's month page and left the slip as it was, with nothing to say they now disagree.
// The one rule for every writer of attendance_logs. To correct a closed month, the approved run is cancelled first (that refuses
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

module.exports = { closedMonthsAmong, closedMonthRefusal, refusalFor };
