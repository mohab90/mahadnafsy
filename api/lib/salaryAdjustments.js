'use strict';
// The only writer of employee_bonuses: every bonus and deduction payroll adds to or takes from a salary (19 Dec 2026). The rules are kept where the row is written:
//   1. an approved one is dated in a month whose payroll is still open, or payroll never reads it: it moves to the first open month and the caller is told;
//   2. a deduction a person types is not an advance payroll already takes by itself (lib/salaryAdvances.js advanceClash);
//   3. only a PENDING one is changed, reviewed or removed; an approved one is taken back while its month is open.
// They used to be asked door by door, and the doors that forgot (the commission taken back on a refund, the manager's penalty) wrote money nobody ever took.
// tests/oneWriterPerTable.test.js fails when any other file writes the table.

const { uuidv4 } = require('./id');
const { openMonthFrom } = require('./payrollMonthLock');
const { advanceClash } = require('./salaryAdvances');
const { RuleRefusal } = require('./ruleRefusal');

const DISCIPLINARY_SOURCE = 'DISCIPLINARY';
const CARRY_SOURCE = 'PAYROLL_CARRY';
// Written by the system from its own records, not typed by a person: never an advance in disguise.
const SYSTEM_SOURCES = new Set([CARRY_SOURCE, 'CLAWBACK']);
const CURRENCIES = new Set(['EGP', 'SAR', 'USD']);

const json = value => (value == null ? null : JSON.stringify(value));

/**
 * @param {object} row { tenantId, staffId, type: 'bonus'|'deduction', amount, currency, reason, month, year, source, calc, createdBy, approved, actor, notAdvance }
 *   approved: final at once (the owner's order, or the system's own); anything else waits for a second person.
 * @returns {Promise<{ id: string, amount: number, status: string, month: number, year: number, movedTo: { month: number, year: number }|null }>}
 */
async function addAdjustment(db, {
  id = uuidv4(), tenantId, staffId, type, amount, currency = 'EGP', reason = null, month, year, source = null, calc = null, createdBy = null,
  approved = false, actor = null, notAdvance = false,
}) {
  const value = Number(amount);
  if (!['bonus', 'deduction'].includes(type) || !Number.isFinite(value) || value < 0 || !CURRENCIES.has(currency)
    || !(Number(month) >= 1 && Number(month) <= 12) || !(Number(year) >= 2000 && Number(year) <= 2100)) {
    throw new RuleRefusal({ error: 'المبلغ أو العملة أو الشهر أو السنة مش صحيحة', code: 'ADJUSTMENT_INVALID' }, 400);
  }
  const at = approved ? await openMonthFrom(db, tenantId, month, year) : { month: Number(month), year: Number(year), moved: false };
  if (type === 'deduction' && !SYSTEM_SOURCES.has(source)) {
    const clash = await advanceClash(db, { tenantId, staffId, month: at.month, year: at.year, amount: value, reason, confirmed: notAdvance });
    if (clash) throw new RuleRefusal(clash);
  }
  const status = approved ? 'APPROVED' : 'PENDING';
  await db.query(
    `INSERT INTO employee_bonuses (id, tenant_id, staff_id, type, amount, currency, reason, for_month, for_year, created_by, status, approved_by, approved_at, source, calc_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,IF(?, NOW(), NULL),?,?)`,
    [id, tenantId, staffId, type, value, currency, reason, at.month, at.year, createdBy, status, approved ? actor : null, approved ? 1 : 0, source, json(calc)]);
  return { id, amount: value, status, month: at.month, year: at.year, movedTo: at.moved ? { month: at.month, year: at.year } : null };
}

/** A second person's decision on a PENDING row (read FOR UPDATE by the caller). @returns {Promise<{ movedTo: object|null }>} */
async function reviewAdjustment(db, { tenantId, row, status, actor }) {
  if (row.status !== 'PENDING') throw new RuleRefusal({ error: 'Only pending adjustments can be reviewed' });
  let at = { month: row.for_month, year: row.for_year, moved: false };
  if (status === 'APPROVED') {
    if (row.type === 'deduction' && !SYSTEM_SOURCES.has(row.source)) {
      // Its amount was asked about when it was typed; one that says it is an advance is refused here as well (it may predate the advance).
      const clash = await advanceClash(db, {
        tenantId, staffId: row.staff_id, month: row.for_month, year: row.for_year, amount: row.amount, reason: row.reason, confirmed: true,
      });
      if (clash) throw new RuleRefusal(clash);
    }
    if (row.source === DISCIPLINARY_SOURCE) {
      const [[appealed]] = await db.query("SELECT 1 AS hit FROM disciplinary_records WHERE id=? AND tenant_id=? AND status='appealed'", [row.id, tenantId]);
      if (appealed) throw new RuleRefusal({ error: 'الموظف متظلّم من الجزاء ده — اقفل التظلّم الأول وبعدين اعتمد الخصم', code: 'DISCIPLINARY_APPEALED' });
    }
    at = await openMonthFrom(db, tenantId, row.for_month, row.for_year);
  }
  await db.query('UPDATE employee_bonuses SET status=?, approved_by=?, approved_at=NOW(), for_month=?, for_year=? WHERE tenant_id=? AND id=?',
    [status, actor, at.month, at.year, tenantId, row.id]);
  return { movedTo: at.moved ? { month: at.month, year: at.year } : null };
}

/** New figures for one still PENDING (a month's bonuses or the leave balance worked out again). */
async function updatePendingAdjustment(db, { tenantId, id, amount, reason, calc, month = null, year = null }) {
  await db.query(
    "UPDATE employee_bonuses SET amount=?, reason=?, calc_json=?, for_month=COALESCE(?, for_month), for_year=COALESCE(?, for_year) WHERE id=? AND tenant_id=? AND status='PENDING'",
    [amount, reason, json(calc), month, year, id, tenantId]);
}

/** exceptStaffId: whoever may not remove a row of their own. @returns {Promise<boolean>} */
async function removePendingAdjustment(db, { tenantId, id, exceptStaffId = null }) {
  const [gone] = await db.query("DELETE FROM employee_bonuses WHERE tenant_id=? AND id=? AND staff_id<>? AND status='PENDING'", [tenantId, id, exceptStaffId || '']);
  return gone.affectedRows > 0;
}

/** Take back one that stands (read FOR UPDATE by the caller): not once the month that took it is approved or paid. */
async function cancelAdjustment(db, { tenantId, row, actor }) {
  if (row.status === 'APPROVED' && (await openMonthFrom(db, tenantId, row.for_month, row.for_year)).moved) {
    throw new RuleRefusal({
      error: `الخصم دخل في مرتبات ${row.for_month}/${row.for_year} اللي اتعتمدت — لو هيرجع للموظف سجّله مكافأة على الشهر اللي بعده.`, code: 'PAYROLL_MONTH_CLOSED',
    });
  }
  await db.query(
    "UPDATE employee_bonuses SET status='REJECTED', approved_by=?, approved_at=NOW(), calc_json=JSON_SET(COALESCE(calc_json,'{}'),'$.wasApproved',?) WHERE id=? AND tenant_id=?",
    [actor, row.status === 'APPROVED' ? 1 : 0, row.id, tenantId]);
}

/** The carry a run wrote goes with the run (lib/payrollCarry.js, which refuses once the next month took it). */
async function removeCarriedDeductions(db, { tenantId, ids }) {
  if (ids.length) await db.query('DELETE FROM employee_bonuses WHERE tenant_id=? AND source=? AND id IN (?)', [tenantId, CARRY_SOURCE, ids]);
}

module.exports = {
  DISCIPLINARY_SOURCE, CARRY_SOURCE, addAdjustment, reviewAdjustment, updatePendingAdjustment, removePendingAdjustment, cancelAdjustment, removeCarriedDeductions,
};
