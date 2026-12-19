'use strict';
// A deduction ordered for an employee's month (19 Dec 2026, the HR review): the manager's penalty (routes/hr/compensation.js month-penalties) and the money
// of a disciplinary record (routes/hr/records.js) are the same thing: an amount, or days at the day's pay. Priced here; written by lib/salaryAdjustments.js.
//
// A disciplinary record's deduction has the record's own id (source DISCIPLINARY): one record, one deduction, and neither table needs a link column.

const { getFxToEgp } = require('./finance');
const { dayPayEgp } = require('./payrollSalary');
const { openMonthFrom } = require('./payrollMonthLock');
const { RuleRefusal } = require('./ruleRefusal');
const { DISCIPLINARY_SOURCE, addAdjustment, cancelAdjustment } = require('./salaryAdjustments');

const refuse = (statusCode, error) => { throw new RuleRefusal({ error }, statusCode); };

/** Amount or days, exactly one: { given, days }. */
function readSize(amount, days) {
  const given = amount === '' || amount == null ? null : Number(amount);
  const dayCount = days === '' || days == null ? null : Number(days);
  if ((given === null) === (dayCount === null)) refuse(400, 'اكتب مبلغ أو عدد أيام، مش الاتنين');
  if (given !== null && !(Number.isFinite(given) && given > 0 && given <= 10_000_000)) refuse(400, 'المبلغ لازم يكون رقم أكبر من صفر');
  if (dayCount !== null && !(Number.isFinite(dayCount) && dayCount > 0 && dayCount <= 31)) refuse(400, 'عدد الأيام لازم يكون من ربع يوم لحد 31');
  return { given, days: dayCount };
}

/**
 * `approved` is for the owner's powers: their order is final at once; anyone else's waits for a second person.
 * @returns the written adjustment (lib/salaryAdjustments.js addAdjustment)
 */
async function createDeduction(db, { tenantId, staffId, month, year, amount, days, reason, source, id, createdBy = null, actor = null, approved = false, notAdvance = false }) {
  const size = readSize(amount, days);
  const [[staff]] = await db.query('SELECT id, name FROM staff WHERE tenant_id=? AND id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1', [tenantId, staffId]);
  if (!staff) refuse(404, 'الموظف مش موجود');
  // The day is priced at the salary of the month that will take it (lib/payrollSalary.js).
  const at = approved ? await openMonthFrom(db, tenantId, month, year) : { month: Number(month), year: Number(year) };
  const dayPay = size.days !== null ? await dayPayEgp(db, tenantId, staffId, at.year, at.month, await getFxToEgp(tenantId)) : null;
  if (size.days !== null && !(dayPay > 0)) refuse(409, `الراتب الأساسي لـ ${staff.name} فاضي — اكتب مبلغ بدل الأيام`);
  return addAdjustment(db, {
    id, tenantId, staffId, type: 'deduction', amount: size.given ?? Math.round(dayPay * size.days * 100) / 100,
    reason: size.days !== null ? `${reason} (${size.days} يوم)` : reason, month, year, source, calc: size.days !== null ? { days: size.days } : null,
    createdBy, approved, actor, notAdvance,
  });
}

/** Take back a disciplinary record's deduction. */
async function cancelDisciplinaryDeduction(db, { tenantId, recordId, actor }) {
  const [[row]] = await db.query(
    'SELECT id, status, for_month, for_year FROM employee_bonuses WHERE id=? AND tenant_id=? AND source=? FOR UPDATE', [recordId, tenantId, DISCIPLINARY_SOURCE]);
  if (!row || row.status === 'REJECTED') refuse(409, 'مفيش خصم قايم على الجزاء ده');
  await cancelAdjustment(db, { tenantId, row, actor });
}

module.exports = { DISCIPLINARY_SOURCE, createDeduction, cancelDisciplinaryDeduction };
