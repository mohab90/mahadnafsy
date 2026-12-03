'use strict';

/**
 * The limits of HR money, one place (2 Dec 2026 live test: a 9,000,000 salary structure created and approved by the same person within seconds, and an
 * advance of 900,000 — 150 times the salary — approved).
 *
 *   - A salary structure's monthly gross (base and every fixed allowance) is at most SALARY_MONTHLY_CEILING.
 *   - An advance is at most ADVANCE_SALARY_MULTIPLE times the employee's approved monthly gross; with no approved structure, at most ADVANCE_CAP_WITHOUT_SALARY.
 *   - An advance above FOUR_EYES_SHARE of that salary (or ADVANCE_CAP_WITHOUT_SALARY when there is none) needs an approver other than whoever raised it,
 *     whatever powers they hold.
 *   - Whoever creates a salary structure or raises an advance is named by actorIdOf — the owner's account too, which has no staff row — so the second
 *     approver can be told apart from the first.
 * The figures are the owner's to change here.
 */

const SALARY_MONTHLY_CEILING = 20000;   // the owner, 3 Dec 2026: «المرتب الثابت اقصي رقم 20 الف جنيه والسلفه اقصي رقم للسلفه هو نفس قيمه المرتب»
const ADVANCE_SALARY_MULTIPLE = 1;
const ADVANCE_CAP_WITHOUT_SALARY = 10000;
const FOUR_EYES_SHARE = 0.5;

/** The one who acts: the staff row, or the signed-in account when it has none (the owner). */
function actorIdOf(req) {
  return String(req?.staffRecord?.id || req?.user?.uid || req?.user?.id || '') || null;
}

/** The monthly gross of a structure's figures. */
function monthlyGross(row) {
  return ['base_salary', 'housing_allowance', 'transport_allowance', 'food_allowance', 'other_fixed']
    .reduce((sum, key) => sum + (Number(row?.[key]) || 0), 0);
}

/** The refusal for a structure above the ceiling, or null. */
function salaryCeilingRefusal(figures) {
  const gross = monthlyGross(figures);
  if (gross <= SALARY_MONTHLY_CEILING) return null;
  return { error: `إجمالي المرتب الشهري (${gross.toLocaleString('en-US')}) أكبر من الحد (${SALARY_MONTHLY_CEILING.toLocaleString('en-US')}) — راجع الرقم.`, code: 'SALARY_ABOVE_CEILING' };
}

const { sqlCairoToday } = require('./dates');

/** The employee's approved monthly gross today, or null when there is no approved structure. */
async function approvedMonthlySalary(db, { tenantId, staffId }) {
  const [[row]] = await db.query(
    `SELECT base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed FROM salary_structures
      WHERE tenant_id=? AND staff_id=? AND status='APPROVED' AND (effective_to IS NULL OR effective_to >= ${sqlCairoToday()})
      ORDER BY effective_from DESC LIMIT 1`, [tenantId, staffId]);
  return row ? monthlyGross(row) : null;
}

/** { cap, foursEyesAbove, salary } for one employee's advance. */
async function advanceLimits(db, { tenantId, staffId }) {
  const salary = await approvedMonthlySalary(db, { tenantId, staffId });
  if (!salary) return { salary: null, cap: ADVANCE_CAP_WITHOUT_SALARY, fourEyesAbove: 0 };
  return { salary, cap: salary * ADVANCE_SALARY_MULTIPLE, fourEyesAbove: salary * FOUR_EYES_SHARE };
}

/** The refusal for an advance above its cap, or null. */
function advanceCapRefusal(amount, limits) {
  if (Number(amount) <= limits.cap + 0.005) return null;
  return {
    error: limits.salary
      ? `السلفة (${Number(amount).toLocaleString('en-US')}) أكبر من الحد — ${ADVANCE_SALARY_MULTIPLE === 1 ? 'مرتب شهر' : `${ADVANCE_SALARY_MULTIPLE} مرتب`} (${limits.cap.toLocaleString('en-US')}).`
      : `الموظف ملوش هيكل مرتب معتمد، فالسلفة حدها ${ADVANCE_CAP_WITHOUT_SALARY.toLocaleString('en-US')} — اعتمد هيكل المرتب الأول.`,
    code: 'ADVANCE_ABOVE_CEILING',
  };
}

module.exports = {
  SALARY_MONTHLY_CEILING, ADVANCE_SALARY_MULTIPLE, ADVANCE_CAP_WITHOUT_SALARY, FOUR_EYES_SHARE,
  actorIdOf, monthlyGross, salaryCeilingRefusal, approvedMonthlySalary, advanceLimits, advanceCapRefusal,
};
