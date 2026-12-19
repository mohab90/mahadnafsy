'use strict';
// What an approved appraisal is worth (19 Dec 2026): a share of the month's basic salary by its grade, set by whoever runs payroll and nothing until they set it. It is
// written as a PENDING bonus with the appraisal's own id (one appraisal, one bonus), so a second person approves it and payroll takes it like any other.

const { getTenantSetting, setTenantSetting } = require('./tenantSettings');
const { getFxToEgp } = require('./finance');
const { dayPayEgp } = require('./payrollSalary');
const { PAY_MONTH_DAYS } = require('./payrollCalc');
const { RuleRefusal } = require('./ruleRefusal');
const { addAdjustment } = require('./salaryAdjustments');

const KEY = 'hr_appraisal_pay';
const SOURCE = 'APPRAISAL';
const GRADES = ['A', 'B', 'C', 'D', 'F'];
/** The one scale an appraisal is graded on. */
const gradeOf = score => (score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F');

/** { A: percent, … }: the share of the basic salary each grade adds. */
async function appraisalPayPlan(db, tenantId) {
  const saved = await getTenantSetting(KEY, { tenantId, fallback: {}, db }) || {};
  return Object.fromEntries(GRADES.map(grade => [grade, Math.min(100, Math.max(0, Number(saved[grade]) || 0))]));
}

async function saveAppraisalPayPlan(db, { tenantId, plan, actorId = null }) {
  const next = {};
  for (const grade of GRADES) {
    const value = plan?.[grade] === '' || plan?.[grade] == null ? 0 : Number(plan[grade]);
    if (!(Number.isFinite(value) && value >= 0 && value <= 100)) throw new RuleRefusal({ error: 'النسبة لازم تكون رقم من 0 لـ 100', code: 'APPRAISAL_PAY_INVALID' }, 400);
    next[grade] = value;
  }
  await setTenantSetting(KEY, next, { tenantId, actorId, db });
  return next;
}

/** Inside the approval's transaction. @returns {Promise<null | { id, amount, percent, month, year }>} null when the grade is worth nothing. */
async function payForAppraisal(db, { tenantId, appraisal, createdBy = null }) {
  const percent = (await appraisalPayPlan(db, tenantId))[appraisal.grade] || 0;
  if (!percent) return null;
  const month = Number(appraisal.period_month); const year = Number(appraisal.period_year);
  const dayPay = await dayPayEgp(db, tenantId, appraisal.staff_id, year, month, await getFxToEgp(tenantId));
  if (!(dayPay > 0)) throw new RuleRefusal({ error: 'الموظف من غير راتب أساسي، فمكافأة التقييم مش هتتحسب — سجّل الراتب الأول.', code: 'APPRAISAL_NO_SALARY' });
  const written = await addAdjustment(db, {
    id: appraisal.id, tenantId, staffId: appraisal.staff_id, type: 'bonus', amount: Math.round(dayPay * PAY_MONTH_DAYS * percent) / 100,
    reason: `مكافأة تقييم ${month}/${year}: تقدير ${appraisal.grade} (${percent}% من الأساسي)`, month, year, source: SOURCE, calc: { grade: appraisal.grade, percent }, createdBy,
  });
  return { id: written.id, amount: written.amount, percent, month: written.month, year: written.year };
}

module.exports = { GRADES, gradeOf, appraisalPayPlan, saveAppraisalPayPlan, payForAppraisal };
