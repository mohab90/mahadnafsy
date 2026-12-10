'use strict';

// «المحاضرين» in HR (10 Dec 2026, the owner: «تاب او صفحه للمحاضرين بحساب محاضرتهم الشهري وحساب الاستشارات الخاص بيهم وحساب التدوير بتاعهم وكل ما يخص المحاضرين
// في تاب لوحدها»): for a month, every lecturer with what they earned, by kind — the lectures they gave, their consultations, their rotation bonuses («التدوير»: a
// client who studied with them paying for another of their courses), the share of payments, and the amounts typed by hand — the total, and where that money
// stands: waiting for approval, approved, inside an employee's payroll run, paid.
//
// Read-only, and nothing here is a second figure: every pound is an instructor_fees row, the table payroll and the lecturer payout read (routes/hr/payroll.js
// takes the approved rows of the employees in its run; lib/salaryPayout.js pays the approved rows of a lecturer). Rejected rows count for nothing, as everywhere.
// The rotation bonuses the rates would give but nobody has recorded yet are listed beside them as proposals (lib/lecturerAccounts.js retentionProposals) —
// not money until HR records one.

const { STRUCTURE_FOR_MONTH_ON, structureParams } = require('./payrollSalary');
const { lecturerOffPayroll } = require('./staffDepartment');
const { retentionProposals } = require('./lecturerAccounts');

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const dayText = value => (value == null ? null : String(value instanceof Date ? value.toISOString() : value).slice(0, 10));

const TEACHING_ROLES_SQL = "('INSTRUCTOR','TRAINER','EXPERT','CONSULTANT')";

/** A staff account (alias `a`) that teaches: in a teaching role, holding a rate, linked to a consultation profile, or named on a course. */
const teachesSql = a => `(UPPER(${a}.role) IN ${TEACHING_ROLES_SQL}
  OR EXISTS (SELECT 1 FROM instructor_rates ir0 WHERE ir0.tenant_id=${a}.tenant_id AND ir0.staff_id=${a}.id)
  OR EXISTS (SELECT 1 FROM therapists t0 WHERE t0.tenant_id=${a}.tenant_id AND t0.staff_id=${a}.id)
  OR EXISTS (SELECT 1 FROM courses c0 WHERE c0.tenant_id=${a}.tenant_id AND c0.instructor_id=${a}.id AND c0.deleted_at IS NULL))`;

/** The part of the lecturer's month a fee belongs to. */
function kindOf(fee) {
  if (fee.fee_type === 'lecture' || fee.fee_type === 'training') return 'lectures';
  if (fee.fee_type === 'consultation') return 'consultations';
  if (fee.fee_type === 'retention') return 'rotation';
  if (fee.source_payment_id) return 'revenueShare';
  return 'adjustments';
}
const KINDS = ['lectures', 'consultations', 'rotation', 'revenueShare', 'adjustments'];

/**
 * Where a lecturer's month stands, from the status of its fees: anything waiting → «pending»; else anything approved and not paid → «approved»; else anything
 * inside a payroll run not paid yet → «in_payroll»; else «paid»; nothing recorded → «empty».
 */
function monthStatus(byStatus, count) {
  if (!count) return 'empty';
  if (byStatus.pending > 0) return 'pending';
  if (byStatus.approved > 0) return 'approved';
  if (byStatus.included_in_payroll > 0) return 'in_payroll';
  return 'paid';
}

const emptyKinds = () => Object.fromEntries(KINDS.map(kind => [kind, { count: 0, amount: 0, hours: 0 }]));
const emptyStatus = () => ({ pending: 0, approved: 0, included_in_payroll: 0, paid: 0, rejected: 0 });

/**
 * @returns {Promise<{ year, month, lecturers: object[], totals: object }>}
 */
async function lecturerMonth(db, { tenantId, year, month }) {
  const [people] = await db.query(
    `SELECT s.id AS staff_id, s.name, s.role, s.is_active, s.base_salary AS file_salary,
            (SELECT ss.base_salary FROM salary_structures ss WHERE ${STRUCTURE_FOR_MONTH_ON} LIMIT 1) AS structure_salary,
            ir.pay_basis, ir.lecture_rate, ir.lecture_rate_per_hour, ir.training_rate_per_hour, ir.lecture_hours, ir.revenue_share_pct,
            ir.retention_bonus_type, ir.retention_bonus_value, ir.consultation_rate_type, ir.consultation_rate_value, ir.currency,
            (SELECT COUNT(*) FROM instructor_rate_change_requests r WHERE r.tenant_id=s.tenant_id AND r.staff_id=s.id AND r.status='PENDING') AS pending_rate_change
       FROM staff s
       LEFT JOIN instructor_rates ir ON ir.staff_id=s.id AND ir.tenant_id=s.tenant_id
      WHERE s.tenant_id=? AND s.deleted_at IS NULL
        AND ((s.is_active=1 AND ${teachesSql('s')})
          OR EXISTS (SELECT 1 FROM instructor_fees f1 WHERE f1.tenant_id=s.tenant_id AND f1.staff_id=s.id AND f1.period_year=? AND f1.period_month=?))
      ORDER BY s.name`,
    [...structureParams(year, month), tenantId, year, month]);
  const [fees] = await db.query(
    `SELECT f.id, f.staff_id, f.fee_type, f.status, f.total_amount, f.currency, f.hours, f.rate_per_hour, f.fixed_amount, f.lecture_date, f.note,
            f.source_key, f.source_payment_id, f.course_id, c.title AS course_title, f.daqqi_round_id, r.code AS round_code,
            f.subscriber_id, sub.name AS subscriber_name, f.payroll_run_id, f.payout_id, f.created_by, f.created_at
       FROM instructor_fees f
       LEFT JOIN courses c ON c.id=f.course_id AND c.tenant_id=f.tenant_id
       LEFT JOIN daqqi_rounds r ON r.id=f.daqqi_round_id AND r.tenant_id=f.tenant_id
       LEFT JOIN subscribers sub ON sub.id=f.subscriber_id AND sub.tenant_id=f.tenant_id
      WHERE f.tenant_id=? AND f.period_year=? AND f.period_month=?
      ORDER BY f.lecture_date, f.created_at`,
    [tenantId, year, month]);
  const rates = new Map(people.filter(person => person.pay_basis || person.retention_bonus_type).map(person => [person.staff_id, person]));
  const proposals = await retentionProposals(db, { tenantId, year, month, rates });

  const totals = { kinds: emptyKinds(), byStatus: emptyStatus(), total: 0, proposed: 0, lecturers: 0 };
  const lecturers = people.map(person => {
    const mine = fees.filter(fee => fee.staff_id === person.staff_id);
    const kinds = emptyKinds();
    const byStatus = emptyStatus();
    let total = 0;
    for (const fee of mine) {
      const amount = Number(fee.total_amount) || 0;
      byStatus[fee.status] = round2((byStatus[fee.status] || 0) + amount);
      if (fee.status === 'rejected') continue;
      const kind = kinds[kindOf(fee)];
      kind.count += 1;
      kind.amount = round2(kind.amount + amount);
      kind.hours = round2(kind.hours + (Number(fee.hours) || 0));
      total = round2(total + amount);
    }
    const proposed = proposals.filter(proposal => proposal.staffId === person.staff_id).map(({ staffId, ...line }) => line);
    const live = mine.filter(fee => fee.status !== 'rejected');
    for (const kind of KINDS) {
      totals.kinds[kind].count += kinds[kind].count;
      totals.kinds[kind].amount = round2(totals.kinds[kind].amount + kinds[kind].amount);
      totals.kinds[kind].hours = round2(totals.kinds[kind].hours + kinds[kind].hours);
    }
    for (const key of Object.keys(byStatus)) totals.byStatus[key] = round2(totals.byStatus[key] + byStatus[key]);
    totals.total = round2(totals.total + total);
    totals.proposed = round2(totals.proposed + proposed.reduce((sum, line) => sum + line.amount, 0));
    if (live.length) totals.lecturers += 1;
    const hasSalary = person.structure_salary != null || Number(person.file_salary) > 0;
    return {
      staff_id: person.staff_id, name: person.name, role: person.role, is_active: Number(person.is_active) === 1,
      // On the payroll too (a salary of their own, or another job): their approved fees join their payslip when the month's run is calculated.
      on_payroll: !lecturerOffPayroll({ role: person.role, hasSalary }),
      pay_basis: person.pay_basis || null, lecture_rate: numberOrNull(person.lecture_rate), lecture_rate_per_hour: numberOrNull(person.lecture_rate_per_hour),
      training_rate_per_hour: numberOrNull(person.training_rate_per_hour), lecture_hours: numberOrNull(person.lecture_hours), revenue_share_pct: numberOrNull(person.revenue_share_pct),
      retention_bonus_type: person.retention_bonus_type || null, retention_bonus_value: numberOrNull(person.retention_bonus_value),
      consultation_rate_type: person.consultation_rate_type || null, consultation_rate_value: numberOrNull(person.consultation_rate_value),
      currency: person.currency || null, pending_rate_change: Number(person.pending_rate_change) || 0,
      kinds, byStatus, total, status: monthStatus(byStatus, live.length),
      currencies: [...new Set(live.map(fee => fee.currency || 'EGP'))],
      proposed,
      items: mine.map(fee => ({
        id: fee.id, kind: kindOf(fee), fee_type: fee.fee_type, status: fee.status, date: dayText(fee.lecture_date) || dayText(fee.created_at),
        amount: round2(fee.total_amount), currency: fee.currency || 'EGP', hours: numberOrNull(fee.hours), rate_per_hour: numberOrNull(fee.rate_per_hour),
        course_title: fee.course_title || null, round_code: fee.round_code || null, subscriber_name: fee.subscriber_name || null, note: fee.note || null,
        automatic: Boolean(fee.source_key || fee.source_payment_id), in_payroll_run: fee.payroll_run_id || null, payout_id: fee.payout_id || null, created_by: fee.created_by || null,
      })),
    };
  });
  return { year, month, lecturers, totals };
}

function numberOrNull(value) {
  return value === null || value === undefined ? null : Number(value);
}

module.exports = { lecturerMonth, teachesSql, kindOf, monthStatus, KINDS };
