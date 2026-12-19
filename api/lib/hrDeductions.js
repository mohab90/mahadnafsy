'use strict';
// A deduction ordered for an employee's month (19 Dec 2026, the HR review): the manager's penalty (routes/hr/compensation.js month-penalties) and the money
// of a disciplinary record (routes/hr/records.js) are the same thing, an employee_bonuses 'deduction' row payroll takes once it is approved. Written here once.
//
// A disciplinary record's deduction has the record's own id (source DISCIPLINARY): one record, one deduction, and neither table needs a link column.

const { uuidv4 } = require('./id');
const { getFxToEgp } = require('./finance');
const { dayPayEgp } = require('./payrollSalary');
const { owedOf, dueBy } = require('./salaryAdvances');

const DISCIPLINARY_SOURCE = 'DISCIPLINARY';
const fail = (statusCode, error, code, extra = {}) => ({ refusal: { statusCode, body: { error, ...(code ? { code } : {}), ...extra } } });
const money = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** The first month from (month, year) on whose payroll is not approved or paid: a deduction dated in a closed month would never be taken. */
async function openMonthFrom(db, tenantId, month, year) {
  let m = Number(month); let y = Number(year);
  for (let step = 0; step < 24; step += 1) {
    const [[closed]] = await db.query("SELECT 1 AS hit FROM payroll_runs WHERE tenant_id=? AND month=? AND year=? AND status IN ('APPROVED','PAID') LIMIT 1", [tenantId, m, y]);
    if (!closed) break;
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return { month: m, year: y, moved: m !== Number(month) || y !== Number(year) };
}

const namesAnAdvance = text => /سلف/.test(String(text || ''));

/**
 * Payroll takes a disbursed advance by itself, so the same advance typed as a deduction is taken twice. A deduction whose reason names an advance is refused while
 * one is still owed; one of exactly the instalment's (or the debt's) amount asks first (confirmed = the person said it is something else).
 * @returns {Promise<null | { error: string, code: string }>}
 */
async function advanceClash(db, { tenantId, staffId, month, year, amount, reason, confirmed = false }) {
  const [rows] = await db.query(
    `SELECT amount, recovered_amount, installments, currency, deduct_month, deduct_year FROM salary_advances
      WHERE tenant_id=? AND staff_id=? AND status='DISBURSED' AND deduct_month IS NOT NULL AND deduct_year IS NOT NULL`, [tenantId, staffId]);
  const owed = rows.filter(row => owedOf(row) > 0);
  if (!owed.length) return null;
  if (namesAnAdvance(reason)) {
    const first = owed[0];
    return {
      error: `الموظف ده عليه سلفة باقي منها ${money(owedOf(first))} والمسير بيخصمها لوحده من أول ${first.deduct_month}/${first.deduct_year} — لو اتسجلت خصم كمان هتتخصم مرتين.`,
      code: 'ADVANCE_DEDUCTED_BY_PAYROLL',
    };
  }
  if (confirmed) return null;
  const same = owed.find(row => [dueBy(row, Number(year), Number(month)), owedOf(row)].some(value => value > 0 && Math.abs(value - Number(amount)) < 0.01));
  return same ? {
    error: `المبلغ ده (${money(amount)}) هو نفس اللي المسير هيخصمه لوحده من سلفة الموظف. لو ده خصم السلفة متسجلوش، ولو خصم تاني أكّد.`,
    code: 'ADVANCE_SAME_AMOUNT',
  } : null;
}

/** Amount or days, exactly one: { given, days } or a refusal. */
function readSize(amount, days) {
  const given = amount === '' || amount == null ? null : Number(amount);
  const dayCount = days === '' || days == null ? null : Number(days);
  if ((given === null) === (dayCount === null)) return fail(400, 'اكتب مبلغ أو عدد أيام، مش الاتنين');
  if (given !== null && !(Number.isFinite(given) && given > 0 && given <= 10_000_000)) return fail(400, 'المبلغ لازم يكون رقم أكبر من صفر');
  if (dayCount !== null && !(Number.isFinite(dayCount) && dayCount > 0 && dayCount <= 31)) return fail(400, 'عدد الأيام لازم يكون من ربع يوم لحد 31');
  return { given, days: dayCount };
}

/**
 * Write the deduction. `approved` is for the owner's powers: their order is final at once and lands in an open month; anyone else's waits for a second person,
 * whose approval picks the open month (routes/hr/compensation.js bonuses/:id/status).
 * @returns {Promise<{ refusal: object } | { id: string, amount: number, status: string, month: number, year: number, movedTo: object|null }>}
 */
async function createDeduction(db, { tenantId, staffId, month, year, amount, days, reason, source, id = uuidv4(), createdBy = null, actor = null, approved = false, notAdvance = false }) {
  const size = readSize(amount, days);
  if (size.refusal) return size;
  const [[staff]] = await db.query('SELECT id, name FROM staff WHERE tenant_id=? AND id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1', [tenantId, staffId]);
  if (!staff) return fail(404, 'الموظف مش موجود');
  const open = approved ? await openMonthFrom(db, tenantId, month, year) : { month: Number(month), year: Number(year), moved: false };
  // The day is priced at the salary the payroll run will use for that month (lib/payrollSalary.js).
  const dayPay = size.days !== null ? await dayPayEgp(db, tenantId, staffId, open.year, open.month, await getFxToEgp(tenantId)) : null;
  if (size.days !== null && !(dayPay > 0)) return fail(409, `الراتب الأساسي لـ ${staff.name} فاضي — اكتب مبلغ بدل الأيام`);
  const value = size.given ?? Math.round(dayPay * size.days * 100) / 100;
  const clash = await advanceClash(db, { tenantId, staffId, month: open.month, year: open.year, amount: value, reason, confirmed: notAdvance });
  if (clash) return fail(409, clash.error, clash.code);
  const status = approved ? 'APPROVED' : 'PENDING';
  await db.query(
    `INSERT INTO employee_bonuses (id, tenant_id, staff_id, type, amount, currency, reason, for_month, for_year, created_by, status, approved_by, approved_at, source, calc_json)
     VALUES (?,?,?,'deduction',?,'EGP',?,?,?,?,?,?,?,?,?)`,
    [id, tenantId, staffId, value, size.days !== null ? `${reason} (${size.days} يوم)` : reason, open.month, open.year, createdBy,
      status, approved ? actor : null, approved ? new Date() : null, source, size.days !== null ? JSON.stringify({ days: size.days }) : null]);
  return { id, amount: value, status, month: open.month, year: open.year, movedTo: open.moved ? { month: open.month, year: open.year } : null };
}

/** Take back a disciplinary record's deduction: not once the month that took it is approved or paid. Returns a refusal or { cancelled }. */
async function cancelDisciplinaryDeduction(db, { tenantId, recordId, actor }) {
  const [[row]] = await db.query(
    'SELECT id, status, for_month, for_year FROM employee_bonuses WHERE id=? AND tenant_id=? AND source=? FOR UPDATE', [recordId, tenantId, DISCIPLINARY_SOURCE]);
  if (!row || row.status === 'REJECTED') return fail(409, 'مفيش خصم قايم على الجزاء ده');
  if (row.status === 'APPROVED' && (await openMonthFrom(db, tenantId, row.for_month, row.for_year)).moved) {
    return fail(409, `الخصم دخل في مرتبات ${row.for_month}/${row.for_year} اللي اتعتمدت — لو هيرجع للموظف سجّله مكافأة على الشهر اللي بعده.`, 'PAYROLL_MONTH_CLOSED');
  }
  await db.query(
    "UPDATE employee_bonuses SET status='REJECTED', approved_by=?, approved_at=NOW(), calc_json=JSON_SET(COALESCE(calc_json,'{}'),'$.wasApproved',?) WHERE id=? AND tenant_id=?",
    [actor, row.status === 'APPROVED' ? 1 : 0, row.id, tenantId]);
  return { cancelled: true };
}

module.exports = { DISCIPLINARY_SOURCE, openMonthFrom, namesAnAdvance, advanceClash, createDeduction, cancelDisciplinaryDeduction };
