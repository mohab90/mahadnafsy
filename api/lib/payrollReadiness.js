'use strict';
// What a payroll run's approver should know before approving it (19 Dec 2026, the HR review): data still missing (a salary, a hire date, days nobody marked),
// decisions still waiting (leaves, bonuses, an appeal), an advance about to be taken twice, and figures changed after the run was calculated. Approval closes the
// month (lib/payrollMonthLock.js), so each is named first. Nothing here blocks: the approver goes on after seeing the list.

const { employmentWindow } = require('./payrollProration');
const { STRUCTURE_FOR_MONTH_ON, structureParams } = require('./payrollSalary');
const { LECTURER_ROLES, lecturerOffPayroll } = require('./staffDepartment');
const { getEffectiveHrPolicy } = require('./hrPolicy');
const { cairoYearMonth } = require('./dates');
const { namesAnAdvance } = require('./salaryAdvances');
const { dueAdvances, owedOf } = require('./salaryAdvances');

const monthStartOf = (year, month) => `${year}-${String(month).padStart(2, '0')}-01`;
const nextMonthStartOf = (year, month) => (Number(month) === 12 ? monthStartOf(Number(year) + 1, 1) : monthStartOf(year, Number(month) + 1));

/**
 * Inactive with no leaving date is outside the run (it takes the active and those who left during the month), yet he may have worked days in it: named, so HR sets
 * his leaving date (or reactivates him) and calculates again instead of his month's pay silently never appearing.
 */
async function inactiveWithActivityOf(db, tenantId, { month, year, branch_id: branchId }) {
  const start = monthStartOf(year, month); const end = nextMonthStartOf(year, month);
  const [rows] = await db.query(
    `SELECT s.id AS staff_id, s.name,
            (SELECT COUNT(*) FROM attendance_logs a WHERE a.tenant_id=s.tenant_id AND a.staff_id=s.id AND a.date >= ? AND a.date < ?) AS days
       FROM staff s
      WHERE s.tenant_id=? AND s.deleted_at IS NULL AND s.is_active=0 AND s.termination_date IS NULL AND (?='branch-all' OR s.branch_id=?)
        -- A lecturer with no salary is not on the payroll (lib/staffDepartment.js lecturerOffPayroll): their fees are the lecturers' tab's.
        AND NOT (LOWER(s.role) IN (?) AND COALESCE(s.base_salary, 0) <= 0
                 AND NOT EXISTS (SELECT 1 FROM salary_structures ss0 WHERE ss0.tenant_id=s.tenant_id AND ss0.staff_id=s.id AND ss0.status='APPROVED'))
        AND (s.hire_date IS NULL OR s.hire_date < ?)
        AND (EXISTS (SELECT 1 FROM attendance_logs a WHERE a.tenant_id=s.tenant_id AND a.staff_id=s.id AND a.date >= ? AND a.date < ?)
          OR EXISTS (SELECT 1 FROM employee_bonuses b WHERE b.tenant_id=s.tenant_id AND b.staff_id=s.id AND b.for_month=? AND b.for_year=? AND b.status='APPROVED')
          OR EXISTS (SELECT 1 FROM instructor_fees f WHERE f.tenant_id=s.tenant_id AND f.staff_id=s.id AND f.period_month=? AND f.period_year=? AND f.status='approved'))
      ORDER BY s.name`,
    [start, end, tenantId, branchId, branchId, LECTURER_ROLES, end, start, end, month, year, month, year]);
  return rows.map(row => ({ staffId: row.staff_id, name: row.name, days: Number(row.days) || 0 }));
}

/**
 * A run is a snapshot: an attendance day edited, or a bonus approved (or a deduction taken back), after it was calculated is not in it. Also the basic salary the
 * month would take now against the one in the run (3 Dec 2026: November was calculated on 30 Nov and the salaries were typed after).
 */
async function changedSinceCalculationOf(db, tenantId, run) {
  const start = monthStartOf(run.year, run.month);
  const [[changed]] = await db.query(
    `SELECT
       (SELECT COUNT(DISTINCT a.staff_id) FROM attendance_logs a
          JOIN payroll_items pi ON pi.staff_id=a.staff_id AND pi.tenant_id=a.tenant_id AND pi.payroll_run_id=?
          JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
         WHERE a.tenant_id=? AND a.date >= ? AND a.date < ? + INTERVAL 1 MONTH AND a.updated_at > pr.calculated_at) AS attendance_staff,
       (SELECT COUNT(DISTINCT b.staff_id) FROM employee_bonuses b
          JOIN payroll_items pi ON pi.staff_id=b.staff_id AND pi.tenant_id=b.tenant_id AND pi.payroll_run_id=?
          JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
         WHERE b.tenant_id=? AND b.for_month=? AND b.for_year=?
           AND (b.status='APPROVED' OR (b.status='REJECTED' AND JSON_VALUE(b.calc_json, '$.wasApproved')='1'))
           AND COALESCE(b.approved_at, b.created_at) > pr.calculated_at) AS bonus_staff`,
    [run.id, tenantId, start, start, run.id, tenantId, run.month, run.year]);
  const [salaryChanged] = await db.query(
    `SELECT s.id, s.name, pi.base_salary AS in_run, COALESCE(ss.base_salary, NULLIF(s.base_salary, 0)) AS now_salary
       FROM payroll_items pi
       JOIN staff s ON s.id=pi.staff_id AND s.tenant_id=pi.tenant_id
       LEFT JOIN salary_structures ss ON ${STRUCTURE_FOR_MONTH_ON}
      WHERE pi.payroll_run_id=? AND pi.tenant_id=? AND COALESCE(ss.currency, 'EGP')='EGP'
        AND ROUND(COALESCE(ss.base_salary, NULLIF(s.base_salary, 0), 0), 2) <> ROUND(pi.base_salary, 2)`,
    [...structureParams(run.year, run.month), run.id, tenantId]);
  return {
    attendanceStaff: Number(changed?.attendance_staff) || 0, bonusStaff: Number(changed?.bonus_staff) || 0,
    salaryStaff: salaryChanged.map(row => ({ id: row.id, name: row.name, inRun: Number(row.in_run) || 0, now: Number(row.now_salary) || 0 })),
  };
}

const NAMES_SHOWN = 8;
const listed = names => {
  const distinct = [...new Set(names)];
  return `${distinct.slice(0, NAMES_SHOWN).join('، ')}${distinct.length > NAMES_SHOWN ? ` و${distinct.length - NAMES_SHOWN} غيرهم` : ''}`;
};

/** The open checks of a run, worst first: [{ key, count, text }]; empty when it is ready. */
async function payrollReadiness(db, tenantId, run, changedSince = null) {
  const { month, year } = run;
  const branchId = run.branch_id || 'branch-all';
  const start = monthStartOf(year, month); const end = nextMonthStartOf(year, month);
  const [people] = await db.query(
    `SELECT s.id, s.name, s.role, s.hire_date, s.termination_date, s.is_active, s.attendance_exempt, COALESCE(ss.base_salary, NULLIF(s.base_salary, 0)) AS salary,
            EXISTS (SELECT 1 FROM payroll_items pi WHERE pi.tenant_id=s.tenant_id AND pi.staff_id=s.id AND pi.payroll_run_id=?) AS in_run,
            EXISTS (SELECT 1 FROM payroll_items pi JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
                     WHERE pi.tenant_id=s.tenant_id AND pi.staff_id=s.id AND pr.month=? AND pr.year=? AND pr.status<>'CANCELLED') AS in_any_run,
            (SELECT COUNT(*) FROM attendance_logs a WHERE a.tenant_id=s.tenant_id AND a.staff_id=s.id AND a.date >= ? AND a.date < ?) AS logged
       FROM staff s LEFT JOIN salary_structures ss ON ${STRUCTURE_FOR_MONTH_ON}
      WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (?='branch-all' OR s.branch_id=?)
        AND (s.is_active=1 OR (s.termination_date >= ? AND s.termination_date < ?))
      ORDER BY s.name`,
    [run.id, month, year, start, end, ...structureParams(year, month), tenantId, branchId, branchId, start, end]);
  const due = people
    .filter(person => !lecturerOffPayroll({ role: person.role, hasSalary: Number(person.salary) > 0 }))
    .map(person => ({ ...person, window: employmentWindow({ hireDate: person.hire_date, terminationDate: person.termination_date, isActive: person.is_active, year, month }) }))
    .filter(person => person.window.include);
  const inRun = due.filter(person => Number(person.in_run));
  const ids = inRun.map(person => person.id);

  const checks = [];
  const add = (key, names, text) => { if (names.length) checks.push({ key, count: new Set(names).size, text: text(new Set(names).size, listed(names)) }); };
  const left = due.filter(person => !Number(person.in_any_run));
  add('noSalary', left.filter(person => !(Number(person.salary) > 0)).map(person => person.name), (n, who) => `${n} موظف من غير راتب أساسي ومش في المسير: ${who}`);
  add('notInRun', left.filter(person => Number(person.salary) > 0).map(person => person.name), (n, who) => `${n} موظف ليهم راتب ومش في المسير — احسبه تاني: ${who}`);

  const changed = changedSince || await changedSinceCalculationOf(db, tenantId, run);
  if (changed.attendanceStaff) checks.push({ key: 'attendanceChanged', count: changed.attendanceStaff, text: `حضور ${changed.attendanceStaff} موظف اتعدّل بعد حساب المسير — احسبه تاني` });
  if (changed.bonusStaff) checks.push({ key: 'bonusChanged', count: changed.bonusStaff, text: `مكافآت أو خصومات ${changed.bonusStaff} موظف اتغيرت بعد حساب المسير — احسبه تاني` });
  add('salaryChanged', changed.salaryStaff.map(row => row.name), (n, who) => `راتب ${n} موظف اتغير بعد حساب المسير — احسبه تاني: ${who}`);

  if (ids.length) {
    // An advance payroll takes this month beside an approved deduction that names it, or is of exactly the same amount: taken twice.
    const [deductions] = await db.query(
      `SELECT b.staff_id, s.name, b.amount, b.reason FROM employee_bonuses b JOIN staff s ON s.id=b.staff_id AND s.tenant_id=b.tenant_id
        WHERE b.tenant_id=? AND b.staff_id IN (?) AND b.for_month=? AND b.for_year=? AND b.type='deduction' AND b.status='APPROVED'`, [tenantId, ids, month, year]);
    const advances = deductions.length ? (await dueAdvances(db, tenantId, ids, year, month)).filter(row => row.due_now > 0 && owedOf(row) > 0) : [];
    add('advanceTwice', deductions.filter(row => advances.some(advance => advance.staff_id === row.staff_id
      && (namesAnAdvance(row.reason) || Math.abs(Number(advance.due_now) - Number(row.amount)) < 0.01))).map(row => row.name),
    (n, who) => `سلفة ${n} موظف ممكن تتخصم مرتين (من السلف ومن خصم يدوي): ${who}`);

    const [leaves] = await db.query(
      `SELECT s.name FROM leaves l JOIN staff s ON s.id=l.staff_id AND s.tenant_id=l.tenant_id
        WHERE l.tenant_id=? AND l.staff_id IN (?) AND l.status='PENDING' AND l.start_date < ? AND l.end_date >= ?`, [tenantId, ids, end, start]);
    add('pendingLeaves', leaves.map(row => row.name), (n, who) => `طلبات إجازة أو إذن في الشهر مستنية قرار لـ ${n} موظف: ${who}`);
    const [adjustments] = await db.query(
      `SELECT s.name FROM employee_bonuses b JOIN staff s ON s.id=b.staff_id AND s.tenant_id=b.tenant_id
        WHERE b.tenant_id=? AND b.staff_id IN (?) AND b.for_month=? AND b.for_year=? AND b.status='PENDING'`, [tenantId, ids, month, year]);
    add('pendingAdjustments', adjustments.map(row => row.name), (n, who) => `مكافآت أو خصومات لـ ${n} موظف مستنية الاعتماد ومش داخلة في المسير: ${who}`);
    const [appeals] = await db.query(
      `SELECT s.name FROM disciplinary_records d JOIN employee_bonuses b ON b.id=d.id AND b.tenant_id=d.tenant_id AND b.status='APPROVED' AND b.for_month=? AND b.for_year=?
         JOIN staff s ON s.id=d.staff_id AND s.tenant_id=d.tenant_id
        WHERE d.tenant_id=? AND d.staff_id IN (?) AND d.status='appealed'`, [month, year, tenantId, ids]);
    add('appealedDeduction', appeals.map(row => row.name), (n, who) => `${n} موظف متظلّم من جزاء خصمه داخل في المسير: ${who}`);
  }

  // Only once the month is over: a running month always has days nobody has marked yet.
  const now = cairoYearMonth();
  if (Number(year) * 12 + Number(month) < now.year * 12 + now.month) {
    const workDays = Number((await getEffectiveHrPolicy(db, tenantId, start))?.work_days_per_month) || 26;
    add('unmarkedDays', inRun.filter(person => !Number(person.attendance_exempt) && Math.floor(workDays * person.window.paidDays / 30) > Number(person.logged)).map(person => person.name),
      (n, who) => `${n} موظف عندهم أيام محدش سجّل فيها حضور أو غياب ومش متخصمة: ${who}`);
  }
  const inactive = await inactiveWithActivityOf(db, tenantId, { month, year, branch_id: branchId });
  add('inactiveWithActivity', inactive.map(row => row.name), (n, who) => `${n} موظف غير نشط ليهم شغل في الشهر ومن غير تاريخ ترك: ${who}`);
  add('noHireDate', inRun.filter(person => person.window.noHireDate).map(person => person.name), (n, who) => `${n} موظف من غير تاريخ تعيين فاتحسبلهم الشهر كامل: ${who}`);
  return checks;
}

module.exports = { changedSinceCalculationOf, inactiveWithActivityOf, payrollReadiness };
