'use strict';
const { Router } = require('express');
const { holdsOwnerPowers } = require('../../middleware/auth');
const router = Router();
const { hrError, requirePermission, requireAnyPermission, logger, pool, getStaffIdByEmail, tryJson, requireAuth, requireAdmin, requireAdminOrStaff, createNotification, uuidv4, postJournalEntry, logFinancialAudit, _resolveStaffByUser } = require('./_shared');
const { requireHr, staffReachSql, seesHrPay } = require('../../lib/branchHr');
const { hasPermission } = require('../../constants/permissions');
const { getEffectiveHrPolicy } = require('../../lib/hrPolicy');
const { getFxToEgp, getFxSnapshot, isFxSnapshotUsable } = require('../../lib/finance');
const { computePayrollLine, ABSENCE_CHARGED_DAYS_SQL, LATE_DEDUCTION_DAYS_SQL, PRESENT_DAYS_SQL } = require('../../lib/payrollCalc');
const { STRUCTURE_FOR_MONTH_ON, structureParams } = require('../../lib/payrollSalary');
const { dateOnlyInTimeZone, cairoYearMonth, cairoToday } = require('../../lib/dates');
const { toNumbers } = require('../../lib/mappers');
const { readDeviceSheet } = require('../../lib/attendanceSheet');
const { importAttendanceMonth } = require('../../lib/attendanceImport');
const { freeDaysFor, normalizePolicy } = require('../../lib/attendancePolicy');
const { closedMonthRefusal } = require('../../lib/payrollMonthLock');
const { departmentOf, lecturerOffPayroll, LECTURER_ROLES } = require('../../lib/staffDepartment');
const { leaveBalances } = require('../../lib/leaveBalance');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { computeMonthlyBonuses } = require('../../lib/monthlyBonuses');
const { getTenantSetting } = require('../../lib/tenantSettings');
const { normalizeCommissionSettings, commissionRuleFor, commissionOf } = require('../../lib/payrollCommission');
const { sheetFiguresOf } = require('../../lib/roundProgress');
const { employmentWindow } = require('../../lib/payrollProration');
const { isSelfMutation } = require('../../lib/hrSelfMutation');
const { dueAdvances, owedEgp, allocateAdvances, recoverAdvancesOfPaidRun } = require('../../lib/salaryAdvances');
const { withdraw } = require('../../lib/boxWithdrawals');
const { BOXES_BUSY, acquireBoxLock, payScopeRefusal, releaseBoxLock } = require('../../lib/boxLock');
const { SALARY_ACCOUNT } = require('../../lib/salaryPayout');
const { clearCarry, writeCarry } = require('../../lib/payrollCarry');

// Every money column on a payslip, including the aliases this file's SELECTs
// add. The panel adds four deductions together and totals the column; against
// mysql2's DECIMAL strings that is concatenation, so a real 650 EGP deduction
// rendered as «—» and the run total printed as "09500.008000.00".
const PAYROLL_ITEM_MONEY = [
  'base_salary', 'total_allowances', 'commission', 'bonus', 'net_salary',
  'late_deductions', 'absence_deductions', 'advance_deductions', 'other_deductions',
  'allowances_total', 'late_deduction', 'absence_deduction', 'advance_deduction',
  'other_deduction', 'bonus_amount', 'instructor_earnings',
];
const PAYROLL_RUN_MONEY = ['total_amount'];

function parseCsvRow(line) {
  const fields = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && quoted && line[i + 1] === '"') {
      value += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      fields.push(value.trim());
      value = '';
    } else {
      value += char;
    }
  }
  if (quoted) throw new Error('Unclosed CSV quote');
  fields.push(value.trim());
  return fields;
}

const validClockTime = value => !value || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value));
const clockMinutes = value => {
  const [hours, minutes] = String(value || '00:00').split(':').map(Number);
  return hours * 60 + minutes;
};

router.get('/api/admin/hr/payroll', requireAuth, requireAdminOrStaff, requirePermission('view_salaries'), async (req, res) => {
  try {
    const [runs] = await pool.query(`
      SELECT pr.*,
        s.name AS calculated_by_name,
        s2.name AS approved_by_name
      FROM payroll_runs pr
      LEFT JOIN staff s  ON s.id=pr.calculated_by AND s.tenant_id=pr.tenant_id
      LEFT JOIN staff s2 ON s2.id=pr.approved_by AND s2.tenant_id=pr.tenant_id
      WHERE pr.tenant_id=?
      ORDER BY pr.year DESC, pr.month DESC
      -- Ten years of months, each branch's run its own row: 24 hid a branch's runs after a year (QA 49).
      LIMIT 240
    `, [req.tenantId]);
    res.json(runs.map(run => toNumbers(run, PAYROLL_RUN_MONEY)));
  } catch (e) { logger.error('[hr/payroll]', e.message); hrError(res, e); }
});

// POST /api/admin/hr/payroll/calculate — calculate payroll for a month
router.post('/api/admin/hr/payroll/calculate', requireAuth, requireAdminOrStaff, requirePermission('manage_payroll'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { month, year, notes } = req.body;
    const m = parseInt(month) || cairoYearMonth().month;
    const y = parseInt(year)  || cairoYearMonth().year;
    // Guard against malformed input (e.g. a combined "YYYY-MM" string) overflowing
    // the small month/year columns and surfacing as an opaque 500.
    if (m < 1 || m > 12 || y < 2000 || y > 2100) {
      return res.status(400).json({ error: 'شهر أو سنة غير صالحة' });
    }
    const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
    const nextMonthStart = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const tenantId = req.tenantId || req.user?.tenant_id || 'tenant-default';
    const branchId = req.body?.branch_id || 'branch-all';
    // QA 43: a commission or a teaching fee recorded for a month whose run was already approved or paid stayed waiting for good. This run takes it too:
    // the month's own rows, or an earlier month's not yet in any run, when that month is closed.
    const monthIndex = y * 12 + m;
    const lateRows = (table, monthCol, yearCol, waitingSql) => `((${table}.${monthCol}=? AND ${table}.${yearCol}=?) OR (${table}.${yearCol}*12+${table}.${monthCol} < ? AND ${waitingSql} AND ${table}.payroll_run_id IS NULL
      AND EXISTS (SELECT 1 FROM payroll_runs closed WHERE closed.tenant_id=${table}.tenant_id AND closed.month=${table}.${monthCol} AND closed.year=${table}.${yearCol} AND closed.status IN ('APPROVED','PAID'))))`;
    const commissionMonths = lateRows('crm_commissions', 'month', 'year', "crm_commissions.status='PENDING'");
    const feeMonths = lateRows('instructor_fees', 'period_month', 'period_year', "instructor_fees.status='approved'");

    const allowedBranchIds = new Set(['branch-all', 'branch-other', 'branch-daqqi', 'branch-tagamoa', 'branch-online-egypt', 'branch-online-saudi', 'branch-online-abroad']);
    if (!allowedBranchIds.has(branchId)) return res.status(400).json({ error: 'فرع غير صالح' });
    const actorId = req.staffRecord?.id || req.user?.uid || null;
    await conn.beginTransaction();
    transactionStarted = true;
    await conn.query(
      'INSERT IGNORE INTO payroll_period_locks (tenant_id,year,month) VALUES (?,?,?)',
      [tenantId, y, m]
    );
    await conn.query(
      'SELECT tenant_id FROM payroll_period_locks WHERE tenant_id=? AND year=? AND month=? FOR UPDATE',
      [tenantId, y, m]
    );
    const [overlappingRuns] = await conn.query(
      `SELECT id,branch_id,status FROM payroll_runs
        WHERE tenant_id=? AND year=? AND month=? AND status<>'CANCELLED'
          AND branch_id<>?
          AND (branch_id='branch-all' OR ?='branch-all')
        LIMIT 1`,
      [tenantId, y, m, branchId, branchId]
    );
    if (overlappingRuns.length) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({
        error: 'A whole-tenant payroll run cannot overlap branch payroll runs for the same month',
        code: 'PAYROLL_SCOPE_OVERLAP',
        conflicting_run_id: overlappingRuns[0].id,
      });
    }
    const policy = await getEffectiveHrPolicy(
      conn, tenantId, `${y}-${String(m).padStart(2, '0')}-01`
    );
    // Passed through as read. The "|| 26" that used to stand here could not
    // fire: work_days_per_month is DECIMAL and mysql2 returns DECIMAL as a
    // string, so a stored zero arrives as the truthy "0.00". computePayrollLine
    // guards the divisors itself, which is where the arithmetic happens and the
    // guard cannot be defeated by a column type.
    const workDaysPerMonth = Number(policy.work_days_per_month);
    const workdayMinutes = Number(policy.workday_minutes);

    // Create-or-lock the scoped run without mutating an approved/paid run. The
    // unique (tenant,branch,month,year) key serializes concurrent calculations.
    await conn.query(`
      INSERT IGNORE INTO payroll_runs (month, year, status, notes, calculated_by, tenant_id, branch_id, calculated_at)
      VALUES (?, ?, 'CALCULATED', ?, ?, ?, ?, NOW())
    `, [m, y, notes || null, actorId, tenantId, branchId]);

    const [[run]] = await conn.query(`SELECT id,status FROM payroll_runs WHERE month=? AND year=? AND tenant_id=? AND branch_id=? FOR UPDATE`, [m, y, tenantId, branchId]);
    // A cancelled run is calculated again from scratch: the unique key keeps one
    // row per month and branch, so refusing it closed that month for good
    // (MED-14) — nothing on the screen reopens a cancelled run.
    if (!run || !['DRAFT', 'CALCULATED', 'CANCELLED'].includes(run.status)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يمكن إعادة احتساب مسير معتمد أو مدفوع' });
    }
    const runId = run.id;
    // What this run carried to next month last time it was calculated is worked out again below (lib/payrollCarry.js).
    await clearCarry(conn, { tenantId, runId });
    await conn.query(
      "UPDATE payroll_runs SET status='CALCULATED',notes=?,calculated_by=?,calculated_at=NOW(),approved_by=NULL,approved_at=NULL WHERE id=? AND tenant_id=?",
      [notes || null, actorId, runId, tenantId]
    );
    // A recalculation is a full deterministic rebuild. Release only commissions
    // previously reserved by this run, then remove stale staff items.
    await conn.query(
      "UPDATE crm_commissions SET status='PENDING',payroll_run_id=NULL WHERE payroll_run_id=? AND tenant_id=? AND status='INCLUDED_IN_PAYROLL'",
      [runId, tenantId]
    );
    await conn.query(
      "UPDATE instructor_fees SET status='approved',payroll_run_id=NULL WHERE payroll_run_id=? AND tenant_id=? AND status='included_in_payroll'",
      [runId, tenantId]
    );
    await conn.query('DELETE FROM payroll_items WHERE payroll_run_id=? AND tenant_id=?', [runId, tenantId]);

    // Get all active staff with salary structures
    const [employees] = await conn.query(`
      SELECT s.id AS staff_id, s.name, s.role, s.department_id, s.base_salary AS staff_base_salary, s.hire_date, s.termination_date, s.is_active,
        ss.base_salary, ss.housing_allowance, ss.transport_allowance,
        ss.food_allowance, ss.other_fixed, ss.deduction_social_insurance, ss.deduction_tax, ss.is_insured,
        ss.other_allowances_json,ss.currency AS salary_currency
      FROM staff s
      LEFT JOIN salary_structures ss ON ${STRUCTURE_FOR_MONTH_ON}
       WHERE s.deleted_at IS NULL AND s.tenant_id=?
         AND (?='branch-all' OR s.branch_id=?)
         -- Someone who left during the month is paid for the days he worked (offboarding sets termination_date); one who left before it is not in the run.
         AND (s.is_active=1 OR (s.termination_date >= ? AND s.termination_date < ?))
    `, [...structureParams(y, m), tenantId, branchId, branchId, monthStart, nextMonthStart]);
    // QA 42: one moved between branches is already in the other branch's run for this month (or in the all-branches run). Paid there, not twice: left out of
    // this run and named in the answer. A cancelled run holds nobody.
    const [inOtherRun] = employees.length ? await conn.query(
      `SELECT DISTINCT pi.staff_id, pr.branch_id
         FROM payroll_items pi
         JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
        WHERE pi.tenant_id=? AND pr.month=? AND pr.year=? AND pr.id<>? AND pr.status<>'CANCELLED' AND pi.staff_id IN (?)`,
      [tenantId, m, y, runId, employees.map(e => e.staff_id)]
    ) : [[]];
    const paidInOtherRun = new Map(inOtherRun.map(row => [row.staff_id, row.branch_id]));
    const inAnotherRun = employees.filter(e => paidInOtherRun.has(e.staff_id)).map(e => ({ id: e.staff_id, name: e.name, branchId: paidInOtherRun.get(e.staff_id) }));
    if (inAnotherRun.length) employees.splice(0, employees.length, ...employees.filter(e => !paidInOtherRun.has(e.staff_id)));
    // A lecturer with no salary of their own is not on the payroll (lib/staffDepartment.js lecturerOffPayroll): their fees are the lecturers' tab's. They used to
    // be skipped here for having no basic salary, so nothing they were owed moves.
    employees.splice(0, employees.length, ...employees.filter(e => !lecturerOffPayroll({ role: e.role, hasSalary: e.base_salary != null || Number(e.staff_base_salary) > 0 })));
    // The days of the month each one belonged to (lib/payrollProration.js). Not yet hired, or gone before the month: not in this run. No hire date: the full month, said below.
    const windows = new Map();
    const noHireDate = [];
    for (let i = employees.length - 1; i >= 0; i -= 1) {
      const employee = employees[i];
      const window = employmentWindow({ hireDate: employee.hire_date, terminationDate: employee.termination_date, isActive: employee.is_active, year: y, month: m });
      if (!window.include) { employees.splice(i, 1); continue; }
      windows.set(employee.staff_id, window);
      if (window.noHireDate) noHireDate.unshift({ staffId: employee.staff_id, name: employee.name });
    }
    // The basic salary HR types on the employee («الراتب الأساسي», staff.base_salary)
    // counts when no approved salary structure covers the month; a structure,
    // with its allowances and approval trail, wins when there is one.
    for (const employee of employees) {
      if (employee.base_salary == null && Number(employee.staff_base_salary) > 0) {
        employee.base_salary = employee.staff_base_salary;
        employee.salary_source = 'staff_file';
      } else {
        employee.salary_source = employee.base_salary == null ? null : 'salary_structure';
      }
    }
    const missingSalary = employees.filter(employee => employee.base_salary == null);
    // «الصافي لسه ما اتحسبش»: ten employees with no basic salary stopped the whole month. The month sheet's button asks to calculate everyone who has a salary and
    // to be told, by name, who was left out; the plain call still refuses.
    const skippedNoSalary = req.body?.skip_missing_salary === true ? missingSalary.map(employee => ({ id: employee.staff_id, name: employee.name })) : [];
    if (skippedNoSalary.length) employees.splice(0, employees.length, ...employees.filter(employee => employee.base_salary != null));
    if (missingSalary.length && !skippedNoSalary.length) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({
        error: 'Payroll cannot be calculated while active employees are missing an approved salary structure',
        code: 'PAYROLL_SALARY_MISSING',
        staff: missingSalary.slice(0, 20).map(employee => ({ id: employee.staff_id, name: employee.name })),
        missingCount: missingSalary.length,
      });
    }

    // ── Batch-fetch all payroll metrics (avoid N+1 — one query per metric for ALL staff) ──
    const empIds = employees.map(e => e.staff_id);

    // The automatic sales commission is off unless the owner switched it on (lib/payrollCommission.js): each employee's rule, and the month's figures only
    // for those a rule asks for — commission rows written at payment time, or course sales (certificate money is not course money) for a percentage.
    const commissionSettings = normalizeCommissionSettings(await getTenantSetting('payroll_commission', { tenantId, fallback: {}, db: conn }));
    const commissionRules = new Map(employees.map(e => [e.staff_id, commissionRuleFor(commissionSettings, { staffId: e.staff_id, departmentId: e.department_id })]));
    const paidByRules = empIds.filter(id => commissionRules.get(id).mode === 'RULES');
    const paidByPercent = empIds.filter(id => commissionRules.get(id).mode === 'PERCENT');
    const [ccBatch] = paidByRules.length ? await conn.query(`
      SELECT staff_id, COALESCE(SUM(commission_amount),0) AS amt, COUNT(*) AS cnt
      FROM crm_commissions
      -- This run's own rows were let go above, so one still INCLUDED_IN_PAYROLL is another run's: not counted again here.
      WHERE staff_id IN (?) AND ${commissionMonths} AND tenant_id=? AND status='PENDING'
      GROUP BY staff_id
    `, [paidByRules, m, y, monthIndex, tenantId]) : [[]];
    const ccMap = Object.fromEntries(ccBatch.map(r => [r.staff_id, { amt: parseFloat(r.amt) || 0, cnt: parseInt(r.cnt) || 0 }]));
    const [salesBatch] = paidByPercent.length ? await conn.query(`
      SELECT staff_id, COALESCE(SUM(amount_egp),0) AS total_sales
      FROM payments
      WHERE staff_id IN (?) AND status='paid' AND tenant_id=? AND deleted_at IS NULL
        AND COALESCE(payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER') AND date >= ? AND date < ?
      GROUP BY staff_id
    `, [paidByPercent, tenantId, monthStart, nextMonthStart]) : [[]];
    const salesMap = Object.fromEntries(salesBatch.map(r => [r.staff_id, parseFloat(r.total_sales) || 0]));

    // Batch attendance stats
    const [attBatch] = empIds.length ? await conn.query(`
      SELECT a.staff_id,
        COUNT(CASE WHEN a.status='ABSENT' THEN 1 END) AS absent_days,
        COUNT(CASE WHEN a.status='ABSENT' AND (a.permit_used IS NULL OR a.permit_used <> 'excused') THEN 1 END) AS unexcused_absent_days,
        COALESCE(SUM(${ABSENCE_CHARGED_DAYS_SQL}),0) AS absent_charged_days,
        COALESCE(SUM(CASE WHEN a.leave_id IS NOT NULL AND l.type='UNPAID'
                          THEN IF(a.status='HALF_DAY',0.5,1) ELSE 0 END),0) AS unpaid_leave_days,
        -- A morning permission HR approved is lateness nobody is charged for.
        COALESCE(SUM(CASE WHEN EXISTS (
            SELECT 1 FROM leaves lp WHERE lp.tenant_id=a.tenant_id AND lp.staff_id=a.staff_id
               AND lp.type='LATE_PERMIT' AND lp.status='APPROVED' AND a.date BETWEEN lp.start_date AND lp.end_date)
          THEN 0 WHEN a.deduction_days IS NOT NULL THEN 0 ELSE a.late_minutes END), 0) AS late_minutes,
        -- Days judged under the policy's tiers (fingerprint sheet import) carry
        -- their own deduction in days; only older rows are charged per minute.
        COALESCE(SUM(${LATE_DEDUCTION_DAYS_SQL}), 0) AS late_deduction_days,
        -- A weekly day off that was worked, in days of pay (migration 382).
        COALESCE(SUM(a.overtime_days), 0) AS overtime_days,
        COALESCE(SUM(${PRESENT_DAYS_SQL}),0) AS present_days,
        COUNT(*) AS logged_days
      FROM attendance_logs a
      LEFT JOIN leaves l ON l.tenant_id=a.tenant_id AND l.id=a.leave_id
      JOIN staff st ON st.id=a.staff_id AND st.tenant_id=a.tenant_id
      WHERE a.tenant_id=? AND a.staff_id IN (?) AND a.date >= ? AND a.date < ?
        -- Days before the hire date or after the last working day are not absences or lateness (11 Nov 2026).
        AND (st.hire_date IS NULL OR a.date >= st.hire_date)
        AND (st.termination_date IS NULL OR (st.is_active=1 AND st.termination_date < ?) OR a.date <= st.termination_date)
        -- One who does not punch in (migration 484) is charged no absence or lateness: the whole month is paid.
        AND st.attendance_exempt=0
      GROUP BY a.staff_id
    `, [tenantId, empIds, monthStart, nextMonthStart, monthStart]) : [[]];
    const attMap = Object.fromEntries(attBatch.map(r => [r.staff_id, r]));

    // Every disbursed advance due this month or earlier, with what is still owed on it (lib/salaryAdvances.js): one the salary could not carry last month comes round
    // again, oldest first. Nothing is written to an advance here — only a PAID run does that.
    const advBatch = await dueAdvances(conn, tenantId, empIds, y, m);

    const [bonusBatch] = empIds.length ? await conn.query(
      `SELECT staff_id,type,currency,COALESCE(SUM(amount),0) amount
         FROM employee_bonuses
        WHERE tenant_id=? AND staff_id IN (?) AND for_month=? AND for_year=? AND status='APPROVED'
        GROUP BY staff_id,type,currency`,
      [tenantId, empIds, m, y]
    ) : [[]];
    const [feeBatch] = empIds.length ? await conn.query(
      `SELECT staff_id,currency,COALESCE(SUM(total_amount),0) amount,COUNT(*) count
         FROM instructor_fees
        WHERE tenant_id=? AND staff_id IN (?) AND ${feeMonths} AND status='approved'
        GROUP BY staff_id,currency`,
      [tenantId, empIds, m, y, monthIndex]
    ) : [[]];
    // Payroll converts foreign salaries, advances, bonuses and instructor fees
    // through these rates, and getFxToEgp hands them over without asking
    // whether the snapshot is usable — unlike toEgp, which every inbound money
    // path goes through and which refuses a stale or fallback snapshot outright.
    // So on a day when a 5,000 SAR *payment* would be rejected, a 5,000 SAR
    // salary would still post to the ledger at the hardcoded fallback of 13.
    //
    // No non-EGP salary exists today, so this is a trap rather than a live
    // fault — which is exactly when it is cheap to close. Only the currencies
    // actually in play are checked, so an all-EGP payroll never consults FX.
    const fxRates = await getFxToEgp(tenantId);
    const fxSnapshot = await getFxSnapshot(tenantId);
    const currenciesInPlay = new Set([
      ...employees.map(e => String(e.salary_currency || 'EGP').toUpperCase()),
      ...advBatch.map(r => String(r.currency || 'EGP').toUpperCase()),
      ...bonusBatch.map(r => String(r.currency || 'EGP').toUpperCase()),
      ...feeBatch.map(r => String(r.currency || 'EGP').toUpperCase()),
    ]);
    for (const currency of currenciesInPlay) {
      if (!isFxSnapshotUsable(fxSnapshot, currency)) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({
          error: `سعر صرف ${currency} غير محدث — لا يمكن احتساب المرتبات بسعر تقديري`,
          code: 'FX_SNAPSHOT_UNAVAILABLE',
        });
      }
    }
    const advancesOf = {};
    for (const row of advBatch) (advancesOf[row.staff_id] ||= []).push(row);
    const bonusMap = {};
    for (const row of bonusBatch) {
      const amounts = bonusMap[row.staff_id] ||= { bonus: 0, deduction: 0 };
      amounts[row.type] += Number(row.amount || 0) * Number(fxRates[String(row.currency || 'EGP').toUpperCase()] || 1);
    }
    const feeMap = {};
    for (const row of feeBatch) {
      const fees = feeMap[row.staff_id] ||= { amount: 0, count: 0 };
      fees.amount += Number(row.amount || 0) * Number(fxRates[String(row.currency || 'EGP').toUpperCase()] || 1);
      fees.count += Number(row.count || 0);
    }

    const attendanceWarnings = [];
    const nowInCairo = cairoYearMonth();
    const isClosedMonth = y < nowInCairo.year || (y === nowInCairo.year && m < nowInCairo.month);

    // For each employee, calculate net salary (now pure in-memory — no per-employee DB queries for att/comm/adv)
    for (const emp of employees) {
      const window = windows.get(emp.staff_id);
      const salaryCurrency = String(emp.salary_currency || 'EGP').toUpperCase();
      const salaryFx = Number(fxRates[salaryCurrency] || 1);
      const baseSalary = (parseFloat(emp.base_salary) || 0) * salaryFx;
      // Attendance from batch map
      const attStats = attMap[emp.staff_id] || { absent_days: 0, late_minutes: 0, present_days: 0 };
      const presentDays = Number(attStats.present_days) || 0;
      // A day nobody marked is not an absence, as far as this run can tell — and it
      // costs the employee nothing. Absence is only ever deducted from a row marked
      // ABSENT, and nothing marks one automatically, so an employee with no record
      // for most of a closed month calculates exactly like one who attended every
      // day. It is reported here instead of being deducted: marking absences by
      // itself would dock pay for anyone not using the check-in yet.
      if (isClosedMonth) {
        const unmarkedDays = Math.max(0, Math.floor((Number(workDaysPerMonth) || 26) * window.paidDays / 30) - (Number(attStats.logged_days) || 0));
        if (unmarkedDays > 0) attendanceWarnings.push({ staffId: emp.staff_id, name: emp.name, unmarkedDays });
      }
      const bonusTotal = bonusMap[emp.staff_id]?.bonus || 0;
      const deductionTotal = bonusMap[emp.staff_id]?.deduction || 0;
      const commissionRule = commissionRules.get(emp.staff_id);
      const earned = commissionOf(commissionRule, { rules: ccMap[emp.staff_id], sales: salesMap[emp.staff_id] });

      // The arithmetic itself lives in lib/payrollCalc.js so it can be unit
      // tested — it used to be inline here, which is why the money-critical part
      // of HR had almost no coverage. Moved verbatim: same operations, same order.
      const line = computePayrollLine(emp, {
        salaryFx,
        baseSalary,
        paidDays: window.paidDays,
        workdayMinutes,
        attendance: attStats,
        advanceDeduction: owedEgp(advancesOf[emp.staff_id] || [], fxRates),
        instructorEarnings: feeMap[emp.staff_id]?.amount || 0,
        commission: earned.amount,
        bonus: bonusTotal,
        deduction: deductionTotal,
      });
      const {
        housing, transport, food, otherFixed, totalAllowances,
        dedSocial, dedTax, absentDays, lateMins,
        absenceDeduction, lateDeduction,
        advanceDeduction, advanceApplied, advanceCarried, deductionCarried,
        instructorEarnings, grossSalary, totalDeductions, netSalary,
        unpaidLeaveDays, paidBase,
      } = line;
      // How the advances were taken on this payslip: which, how much, and what is still owed afterwards. A PAID run adds exactly this to the advances.
      const advanceSplit = allocateAdvances(advancesOf[emp.staff_id] || [], advanceApplied, fxRates);

      const allowancesJson = JSON.stringify({ housing, transport, food, other: otherFixed });
      // calculation_details makes the payslip reconcile with net_salary (bonus &
      // instructor earnings used to be folded into net invisibly).
      const calcDetails = JSON.stringify({
        instructorEarnings,
        instructorEarningsSource: 'approved_instructor_fees',
        instructorFeeCount: feeMap[emp.staff_id]?.count || 0,
        commissionSource: earned.source, commissionRate: commissionRule.mode === 'PERCENT' ? commissionRule.rate : null,
        totalSalesEgp: commissionRule.mode === 'PERCENT' ? Math.round((salesMap[emp.staff_id] || 0) * 100) / 100 : null,
        bonusTotal, deductionTotal, dedSocial, dedTax, unpaidLeaveDays, salaryCurrency, salaryFx,
        salarySource: emp.salary_source, unexcusedAbsentDays: line.unexcusedAbsentDays, absenceChargedDays: line.absenceChargedDays, lateDeductionDays: Number(attStats.late_deduction_days) || 0,
        overtimeDays: line.overtimeDays, overtimePay: line.overtimePay,
        // The days of the month he was paid for, and the whole month's basic salary they were taken from (the payslip says «من يوم X» / «لحد يوم Y»).
        proration: window.partial || window.noHireDate ? { partial: window.partial, paidDays: window.paidDays, monthDays: window.monthDays, fromDay: window.joinedInMonth ? window.fromDay : null, toDay: window.leftInMonth ? window.toDay : null, fullBase: baseSalary, noHireDate: window.noHireDate } : null,
        advances: advanceSplit.lines.filter(a => a.owedBefore > 0), advanceOwedBefore: advanceSplit.owedBefore, advanceOwedAfter: advanceSplit.owedAfter,
        // What the deductions took beyond the pay: next month's run takes it (lib/payrollCarry.js).
        deductionCarried: Math.round(deductionCarried * 100) / 100,
        policyId: policy.id, policyVersion: policy.version,
      });
      await conn.query(`
        INSERT INTO payroll_items
          (payroll_run_id, staff_id, base_salary, allowances_json, total_allowances,
           commission, bonus, late_deductions, absence_deductions, advance_deductions,
           other_deductions, net_salary, attendance_days, absent_days, late_minutes,
           commission_count, calculation_details, tenant_id, branch_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE
          base_salary=VALUES(base_salary), allowances_json=VALUES(allowances_json),
          total_allowances=VALUES(total_allowances), commission=VALUES(commission),
          bonus=VALUES(bonus),
          late_deductions=VALUES(late_deductions), absence_deductions=VALUES(absence_deductions),
          advance_deductions=VALUES(advance_deductions), other_deductions=VALUES(other_deductions),
          net_salary=VALUES(net_salary), attendance_days=VALUES(attendance_days),
          absent_days=VALUES(absent_days), late_minutes=VALUES(late_minutes),
          commission_count=VALUES(commission_count), calculation_details=VALUES(calculation_details)
      `, [runId, emp.staff_id, paidBase, allowancesJson, totalAllowances,
          earned.amount, bonusTotal, lateDeduction, absenceDeduction, advanceApplied,
          dedSocial + dedTax + deductionTotal, netSalary, presentDays, absentDays, lateMins,
          earned.count, calcDetails, tenantId, branchId]);
      await writeCarry(conn, { tenantId, runId, month: m, year: y, staffId: emp.staff_id, amount: deductionCarried, actorId });
    }

    // Link what this run pays so it can't be counted again next month: the commission rows of the employees paid by them (settled → PAID with the run),
    // and the teaching fees.
    if (paidByRules.length) {
      await conn.query(
        `UPDATE crm_commissions SET status='INCLUDED_IN_PAYROLL', payroll_run_id=?
         WHERE staff_id IN (?) AND ${commissionMonths} AND tenant_id=? AND status='PENDING'`,
        [runId, paidByRules, m, y, monthIndex, tenantId]
      );
    }
    if (empIds.length) {
      await conn.query(
        `UPDATE instructor_fees SET status='included_in_payroll',payroll_run_id=?
          WHERE tenant_id=? AND staff_id IN (?) AND ${feeMonths} AND status='approved'`,
        [runId, tenantId, empIds, m, y, monthIndex]
      );
    }

    // The run's total is the sum of the payslips as stored (each net is kept to the piaster): summing the unrounded figures here made the total differ from its own lines.
    await conn.query(`
      UPDATE payroll_runs SET total_amount=(SELECT COALESCE(SUM(net_salary),0) FROM payroll_items WHERE payroll_run_id=? AND tenant_id=?), employee_count=? WHERE id=? AND tenant_id=?
    `, [runId, tenantId, employees.length, runId, tenantId]);

    // Return run with items
    const [[updatedRun]] = await conn.query(
      `SELECT id, month, year, status, total_amount, employee_count, currency, notes,
              calculated_by, approved_by, paid_by, calculated_at, approved_at, paid_at, created_at
       FROM payroll_runs WHERE id=? AND tenant_id=?`, [runId, tenantId]
    );
    const [items] = await conn.query(`
      SELECT pi.*, s.name AS staff_name, s.name, s.role, s.image,
             pi.total_allowances AS allowances_total,
             pi.late_deductions AS late_deduction,
             pi.absence_deductions AS absence_deduction,
             pi.advance_deductions AS advance_deduction,
             pi.other_deductions AS other_deduction,
             pi.bonus AS bonus_amount,
             COALESCE(JSON_UNQUOTE(JSON_EXTRACT(pi.calculation_details, '$.instructorEarnings')), 0) AS instructor_earnings
      FROM payroll_items pi JOIN staff s ON s.id=pi.staff_id AND s.tenant_id=pi.tenant_id
      WHERE pi.payroll_run_id=? AND pi.tenant_id=?
      ORDER BY s.name
    `, [runId, tenantId]);

    // Inactive with no leaving date is outside the run (it takes the active and those who left during the month), yet he may have worked days in it: named here, so HR sets his
    // leaving date (or reactivates him) and calculates again instead of his month's pay silently never appearing.
    const [inactiveRows] = await conn.query(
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
      [monthStart, nextMonthStart, tenantId, branchId, branchId, LECTURER_ROLES, nextMonthStart, monthStart, nextMonthStart, m, y, m, y]);
    const inactiveWithActivity = inactiveRows.map(row => ({ staffId: row.staff_id, name: row.name, days: Number(row.days) || 0 }));

    await conn.commit();
    transactionStarted = false;
    res.json({
      run: toNumbers(updatedRun, PAYROLL_RUN_MONEY),
      items: items.map(item => toNumbers(item, PAYROLL_ITEM_MONEY)),
      // Employees with days in a closed month that nobody marked present, absent or
      // on leave. Review them before approving: none of those days was deducted.
      attendanceWarnings,
      skippedNoSalary,
      // Inactive, no leaving date, but with attendance or an approved bonus or fee in the month: not in this run. Set his leaving date (or reactivate him) and calculate again.
      inactiveWithActivity,
      // Paid the full month because the file has no hire date: HR fills it in and calculates again if he did not work all of it.
      noHireDate,
      // Already in another run of this month (moved between branches): paid there, not in this one.
      inAnotherRun,
    });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    if (e.code === 'PAYROLL_CARRY_USED') return res.status(409).json({ error: e.message, code: e.code });
    logger.error('[hr/payroll]', e.message); hrError(res, e);
  } finally { conn.release(); }
});

// GET /api/admin/hr/payroll/:runId — get payroll run with items
router.get('/api/admin/hr/payroll/:runId', requireAuth, requireAdminOrStaff, requirePermission('view_salaries'), async (req, res) => {
  try {
    const { runId } = req.params;
    const [[run]] = await pool.query(
      `SELECT id, month, year, status, total_amount, employee_count, currency, notes,
              calculated_by, approved_by, paid_by, calculated_at, approved_at, paid_at, created_at
       FROM payroll_runs WHERE id=? AND tenant_id=?`, [runId, req.tenantId]
    );
    if (!run) return res.status(404).json({ error: 'Not found' });
    const [items] = await pool.query(`
      SELECT pi.*, s.name AS staff_name, s.name, s.role, s.image, d.name AS department_name,
             pi.total_allowances AS allowances_total,
             pi.late_deductions AS late_deduction,
             pi.absence_deductions AS absence_deduction,
             pi.advance_deductions AS advance_deduction,
             pi.other_deductions AS other_deduction,
             pi.bonus AS bonus_amount,
             COALESCE(JSON_UNQUOTE(JSON_EXTRACT(pi.calculation_details, '$.instructorEarnings')),0) AS instructor_earnings
      FROM payroll_items pi
      JOIN staff s ON s.id=pi.staff_id AND s.tenant_id=pi.tenant_id
      LEFT JOIN hr_departments d ON d.id=s.department_id AND d.tenant_id=pi.tenant_id
       WHERE pi.payroll_run_id=? AND pi.tenant_id=?
      ORDER BY s.name
    `, [runId, req.tenantId]);
    // A run is a snapshot: an attendance day edited, or a bonus approved, after it was calculated is not in it. Said here so the screen can tell HR to recalculate
    // (a calculated run) or that the figures moved on after approval (an approved or paid one), instead of the sheet and the payslip silently disagreeing.
    const periodStart = `${run.year}-${String(run.month).padStart(2, '0')}-01`;
    const [[changed]] = await pool.query(
      `SELECT
         (SELECT COUNT(DISTINCT a.staff_id) FROM attendance_logs a
            JOIN payroll_items pi ON pi.staff_id=a.staff_id AND pi.tenant_id=a.tenant_id AND pi.payroll_run_id=?
            JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
           WHERE a.tenant_id=? AND a.date >= ? AND a.date < ? + INTERVAL 1 MONTH AND a.updated_at > pr.calculated_at) AS attendance_staff,
         (SELECT COUNT(DISTINCT b.staff_id) FROM employee_bonuses b
            JOIN payroll_items pi ON pi.staff_id=b.staff_id AND pi.tenant_id=b.tenant_id AND pi.payroll_run_id=?
            JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
           WHERE b.tenant_id=? AND b.for_month=? AND b.for_year=? AND b.status='APPROVED' AND COALESCE(b.approved_at, b.created_at) > pr.calculated_at) AS bonus_staff`,
      [runId, req.tenantId, periodStart, periodStart, runId, req.tenantId, run.month, run.year]);
    // 3 Dec 2026, the owner: «عدلت مرتب الموظفين ولكن التعديل ظاهر في شهر ديسمبر» — November had been calculated on 30 Nov and the salaries were typed after.
    // The basic salary the month would take now (its approved structure, else the file's, as the calculation reads it) against the one in the run.
    const [salaryChanged] = await pool.query(
      `SELECT s.id, s.name, pi.base_salary AS in_run, COALESCE(ss.base_salary, NULLIF(s.base_salary, 0)) AS now_salary
         FROM payroll_items pi
         JOIN staff s ON s.id=pi.staff_id AND s.tenant_id=pi.tenant_id
         LEFT JOIN salary_structures ss ON ${STRUCTURE_FOR_MONTH_ON}
        WHERE pi.payroll_run_id=? AND pi.tenant_id=? AND COALESCE(ss.currency, 'EGP')='EGP'
          AND ROUND(COALESCE(ss.base_salary, NULLIF(s.base_salary, 0), 0), 2) <> ROUND(pi.base_salary, 2)`,
      [...structureParams(run.year, run.month), runId, req.tenantId]);
    res.json({
      run: toNumbers(run, PAYROLL_RUN_MONEY), items: items.map(item => toNumbers(item, PAYROLL_ITEM_MONEY)),
      changedSinceCalculation: {
        attendanceStaff: Number(changed?.attendance_staff) || 0, bonusStaff: Number(changed?.bonus_staff) || 0,
        salaryStaff: salaryChanged.map(row => ({ id: row.id, name: row.name, inRun: Number(row.in_run) || 0, now: Number(row.now_salary) || 0 })),
      },
    });
  } catch (e) { logger.error('[hr/payroll]', e.message); hrError(res, e); }
});

// PUT /api/admin/hr/payroll/:runId/status — approve/pay/cancel run
router.put('/api/admin/hr/payroll/:runId/status', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_payroll', 'pay_salaries'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  let boxLock = null;
  try {
    const { runId } = req.params;
    const { status } = req.body;
    const allowed = ['APPROVED','PAID','CANCELLED','CALCULATED'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const canManageHr = Boolean(req.isSuperAdmin || (req.staffRecord && hasPermission(req.staffRecord, 'manage_payroll')));
    const canManageFinance = Boolean(req.isSuperAdmin || (req.staffRecord && hasPermission(req.staffRecord, 'pay_salaries')));
    if (['APPROVED', 'PAID'].includes(status) && !canManageFinance) {
      return res.status(403).json({ error: 'اعتماد أو صرف الرواتب يتطلب صلاحية الإدارة المالية' });
    }
    if (['CANCELLED', 'CALCULATED'].includes(status) && !canManageHr && !canManageFinance) {
      return res.status(403).json({ error: 'غير مصرح بإدارة مسير الرواتب' });
    }
    const tenantId = req.tenantId || req.user?.tenant_id || 'tenant-default';
    // Paying the run takes the salaries out of a cash box: the same tenant-wide box lock as every box change, held until the run is committed.
    if (status === 'PAID') {
      boxLock = await acquireBoxLock(conn, tenantId);
      if (!boxLock) return res.status(409).json(BOXES_BUSY);
    }
    await conn.beginTransaction();
    transactionStarted = true;
    const [[prevRun]] = await conn.query(
      `SELECT id,month,year,status,total_amount,currency,calculated_by,approved_by,branch_id
         FROM payroll_runs WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [runId, tenantId]
    );
    if (!prevRun) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ error: 'Not found' }); }
    // A branch's accountant or manager moves the runs of their own branch only (15 Nov 2026); the whole-institute run is the main books'.
    const outOfBranch = payScopeRefusal(req, { staffBranchId: prevRun.branch_id });
    if (outOfBranch) { await conn.rollback(); transactionStarted = false; return res.status(outOfBranch.status).json(outOfBranch.body); }
    if (status === 'CANCELLED' && prevRun.status === 'APPROVED' && !canManageFinance) {
      await conn.rollback(); transactionStarted = false;
      return res.status(403).json({ error: 'إلغاء مسير معتمد يتطلب صلاحية الإدارة المالية' });
    }
    // Enforce the approval workflow: DRAFT/CALCULATED → APPROVED → PAID.
    // A run can never be paid without being approved first (Top20 #15).
    const transitions = {
      APPROVED:  ['DRAFT', 'CALCULATED'],
      PAID:      ['APPROVED'],
      CANCELLED: ['DRAFT', 'CALCULATED', 'APPROVED'],
      CALCULATED: [], // a cancelled month is calculated again (POST /calculate): its old payslips no longer match the fees and commissions handed back
    };
    if (!transitions[status].includes(prevRun.status)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: `انتقال غير مسموح: ${prevRun.status} → ${status}. لا يمكن صرف الرواتب قبل اعتمادها.` });
    }
    const actorId = req.staffRecord?.id || req.user?.uid || null;
    if (!actorId) {
      await conn.rollback(); transactionStarted = false;
      return res.status(403).json({ error: 'تعذر تحديد منفذ إجراء الرواتب' });
    }
    // 17 Dec 2026, the owner: «موضوع ان الادمن بيدخل حاجه وغيره لازم يقبلها دا سخيف افتح صلاحيات الادمن بالكامل»: the owner's powers calculate, approve and pay a run alone.
    const alone = holdsOwnerPowers(req);
    if (status === 'APPROVED' && !alone && String(prevRun.calculated_by || '') === String(actorId)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'فصل المهام يمنع نفس الشخص من احتساب واعتماد مسير الرواتب', code: 'PAYROLL_SOD' });
    }
    if (status === 'APPROVED') {
      // The lines changed by hand are shown to whoever approves, by name, figure and reason; and nobody approves a figure they typed themself (S7).
      const [overrides] = await conn.query(
        `SELECT pi.override_by, pi.bonus, pi.bonus_note, pi.other_deductions, pi.deductions_note, s.name
           FROM payroll_items pi LEFT JOIN staff s ON s.id = pi.staff_id AND s.tenant_id = pi.tenant_id
          WHERE pi.tenant_id=? AND pi.payroll_run_id=? AND pi.is_manual_override=1`, [tenantId, runId]);
      if (!alone && overrides.some(row => String(row.override_by || '') === String(actorId))) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({ error: 'فصل المهام: انت عدّلت بند في المسير ده بإيدك، فاعتماده لحد تاني.', code: 'PAYROLL_SOD' });
      }
      if (overrides.length && req.body?.overridesSeen !== true) {
        await conn.rollback(); transactionStarted = false;
        const lines = overrides.map(row => `• ${row.name || '—'}: مكافأة ${Number(row.bonus) || 0}${row.bonus_note ? ` (${row.bonus_note})` : ''}، خصم ${Number(row.other_deductions) || 0}${row.deductions_note ? ` (${row.deductions_note})` : ''}`);
        return res.status(409).json({ error: `في ${overrides.length} بند اتعدّل بإيده في المسير ده — راجعهم قبل الاعتماد:\n${lines.join('\n')}`, code: 'PAYROLL_MANUAL_OVERRIDES' });
      }
    }
    if (status === 'PAID' && !alone && String(prevRun.approved_by || '') === String(actorId)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'فصل المهام يمنع نفس الشخص من اعتماد وصرف مسير الرواتب', code: 'PAYROLL_SOD' });
    }
    const colMap = { APPROVED: 'approved_by', PAID: 'paid_by', CANCELLED: null, CALCULATED: 'calculated_by' };
    const timeMap = { APPROVED: 'approved_at', PAID: 'paid_at', CANCELLED: null, CALCULATED: 'calculated_at' };
    let sql = `UPDATE payroll_runs SET status=?`;
    const params = [status];
    if (colMap[status]) { sql += `, ${colMap[status]}=?, ${timeMap[status]}=NOW()`; params.push(actorId); }
    if (status === 'CALCULATED') sql += ', approved_by=NULL, approved_at=NULL';
    sql += ` WHERE id=? AND tenant_id=?`; params.push(runId, tenantId);
    await conn.query(sql, params);

    // First transition to PAID: recognize earned payroll expense, cash settlement,
    // statutory withholdings and recovery of already-disbursed employee advances.
    if (status === 'PAID' && prevRun.status !== 'PAID') {
      const [[payrollTotals]] = await conn.query(
        `SELECT COALESCE(SUM(net_salary),0) net_total,
                COALESCE(SUM(advance_deductions),0) advance_total,
                COALESCE(SUM(
                  CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(calculation_details,'$.dedSocial')),'0') AS DECIMAL(14,2))
                  + CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(calculation_details,'$.dedTax')),'0') AS DECIMAL(14,2))
                ),0) statutory_total
           FROM payroll_items WHERE tenant_id=? AND payroll_run_id=?`,
        [tenantId, runId]
      );
      // What was already paid out of a box to these slips (routes/hr/payouts.js) booked its own entry (cost against cash); this entry books the rest.
      const [[paidOut]] = await conn.query(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM salary_payouts WHERE tenant_id=? AND payroll_run_id=? AND payee_type='employee' AND voided_at IS NULL", [tenantId, runId]);
      const paidOutTotal = Number(paidOut?.total || 0);
      const netTotal = Math.max(0, Number((Number(payrollTotals?.net_total || 0) - paidOutTotal).toFixed(2)));
      const advanceTotal = Number(payrollTotals?.advance_total || 0);
      const statutoryTotal = Number(payrollTotals?.statutory_total || 0);
      // The net still owed leaves a cash box (15 Nov 2026): a run marked paid used to credit «cash» in the books and leave every box as it was. The withdrawal books that
      // cash movement itself (cost 5100 against cash 1100), so the run's own entry below carries only the advances and the statutory withholdings.
      if (netTotal > 0) {
        const boxName = String(req.body?.box || req.body?.method || '').trim();
        const wrongBox = payScopeRefusal(req, { staffBranchId: prevRun.branch_id, box: boxName });
        if (wrongBox) {
          await conn.rollback(); transactionStarted = false;
          return res.status(wrongBox.status).json(wrongBox.body);
        }
        if (!boxName) {
          await conn.rollback(); transactionStarted = false;
          return res.status(409).json({ error: 'اختار الخزنة اللي المرتبات هتتصرف منها', code: 'PAYROLL_BOX_REQUIRED', remaining: netTotal });
        }
        // The slips are in the run's currency: the same figure out of a riyal box would take that many riyals.
        const boxCurrency = String(req.body?.currency || prevRun.currency || 'EGP').toUpperCase();
        if (boxCurrency !== String(prevRun.currency || 'EGP').toUpperCase()) {
          await conn.rollback(); transactionStarted = false;
          return res.status(409).json({ error: 'المرتبات بالجنيه — اختار خزنة بالجنيه', code: 'PAYROLL_BOX_CURRENCY' });
        }
        await conn.query(
          "INSERT IGNORE INTO tenant_chart_of_accounts (tenant_id, code, name, type) VALUES (?, ?, ?, 'expense')", [tenantId, SALARY_ACCOUNT.code, SALARY_ACCOUNT.name]);
        await withdraw(conn, {
          tenantId, actor: req.staffRecord?.name || req.user?.email || 'system', today: dateOnlyInTimeZone(),
          input: {
            kind: 'expense', accountCode: SALARY_ACCOUNT.code, method: boxName, currency: boxCurrency, amount: netTotal,
            note: `مرتبات شهر ${prevRun.month}/${prevRun.year}`, force: req.body?.force === true, forceReason: req.body?.forceReason, idempotencyKey: `payroll-paid-${runId}`,
          },
        });
      }
      const earnedExpense = Number((advanceTotal + statutoryTotal).toFixed(2));
      if (earnedExpense > 0) {
        const journalLines = [{ account_code: '5100', account_name: 'تكلفة رواتب الموظفين', debit: earnedExpense, credit: 0 }];
        if (advanceTotal > 0) {
          journalLines.push({ account_code: '1300', account_name: 'سلف موظفين مدينة', debit: 0, credit: advanceTotal });
        }
        if (statutoryTotal > 0) {
          journalLines.push({ account_code: '2200', account_name: 'استقطاعات رواتب مستحقة', debit: 0, credit: statutoryTotal });
        }
        // Cairo, for the reason lib/finance.js records against 179 entries
        // already filed a day early: the server runs in UTC, so a payroll run
        // approved late at night landed in the previous day — and at a month
        // boundary, in the previous month.
        const journalId = await postJournalEntry('payroll', runId, dateOnlyInTimeZone(),
          `رواتب شهر ${prevRun.month}/${prevRun.year} (= ${earnedExpense} EGP تكلفة)`,
          journalLines,
          req.user?.email || 'system', conn, tenantId
        );
        if (!journalId) throw new Error('Payroll journal posting failed');
      }
      await conn.query(
        "UPDATE crm_commissions SET status='PAID' WHERE payroll_run_id=? AND tenant_id=? AND status='INCLUDED_IN_PAYROLL'",
        [runId, tenantId]
      );
      await conn.query(
        "UPDATE instructor_fees SET status='paid',paid_by=?,paid_at=NOW() WHERE payroll_run_id=? AND tenant_id=? AND status='included_in_payroll'",
        [actorId, runId, tenantId]
      );
      // Take back from each advance what its payslip took (recovered_amount), and close the ones now fully recovered. What the salary could not carry stays DISBURSED
      // and comes round in the next run. A payslip that took from an advance another paid run has already recovered cannot be paid as it is.
      const recovery = await recoverAdvancesOfPaidRun(conn, tenantId, runId);
      if (recovery.recovered > recovery.settled) logger.warn(`[payroll] ${recovery.recovered - recovery.settled} سلفة اتسدد جزء منها بس — الباقي هيتخصم من المرتبات الجاية`);
    }
    if (status === 'CANCELLED') {
      const [[payouts]] = await conn.query("SELECT COUNT(*) AS n FROM salary_payouts WHERE tenant_id=? AND payroll_run_id=? AND voided_at IS NULL", [tenantId, runId]);
      if (Number(payouts?.n) > 0) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({ error: 'في مرتبات اتصرفت من المسير ده من الخزن — الغي الصرف الأول', code: 'PAYROLL_HAS_PAYOUTS' });
      }
      await conn.query(
        "UPDATE crm_commissions SET status='PENDING',payroll_run_id=NULL WHERE payroll_run_id=? AND tenant_id=? AND status='INCLUDED_IN_PAYROLL'",
        [runId, tenantId]
      );
      await conn.query(
        "UPDATE instructor_fees SET status='approved',payroll_run_id=NULL WHERE payroll_run_id=? AND tenant_id=? AND status='included_in_payroll'",
        [runId, tenantId]
      );
      // A cancelled run carries nothing to next month (lib/payrollCarry.js).
      await clearCarry(conn, { tenantId, runId });
    }
    await logFinancialAudit({
      entityType: 'payroll', entityId: runId, action: status.toLowerCase(),
      oldData: { status: prevRun.status }, newData: { status },
      amount: Number(prevRun.total_amount) || null,
      actor: req.user?.email || req.user?.name || 'admin', tenantId, db: conn, strict: true,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    if (e.code === 'PAYROLL_ADVANCES_CHANGED') {
      return res.status(409).json({ error: 'سلفة في المسير ده اتسددت في مسير تاني بعد ما المسير اتحسب — إلغي المسير واحسبه من جديد', code: e.code, advance_id: e.advanceId });
    }
    // A refusal of the box (an empty box, a period closed) is the box's own answer, not a crash.
    if (e.statusCode && e.statusCode < 500 && e.code) return res.status(e.statusCode).json({ error: e.message, code: e.code });
    logger.error('[hr/payroll]', e.message); hrError(res, e);
  } finally { await releaseBoxLock(conn, boxLock); conn.release(); }
});

// PUT /api/admin/hr/payroll/items/:itemId — override payroll item
router.put('/api/admin/hr/payroll/items/:itemId', requireAuth, requireAdminOrStaff, requirePermission('manage_payroll'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { itemId } = req.params;
    const { bonus, bonus_note, other_deductions, deductions_note } = req.body;
    // Recalculate net from stored values
    await conn.beginTransaction();
    transactionStarted = true;
    const [[item]] = await conn.query(
      `SELECT id, payroll_run_id, staff_id, base_salary, allowances_json, total_allowances,
              commission, bonus, bonus_note, late_deductions, absence_deductions, advance_deductions,
              other_deductions, deductions_note, net_salary, attendance_days, absent_days,
               late_minutes, commission_count, calculation_details, is_manual_override, override_by, created_at,
               tenant_id
       FROM payroll_items WHERE id=? AND tenant_id=? FOR UPDATE`, [itemId, req.tenantId]
    );
    if (!item) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Not found' });
    }
    if (isSelfMutation(req, item.staff_id)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يجوز تعديل بند راتبك بنفسك', code: 'HR_SELF_MUTATION' });
    }
    const [[run]] = await conn.query(
      'SELECT status FROM payroll_runs WHERE id=? AND tenant_id=? FOR UPDATE',
      [item.payroll_run_id, req.tenantId]
    );
    if (!run) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Payroll run not found' });
    }
    if (!['DRAFT', 'CALCULATED'].includes(run.status)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Approved or paid payroll cannot be edited' });
    }
    const parsedBonus = Number(bonus);
    const parsedDeductions = Number(other_deductions);
    const b = bonus != null && bonus !== '' && Number.isFinite(parsedBonus) ? Math.max(0, parsedBonus) : Number(item.bonus) || 0;
    const od = other_deductions != null && other_deductions !== '' && Number.isFinite(parsedDeductions) ? Math.max(0, parsedDeductions) : Number(item.other_deductions) || 0;
    // A figure typed onto a colleague's line needs its reason, like a bonus or a deduction made in «اعتمادات المرتبات»; and whoever typed it cannot be
    // the one who approves the run (7 Dec 2026 review, S7: HR added 5,000 to a colleague's line and the accountant approved the run on its total).
    const bonusChanged = Math.abs(b - (Number(item.bonus) || 0)) >= 0.01;
    const deductionChanged = Math.abs(od - (Number(item.other_deductions) || 0)) >= 0.01;
    if ((bonusChanged && !String(bonus_note || '').trim()) || (deductionChanged && !String(deductions_note || '').trim())) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'اكتب سبب المكافأة أو الخصم اللي اتغيّر — التعديل اليدوي على بند المسير لازم يبقى بسبب.', code: 'PAYROLL_OVERRIDE_REASON' });
    }
    // Include instructor earnings stored at calculation time — otherwise a manual
    // override silently drops them from the net.
    const calcDet = (() => { try { return typeof item.calculation_details === 'string' ? JSON.parse(item.calculation_details) : (item.calculation_details || {}); } catch { return {}; } })();
    const instrEarn = parseFloat(calcDet.instructorEarnings) || 0;
    // The worked weekly day off is part of the run's gross as well (payrollCalc's overtimePay).
    const overtimePay = parseFloat(calcDet.overtimePay) || 0;
    const gross = parseFloat(item.base_salary) + parseFloat(item.total_allowances) + parseFloat(item.commission) + instrEarn + overtimePay + b;
    const deductionsBeforeAdvance = parseFloat(item.late_deductions) + parseFloat(item.absence_deductions) + od;
    // What the edited deductions take beyond the pay moves to next month, as the run does (lib/payrollCarry.js).
    const deductionCarried = Math.round(Math.max(0, deductionsBeforeAdvance - gross) * 100) / 100;
    // QA 45: the advances this line takes are only what the pay left after the edited deductions can carry, oldest first, as the run allocates them. The
    // line kept the advance it had while the net was cut to zero, and paying the run marked as repaid money the salary never held back. What does not fit
    // stays owed and comes round next month.
    const advanceRoom = Math.max(0, gross - deductionsBeforeAdvance);
    const advanceLines = Array.isArray(calcDet.advances) ? calcDet.advances : [];
    let roomCents = Math.round(advanceRoom * 100);
    const fittedAdvances = advanceLines.map(line => {
      // In EGP for the room (lib/salaryAdvances.js allocateAdvances keeps both); applied stays in the advance's own currency for its recovery.
      const own = parseFloat(line.applied) || 0;
      const wantedEgp = Math.round((line.appliedEgp != null ? parseFloat(line.appliedEgp) : own) * 100);
      const takenEgp = Math.max(0, Math.min(wantedEgp, roomCents));
      roomCents -= takenEgp;
      if (takenEgp >= wantedEgp) return line;
      const applied = wantedEgp > 0 ? Math.round(own * (takenEgp / wantedEgp) * 100) / 100 : 0;
      return { ...line, applied, appliedEgp: takenEgp / 100, owedAfter: Math.max(0, Math.round(((parseFloat(line.owedBefore) || 0) - applied) * 100) / 100) };
    });
    const advanceTaken = advanceLines.length
      ? fittedAdvances.reduce((sum, line) => sum + Math.round((line.appliedEgp != null ? parseFloat(line.appliedEgp) : parseFloat(line.applied) || 0) * 100), 0) / 100
      : Math.min(parseFloat(item.advance_deductions) || 0, advanceRoom);
    const net = Math.max(0, gross - deductionsBeforeAdvance - advanceTaken);
    // Bring the statutory breakdown in line with the deduction just set.
    //
    // The PAID journal takes net_salary from the row but dedSocial and dedTax
    // out of calculation_details, and this route rewrote the first and left the
    // second. Overriding other_deductions from 1,500 to 0 produced: cash paid
    // 10,000, statutory withheld 1,500, salary expense 11,500 — the company
    // handed over the whole salary while the ledger recorded a payable to the
    // tax authority that will never be settled. The entry balances, so the
    // unbalanced-journal check cannot see it.
    //
    // The statutory part cannot exceed the deduction actually taken, so it is
    // capped at `od`, keeping the original split between the two when it fits.
    const originalSocial = parseFloat(calcDet.dedSocial) || 0;
    const originalTax = parseFloat(calcDet.dedTax) || 0;
    const originalStatutory = originalSocial + originalTax;
    const nextDetails = { ...calcDet, deductionCarried, ...(advanceLines.length ? { advances: fittedAdvances } : {}) };
    if (originalStatutory > od) {
      const share = originalStatutory > 0 ? od / originalStatutory : 0;
      nextDetails.dedSocial = Number((originalSocial * share).toFixed(2));
      nextDetails.dedTax = Number((originalTax * share).toFixed(2));
      nextDetails.statutoryCappedByOverride = true;
    }
    await conn.query(`
      UPDATE payroll_items SET bonus=?, bonus_note=?, other_deductions=?, deductions_note=?, advance_deductions=?,
        net_salary=?, calculation_details=?, is_manual_override=1, override_by=? WHERE id=? AND tenant_id=?
    `, [b, bonus_note || null, od, deductions_note || null, advanceTaken, net, JSON.stringify(nextDetails),
      req.staffRecord?.id || req.user?.uid || null, itemId, req.tenantId]);
    // Recalculate run total
    const [[{ total }]] = await conn.query(
      'SELECT SUM(net_salary) AS total FROM payroll_items WHERE payroll_run_id=? AND tenant_id=?',
      [item.payroll_run_id, req.tenantId]
    );
    await conn.query('UPDATE payroll_runs SET total_amount=? WHERE id=? AND tenant_id=?', [total, item.payroll_run_id, req.tenantId]);
    const [[runPeriod]] = await conn.query('SELECT month, year FROM payroll_runs WHERE id=? AND tenant_id=?', [item.payroll_run_id, req.tenantId]);
    await clearCarry(conn, { tenantId: req.tenantId, runId: item.payroll_run_id, staffId: item.staff_id });
    await writeCarry(conn, { tenantId: req.tenantId, runId: item.payroll_run_id, month: runPeriod.month, year: runPeriod.year, staffId: item.staff_id, amount: deductionCarried,
      actorId: req.staffRecord?.id || req.user?.uid || null });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, net_salary: net });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    if (e.code === 'PAYROLL_CARRY_USED') return res.status(409).json({ error: e.message, code: e.code });
    logger.error('[hr/payroll]', e.message); hrError(res, e);
  } finally { conn.release(); }
});

// ══════════════════════════════════════════════════════════════════════════════
// HR — ATTENDANCE IMPORT (CSV/text)
// ══════════════════════════════════════════════════════════════════════════════

// POST /api/admin/hr/attendance/import-sheet — the fingerprint device's export
// for a whole month (.xlsx, .csv or the device's attlog), judged under the
// company policy (lib/attendanceSheet.js → lib/attendanceImport.js →
// lib/attendancePolicy.js). Body: { fileBase64, filename, month: 'YYYY-MM',
// dryRun }. dryRun returns the report and every judged day without writing.
router.post('/api/admin/hr/attendance/import-sheet', requireAuth, requireAdminOrStaff, requirePermission('manage_attendance'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { fileBase64, filename, month, dryRun } = req.body || {};
    if (typeof fileBase64 !== 'string' || !fileBase64) return res.status(400).json({ error: 'ارفع شيت البصمة' });
    const buffer = Buffer.from(fileBase64.replace(/^data:[^,]*,/, ''), 'base64');
    if (!buffer.length || buffer.length > 8 * 1024 * 1024) return res.status(413).json({ error: 'الملف لازم يكون أقل من 8 ميجا' });
    const sheet = readDeviceSheet(buffer, { filename: String(filename || ''), month: String(month || '') });
    if (!sheet.punches.length) {
      return res.status(400).json({
        error: `مفيش بصمات في الشيت لشهر ${month}`, code: 'NO_PUNCHES',
        skipped: sheet.skipped, rowsRead: sheet.rowsRead,
      });
    }
    if (!dryRun) { await conn.beginTransaction(); transactionStarted = true; }
    const report = await importAttendanceMonth(dryRun ? pool : conn, {
      tenantId: req.tenantId, month: String(month || ''), punches: sheet.punches,
      actorId: req.staffRecord?.id || req.user?.uid || null, filename: String(filename || '').slice(0, 255), dryRun: Boolean(dryRun),
    });
    if (transactionStarted) {
      await conn.commit(); transactionStarted = false;
      await writeAuditEvent({
        action: 'hr.attendance.sheet_imported', entityType: 'attendance_import_batch', entityId: report.batchId,
        severity: 'info', metadata: { month, employees: report.employees.length, days: report.daysWritten }, req,
      }).catch(() => {});
    }
    res.json({ ok: true, ...report, rowsRead: sheet.rowsRead, skipped: sheet.skipped });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
    logger.error('[hr/attendance/import-sheet]', error.message);
    hrError(res, error);
  } finally {
    conn.release();
  }
});

// POST /api/admin/hr/attendance/import — import attendance from CSV text
// Expects body: { csv: "...", month, year, filename }
// CSV format: employee_id OR name, date, check_in, check_out
router.post('/api/admin/hr/attendance/import', requireAuth, requireAdminOrStaff, requirePermission('manage_attendance'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { month, year, filename } = req.body;
    const csvText = req.body.csv ?? req.body.csvText;
    if (!csvText) return res.status(400).json({ error: 'No CSV data' });
    if (typeof csvText !== 'string' || csvText.length > 2_000_000) {
      return res.status(413).json({ error: 'CSV must be text and no larger than 2 MB' });
    }

    const m = parseInt(month) || cairoYearMonth().month;
    const y = parseInt(year)  || cairoYearMonth().year;
    if (m < 1 || m > 12 || y < 2000 || y > 2100) {
      return res.status(400).json({ error: 'Invalid attendance month or year' });
    }
    // A month whose payroll is approved or paid is closed (lib/payrollMonthLock.js).
    const monthClosed = await closedMonthRefusal(pool, req.tenantId, `${y}-${String(m).padStart(2, '0')}-01`);
    if (monthClosed) return res.status(409).json(monthClosed);

    // Create import batch
    const batchId = require('crypto').randomUUID();
    await conn.beginTransaction();
    transactionStarted = true;
    await conn.query(`
      INSERT INTO attendance_import_batches (id, tenant_id, filename, month, year, imported_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [batchId, req.tenantId, filename || 'import.csv', m, y, req.user?.uid || null]);

    // Parse CSV
    const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2 || lines.length > 20_001) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: 'CSV must contain a header and at most 20,000 data rows' });
    }
    let headers;
    try {
      headers = parseCsvRow(lines[0]).map(h => h.toLowerCase());
    } catch (error) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: error.message });
    }

    const idxStaff    = headers.findIndex(h => h.includes('id') || h.includes('name') || h.includes('موظف') || h.includes('employee'));
    const idxDate     = headers.findIndex(h => h.includes('date') || h.includes('تاريخ'));
    const idxCheckIn  = headers.findIndex(h => h.includes('in') || h.includes('دخول') || h.includes('check_in'));
    const idxCheckOut = headers.findIndex(h => h.includes('out') || h.includes('خروج') || h.includes('check_out'));

    if (idxStaff < 0 || idxDate < 0) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: 'CSV must have employee and date columns', headers });
    }

    // Get all staff for name matching
    const [allStaff] = await conn.query(
      'SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL',
      [req.tenantId]
    );
    const staffByName = new Map();
    const staffById   = {};
    allStaff.forEach(s => {
      const normalized = s.name.toLowerCase().trim();
      const matches = staffByName.get(normalized) || [];
      matches.push(s.id);
      staffByName.set(normalized, matches);
      staffById[s.id] = s.id;
    });
    const [scheduleRows] = await conn.query(
      `SELECT staff_id,day_of_week,start_time,grace_minutes,is_off_day
         FROM work_schedules WHERE tenant_id=?`,
      [req.tenantId]
    );
    const schedules = new Map(scheduleRows.map(row => [`${row.staff_id}:${row.day_of_week}`, row]));
    const policy = await getEffectiveHrPolicy(conn, req.tenantId, `${y}-${String(m).padStart(2, '0')}-01`);
    const monthPrefix = `${y}-${String(m).padStart(2, '0')}`;
    const monthStart = `${monthPrefix}-01`;
    const monthEnd = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    const [lockedRows] = await conn.query(
      `SELECT staff_id,DATE_FORMAT(date,'%Y-%m-%d') date,leave_id
         FROM attendance_logs
        WHERE tenant_id=? AND date>=? AND date<? FOR UPDATE`,
      [req.tenantId, monthStart, monthEnd]
    );
    const lockedAttendance = new Map(lockedRows.map(row => [`${row.staff_id}:${row.date}`, row]));

    let imported = 0, skipped = 0;
    const errors = [];
    const addError = message => { if (errors.length < 200) errors.push(message); };
    for (let i = 1; i < lines.length; i++) {
      let cols;
      try {
        cols = parseCsvRow(lines[i]);
      } catch (error) {
        skipped++; addError(`Row ${i + 1}: ${error.message}`); continue;
      }
      if (cols.length < 2) continue;

      const staffRaw = cols[idxStaff] || '';
      const dateRaw  = cols[idxDate]  || '';

      // Resolve staff id
      const normalizedName = staffRaw.toLowerCase().trim();
      const exactMatches = staffByName.get(normalizedName) || [];
      let staffId = staffById[staffRaw] || (exactMatches.length === 1 ? exactMatches[0] : null);
      if (!staffId) {
        const partialMatches = [...staffByName.entries()]
          .filter(([name]) => name.includes(normalizedName) || normalizedName.includes(name))
          .flatMap(([, ids]) => ids);
        if (partialMatches.length === 1) staffId = partialMatches[0];
      }
      if (!staffId) { skipped++; addError(`Row ${i + 1}: staff "${staffRaw}" not found or ambiguous`); continue; }

      // Parse date — try DD/MM/YYYY, YYYY-MM-DD, MM/DD/YYYY
      let dateObj;
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) {
        dateObj = new Date(`${dateRaw}T12:00:00Z`);
      } else if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dateRaw)) {
        const [d, mon, yr] = dateRaw.split('/');
        dateObj = new Date(`${yr}-${String(mon).padStart(2,'0')}-${String(d).padStart(2,'0')}T12:00:00Z`);
      } else { skipped++; addError(`Row ${i + 1}: invalid date "${dateRaw}"`); continue; }

      if (!dateObj || Number.isNaN(dateObj.getTime())) {
        skipped++; addError(`Row ${i + 1}: invalid date "${dateRaw}"`); continue;
      }
      const dateStr = dateObj.toISOString().split('T')[0];
      const checkIn  = idxCheckIn  >= 0 ? (cols[idxCheckIn]  || null) : null;
      const checkOut = idxCheckOut >= 0 ? (cols[idxCheckOut] || null) : null;
      if (!dateStr.startsWith(monthPrefix)) {
        skipped++; addError(`Row ${i + 1}: date must be inside ${monthPrefix}`); continue;
      }
      if (dateStr > cairoToday()) {
        skipped++; addError(`Row ${i + 1}: ${dateStr} لسه ماجاش`); continue;
      }
      if (!validClockTime(checkIn) || !validClockTime(checkOut)) {
        skipped++; addError(`Row ${i + 1}: time must use HH:mm`); continue;
      }
      if (lockedAttendance.get(`${staffId}:${dateStr}`)?.leave_id) {
        skipped++; addError(`Row ${i + 1}: approved leave attendance is locked`); continue;
      }

      // Calculate late_minutes and total_hours
      let lateMins = 0, totalHours = null;
      if (checkIn) {
        const day = dateObj.getUTCDay();
        const schedule = schedules.get(`${staffId}:${day}`);
        if (schedule?.is_off_day) {
          skipped++; addError(`Row ${i + 1}: scheduled off-day`); continue;
        }
        const expectedStart = schedule
          ? clockMinutes(schedule.start_time) + Number(schedule.grace_minutes || 0)
          // The company's working day (lib/attendancePolicy.js), as the sheet import and a manual entry judge it — not 9:00 (19 Dec 2026).
          : normalizePolicy(policy).start;
        const actualStart = clockMinutes(checkIn);
        if (actualStart > expectedStart) lateMins = actualStart - expectedStart;
      }
      if (checkIn && checkOut) {
        const durationMinutes = clockMinutes(checkOut) - clockMinutes(checkIn);
        if (durationMinutes < 0) {
          skipped++; addError(`Row ${i + 1}: check_out precedes check_in`); continue;
        }
        totalHours = Math.round((durationMinutes / 60) * 100) / 100;
      }

      const status = !checkIn ? 'ABSENT' : lateMins > 0 ? 'LATE' : 'PRESENT';

      await conn.query(`
        INSERT INTO attendance_logs
          (tenant_id, staff_id, date, check_in, check_out, total_hours, late_minutes, status, source, import_batch_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'FINGERPRINT_IMPORT', ?)
        ON DUPLICATE KEY UPDATE
          check_in=VALUES(check_in), check_out=VALUES(check_out),
          total_hours=VALUES(total_hours), late_minutes=VALUES(late_minutes),
          status=VALUES(status), import_batch_id=VALUES(import_batch_id), source=VALUES(source),
          deduction_days=NULL, permit_used=NULL, review_flag=NULL, overtime_days=NULL
      `, [req.tenantId, staffId, dateStr, checkIn || null, checkOut || null, totalHours, lateMins, status, batchId]);
      imported++;
    }

    await conn.query(`
      UPDATE attendance_import_batches SET rows_ok=?, rows_error=?
      WHERE tenant_id=? AND id=?
    `, [imported, skipped, req.tenantId, batchId]);

    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, imported, skipped, errors: errors.slice(0, 20) });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/payroll]', e.message);
    hrError(res, e);
  } finally { conn.release(); }
});

// GET /api/admin/hr/attendance/summary — monthly attendance summary for all staff
router.get('/api/admin/hr/attendance/summary', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireHr('view'), async (req, res) => {
  try {
    const { month, year } = req.query;
    const reach = staffReachSql(req.hrReach, 's');
    const m = parseInt(month) || cairoYearMonth().month;
    const y = parseInt(year)  || cairoYearMonth().year;
    const [rows] = await pool.query(`
      SELECT s.id, s.name, s.role, s.image, d.name AS department_name,
        COALESCE(SUM(${PRESENT_DAYS_SQL}),0) AS present_days,
        COUNT(CASE WHEN a.status='ABSENT' THEN 1 END) AS absent_days,
        COUNT(CASE WHEN a.status='ABSENT' AND a.permit_used='excused' THEN 1 END) AS excused_days,
        COUNT(CASE WHEN a.status='LATE' THEN 1 END) AS late_days,
        COALESCE(SUM(a.late_minutes),0) AS total_late_minutes,
        COUNT(CASE WHEN a.status='LEAVE' THEN 1 END) AS leave_days,
        COALESCE(SUM(a.early_leave_minutes),0) AS total_early_minutes,
        COALESCE(SUM(${LATE_DEDUCTION_DAYS_SQL}),0) AS deduction_days,
        COALESCE(SUM(${ABSENCE_CHARGED_DAYS_SQL}),0) AS absence_charged_days,
        COALESCE(SUM(a.overtime_days),0) AS overtime_days,
        COUNT(a.review_flag) AS flagged_days,
        COUNT(CASE WHEN a.permit_used='free_day' THEN 1 END) AS free_days_used,
        COUNT(CASE WHEN a.permit_used='leave_balance' THEN 1 END) AS balance_days_used,
        s.biometric_user_no, s.base_salary AS file_base_salary, MAX(ss.base_salary) AS structure_base_salary, s.free_days_per_month, s.bonus_scheme, COALESCE(s.hire_date, s.joined_at) AS hired,
        s.hire_date AS hire_date_raw, s.termination_date, s.is_active, s.attendance_exempt,
        COUNT(a.id) AS total_records
      FROM staff s
      LEFT JOIN hr_departments d ON d.id=s.department_id AND d.tenant_id=s.tenant_id
      LEFT JOIN salary_structures ss ON ${STRUCTURE_FOR_MONTH_ON}
      LEFT JOIN attendance_logs a ON a.staff_id=s.id AND a.tenant_id=s.tenant_id
        AND a.date >= ? AND a.date < ? + INTERVAL 1 MONTH
        -- Days outside his employment are not read (the payroll run reads the same days).
        AND (s.hire_date IS NULL OR a.date >= s.hire_date)
        AND (s.termination_date IS NULL OR (s.is_active=1 AND s.termination_date < ?) OR a.date <= s.termination_date)
        -- One who does not punch in (migration 484) shows no absence, as the run charges none.
        AND s.attendance_exempt=0
      WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (s.is_active=1 OR (s.termination_date >= ? AND s.termination_date < ? + INTERVAL 1 MONTH))${reach.sql}
      GROUP BY s.id ORDER BY s.name
    `, [...structureParams(y, m), `${y}-${String(m).padStart(2, '0')}-01`, `${y}-${String(m).padStart(2, '0')}-01`, `${y}-${String(m).padStart(2, '0')}-01`, req.tenantId,
      `${y}-${String(m).padStart(2, '0')}-01`, `${y}-${String(m).padStart(2, '0')}-01`, ...reach.params]);
    // The free days each employee has this month (the policy's once six months are worked, or the number HR typed on the employee).
    const monthKey = `${y}-${String(m).padStart(2, '0')}`;
    const policy = await getEffectiveHrPolicy(pool, req.tenantId, `${monthKey}-01`);
    // The year's leave balance (21 days; a free day, an annual leave and an absence marked «من رصيد الإجازات» each spend one).
    const balances = await leaveBalances(pool, { tenantId: req.tenantId, year: y, entitlement: Number(policy.annual_leave_days) || 21 });
    // The month's bonuses and extra deductions per employee, approved and still waiting (9 Nov 2026: the month sheet shows them beside the net).
    // A branch manager reaches their branch's attendance, not its pay (lib/branchHr.js): salary, bonuses and the bonus plan's figures go only to the administration and the HR manager (seesHrPay).
    const seesPay = Boolean(req.hrReach?.all) && seesHrPay(req);
    const [bonusRows] = rows.length && seesPay ? await pool.query(
      `SELECT staff_id, type, status, source = 'BONUS_PLAN' AS from_plan, COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS n FROM employee_bonuses
        WHERE tenant_id=? AND for_year=? AND for_month=? AND status IN ('APPROVED','PENDING') AND staff_id IN (?)
        GROUP BY staff_id, type, status, from_plan`, [req.tenantId, y, m, rows.map(row => row.id)]) : [[]];
    const bonusesOf = id => {
      const mine = bonusRows.filter(row => row.staff_id === id);
      const sum = (type, status, fromPlan = null) => mine.filter(row => row.type === type && row.status === status && (fromPlan === null || Boolean(Number(row.from_plan)) === fromPlan))
        .reduce((total, row) => total + Number(row.amount || 0), 0);
      // «manual» are the ones typed by hand (± مكافأة); «plan» is what the bonus plan's monthly calculation saved, which the sheet's own round columns show.
      return {
        approved: sum('bonus', 'APPROVED'), pending: sum('bonus', 'PENDING'), deductionsApproved: sum('deduction', 'APPROVED'), deductionsPending: sum('deduction', 'PENDING'),
        manualApproved: sum('bonus', 'APPROVED', false), manualPending: sum('bonus', 'PENDING', false),
        planSaved: mine.some(row => row.type === 'bonus' && Boolean(Number(row.from_plan)))
          ? { amount: sum('bonus', 'APPROVED', true) + sum('bonus', 'PENDING', true), approved: sum('bonus', 'APPROVED', true) > 0 } : null,
      };
    };
    // The bonus plan's month for every employee on a scheme (the rounds of the reps, the collectors' level): the same figures «نظام المكافآت» shows. A failure here
    // must not take the attendance sheet down with it.
    let planOf = () => null;
    if (seesPay && rows.some(row => row.bonus_scheme && row.bonus_scheme !== 'NONE')) {
      try {
        const month = await computeMonthlyBonuses(pool, { tenantId: req.tenantId, year: y, month: m });
        const byStaff = new Map(month.employees.map(employee => [employee.staffId, sheetFiguresOf(employee)]));
        planOf = id => byStaff.get(id) || null;
      } catch (error) { logger.error('[hr/payroll] bonus plan month', error.message); }
    }
    const priced = full => (full.structure_base_salary != null ? full.structure_base_salary : (Number(full.file_base_salary) > 0 ? full.file_base_salary : null));
    // The employees' sheet: a lecturer with no salary of their own is the lecturers' tab's, not the payroll's (lib/staffDepartment.js lecturerOffPayroll).
    const shown = rows
      .filter(row => !lecturerOffPayroll({ role: row.role, hasSalary: priced(row) != null }))
      .map(row => ({ row, window: employmentWindow({ hireDate: row.hire_date_raw, terminationDate: row.termination_date, isActive: row.is_active, year: y, month: m }) }))
      .filter(entry => entry.window.include);
    res.json(shown.map(({ row: full, window }) => { const { hired, hire_date_raw: hireDate, structure_base_salary: structureBase, ...row } = full; return {
      ...row,
      // The days of the month he belongs to, at most 30 (a full month is 30; fewer when he joined or left during it): the sheet's estimate pays only those.
      paid_days: window.paidDays,
      left_on: window.leftInMonth ? String(row.termination_date).slice(0, 10) : null,
      hired_on: window.joinedInMonth ? String(hireDate).slice(0, 10) : null,
      ...(seesPay ? {} : { bonus_scheme: null }),
      // A SUM (half days count half): a number, not mysql2's DECIMAL string.
      present_days: Number(row.present_days) || 0,
      bonuses: seesPay ? bonusesOf(row.id) : null,
      bonus_plan: planOf(row.id),
      leave_balance: balances.get(row.id) || { entitlement: Number(policy.annual_leave_days) || 21, annualLeaveDays: 0, freeDays: 0, balanceDays: 0, used: 0, remaining: Number(policy.annual_leave_days) || 21 },
      // HR has not filled departments in: the job says where the employee sits (lib/staffDepartment.js).
      department_name: departmentOf({ departmentName: row.department_name, role: row.role }),
      // The salary the run will pay (an approved structure covering the month, else the file's figure — lib/payrollSalary.js), where it comes from, and the file's own figure when
      // it differs, so a raise typed on the file under an older approved structure is seen as not yet paid.
      base_salary: !seesPay || priced(full) == null ? null : Number(priced(full)),
      salary_source: !seesPay || priced(full) == null ? null : (structureBase != null ? 'salary_structure' : 'staff_file'),
      file_base_salary: seesPay && structureBase != null && row.file_base_salary != null && Number(row.file_base_salary) !== Number(structureBase) ? Number(row.file_base_salary) : null,
      free_days_allowed: freeDaysFor({ policy, month: monthKey, hired: hired ? String(hired instanceof Date ? hired.toISOString() : hired).slice(0, 10) : null, override: row.free_days_per_month }),
    }; }));
  } catch (e) { logger.error('[hr/payroll]', e.message); hrError(res, e); }
});

// ══════════════════════════════════════════════════════════════
// HR v14 — Recruitment
// ══════════════════════════════════════════════════════════════

// List all job postings
module.exports = router;
