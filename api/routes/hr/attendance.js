'use strict';
const { actorIdOf, salaryCeilingRefusal } = require('../../lib/hrLimits');
const { CONVERTED_SQL } = require('../../lib/leadStatuses');
const { Router } = require('express');
const { holdsOwnerPowers } = require('../../middleware/auth');
const router = Router();
const { hrError, requirePermission, requireAnyPermission, logger, pool, getStaffIdByEmail, tryJson, requireAuth, requireAdmin, requireAdminOrStaff, createNotification, uuidv4, postJournalEntry, toEgp, getFxToEgp, logFinancialAudit } = require('./_shared');
const { createLeaveRequest, getEffectiveHrPolicy, leaveAllowance, HOUR_PERMITS, LEAVE_LABELS_AR, ATTENDANCE_POLICY_COLUMNS, DEFAULT_POLICY } = require('../../lib/hrPolicy');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { outOfReach, requireHr, staffInReach, staffReachSql, notifyBranchManagers } = require('../../lib/branchHr');
const { toNumbers } = require('../../lib/mappers');
const { readOtherAllowances } = require('../../lib/payrollCalc');
const { sqlCairoToday, cairoToday, cairoYearMonth, cairoDayOf } = require('../../lib/dates');
const { normalizePolicy, tierDays, toMinutes, monthDates, manualDayDeduction } = require('../../lib/attendancePolicy');
const { closedMonthRefusal } = require('../../lib/payrollMonthLock');
const { leaveBalanceOf, leaveDaysInYear } = require('../../lib/leaveBalance');
const { repMoneySql } = require('../../lib/repRevenue');
const { isSelfMutation } = require('../../lib/hrSelfMutation');
const { HOLIDAY_KINDS, addHoliday, holidayDays, listHolidays, removeHoliday } = require('../../lib/officialHolidays');
const dateOnly = value => value instanceof Date
  ? value.toISOString().slice(0, 10)
  : String(value || '').slice(0, 10);
const timeMinutes = value => {
  const [hours, minutes] = String(value || '09:00').split(':').map(Number);
  return (Number.isFinite(hours) ? hours : 9) * 60 + (Number.isFinite(minutes) ? minutes : 0);
};
const validClockTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
const validDateOnly = value => {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
};
const reportMonth = (month, year) => {
  const now = cairoYearMonth();
  const m = month === undefined ? now.month : Number(month);
  const y = year === undefined ? now.year : Number(year);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) return null;
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const nextDate = new Date(Date.UTC(y, m, 1));
  return { m, y, start, end: nextDate.toISOString().slice(0, 10) };
};
async function attendanceStart(db, tenantId, staffId, date) {
  const day = new Date(`${dateOnly(date)}T12:00:00Z`).getUTCDay();
  const [[schedule]] = await db.query(
    `SELECT start_time,grace_minutes,is_off_day FROM work_schedules
      WHERE tenant_id=? AND staff_id=? AND day_of_week=? LIMIT 1`,
    [tenantId, staffId, day]
  );
  if (schedule?.is_off_day) return { isOffDay: true, start: 0 };
  if (schedule) {
    return {
      isOffDay: false,
      start: timeMinutes(schedule.start_time) + Number(schedule.grace_minutes || 0),
    };
  }
  // No schedule of their own: the company's working day, as the fingerprint sheet judges it (lib/attendancePolicy.js normalizePolicy — 11:00 here). It read 9:00
  // written in this file (19 Dec 2026): a day typed in at 10:55, on time, was kept as 100 minutes late, and the employee's month page counted every such day late.
  const policy = await getEffectiveHrPolicy(db, tenantId, dateOnly(date));
  return { isOffDay: false, start: normalizePolicy(policy).start };
}

// Automatic absence: off unless HR switches it on (lib/autoAbsence.js).
router.get('/api/admin/hr/auto-absence', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const { getTenantSetting } = require('../../lib/tenantSettings');
    const setting = await getTenantSetting('hr_auto_absence', { tenantId: req.tenantId, fallback: {} }) || {};
    res.json({ enabled: setting.enabled === true });
  } catch (error) { logger.error('[hr/auto-absence]', error.message); hrError(res, error); }
});
router.put('/api/admin/hr/auto-absence', requireAuth, requireAdminOrStaff, requirePermission('manage_attendance'), async (req, res) => {
  try {
    const { setTenantSetting } = require('../../lib/tenantSettings');
    const enabled = req.body?.enabled === true;
    await setTenantSetting('hr_auto_absence', { enabled, changedBy: req.staffRecord?.id || req.user?.uid || null, changedAt: new Date().toISOString() }, { tenantId: req.tenantId });
    await writeAuditEvent({ action: `hr.auto_absence.${enabled ? 'enabled' : 'disabled'}`, entityType: 'HR_POLICY', entityId: 'auto-absence', req });
    res.json({ ok: true, enabled });
  } catch (error) { logger.error('[hr/auto-absence]', error.message); hrError(res, error); }
});

// The official holidays (13 Dec 2026, the owner: Eid al-Fitr 3 days, Eid al-Adha 4, Sham el-Nessim, the first day of Ramadan, and Friday each week — nothing
// else). HR enters each year's first day; nobody is absent on them (lib/officialHolidays.js).
router.get('/api/admin/hr/official-holidays', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const year = Number(req.query.year) || Number(cairoToday().slice(0, 4));
    if (year < 2000 || year > 2100) return res.status(400).json({ error: 'السنة مش صحيحة', code: 'YEAR_INVALID' });
    res.json({ year, kinds: Object.entries(HOLIDAY_KINDS).map(([key, kind]) => ({ key, ...kind })), holidays: await listHolidays(pool, { tenantId: req.tenantId, year }) });
  } catch (error) { logger.error('[hr/official-holidays]', error.message); hrError(res, error); }
});
router.post('/api/admin/hr/official-holidays', requireAuth, requireAdminOrStaff, requirePermission('manage_hr_policies'), async (req, res) => {
  try {
    const holiday = await addHoliday(pool, { tenantId: req.tenantId, kind: String(req.body?.kind || ''), firstDay: String(req.body?.firstDay || ''), actor: req.staffRecord?.name || req.user?.email || null });
    await writeAuditEvent({ action: 'hr.official_holiday.added', entityType: 'HR_POLICY', entityId: holiday.id, req, metadata: { kind: holiday.kind, firstDay: holiday.first_day, absencesCleared: holiday.absencesCleared } });
    res.json({ ok: true, holiday });
  } catch (error) {
    if (error.code && error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    logger.error('[hr/official-holidays]', error.message); hrError(res, error);
  }
});
router.delete('/api/admin/hr/official-holidays/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_hr_policies'), async (req, res) => {
  try {
    if (!(await removeHoliday(pool, { tenantId: req.tenantId, id: req.params.id }))) return res.status(404).json({ error: 'الإجازة مش موجودة', code: 'HOLIDAY_NOT_FOUND' });
    await writeAuditEvent({ action: 'hr.official_holiday.removed', entityType: 'HR_POLICY', entityId: req.params.id, req });
    res.json({ ok: true });
  } catch (error) { logger.error('[hr/official-holidays]', error.message); hrError(res, error); }
});

router.get('/api/admin/hr/policies', requireAuth, requireAdminOrStaff, requirePermission('manage_hr_policies'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id,version,annual_leave_days,sick_leave_days,work_days_per_month,
              workday_minutes,grace_minutes,overtime_multiplier,audit_retention_days,weekend_days_json,
              effective_from,effective_to,created_by,created_at,${ATTENDANCE_POLICY_COLUMNS}
         FROM hr_policy_versions WHERE tenant_id=?
        ORDER BY version DESC LIMIT 50`,
      [req.tenantId]
    );
    res.json(rows.map(row => ({
      ...toNumbers(row, ['annual_leave_days', 'sick_leave_days', 'overtime_multiplier', 'work_days_per_month']),
      weekend_days_json: (() => {
        try { return typeof row.weekend_days_json === 'string' ? JSON.parse(row.weekend_days_json) : row.weekend_days_json; }
        catch { return [5]; }
      })(),
      late_tiers_json: (() => { try { return JSON.parse(row.late_tiers_json); } catch { return DEFAULT_POLICY.late_tiers_json; } })(),
    })));
  } catch (error) {
    logger.error('[hr/policies]', error.message);
    hrError(res, error);
  }
});

router.post('/api/admin/hr/policies', requireAuth, requireAdminOrStaff, requirePermission('manage_hr_policies'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const {
      annual_leave_days, sick_leave_days, work_days_per_month, workday_minutes,
      grace_minutes, overtime_multiplier, audit_retention_days, weekend_days_json, effective_from,
    } = req.body;
    // The attendance rules (migration 243). Omitted fields keep the defaults.
    const att = {
      start: String(req.body.work_start_time ?? DEFAULT_POLICY.work_start_time).slice(0, 5),
      end: String(req.body.work_end_time ?? DEFAULT_POLICY.work_end_time).slice(0, 5),
      morningMin: Number(req.body.morning_permit_minutes ?? DEFAULT_POLICY.morning_permit_minutes),
      eveningMin: Number(req.body.evening_permit_minutes ?? DEFAULT_POLICY.evening_permit_minutes),
      morningCount: Number(req.body.morning_permits_per_month ?? DEFAULT_POLICY.morning_permits_per_month),
      eveningCount: Number(req.body.evening_permits_per_month ?? DEFAULT_POLICY.evening_permits_per_month),
      tiers: Array.isArray(req.body.late_tiers_json) ? req.body.late_tiers_json : DEFAULT_POLICY.late_tiers_json,
      earlyTiered: req.body.early_leave_tiered === undefined ? 1 : (req.body.early_leave_tiered ? 1 : 0),
      freeDays: Number(req.body.free_day_per_month ?? DEFAULT_POLICY.free_day_per_month),
      freeAfterMonths: Number(req.body.free_day_after_months ?? DEFAULT_POLICY.free_day_after_months),
      weekendOvertime: Number(req.body.weekend_overtime_days ?? DEFAULT_POLICY.weekend_overtime_days),
    };
    const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
    const tiersOk = att.tiers.length <= 6 && att.tiers.every(t => Number.isFinite(Number(t.over)) && Number(t.over) >= 0
      && Number(t.over) <= 600 && Number(t.days) > 0 && Number(t.days) <= 1);
    if (!HHMM.test(att.start) || !HHMM.test(att.end) || att.end <= att.start || !tiersOk
      || ![att.morningMin, att.eveningMin].every(v => Number.isInteger(v) && v >= 0 && v <= 480)
      || ![att.morningCount, att.eveningCount, att.freeDays].every(v => Number.isInteger(v) && v >= 0 && v <= 31)
      || !(Number.isInteger(att.freeAfterMonths) && att.freeAfterMonths >= 0 && att.freeAfterMonths <= 120)
      || !(Number.isFinite(att.weekendOvertime) && att.weekendOvertime > 0 && att.weekendOvertime <= 5)) {
      return res.status(400).json({ error: 'مواعيد العمل أو الأذونات أو شرائح التأخير مش صحيحة' });
    }
    const values = {
      annual: Number(annual_leave_days), sick: Number(sick_leave_days),
      workDays: Number(work_days_per_month), workMinutes: Number(workday_minutes),
      grace: Number(grace_minutes), overtime: Number(overtime_multiplier),
      retention: Number(audit_retention_days),
    };
    const weekend = Array.isArray(weekend_days_json)
      ? [...new Set(weekend_days_json.map(Number).filter(day => day >= 0 && day <= 6))]
      : [5];
    if (!effective_from || Object.values(values).some(value => !Number.isFinite(value))
      || values.annual < 0 || values.annual > 365 || values.sick < 0 || values.sick > 365
      || values.workDays <= 0 || values.workDays > 31 || values.workMinutes < 60 || values.workMinutes > 1440
      || values.grace < 0 || values.grace > 240 || values.overtime < 1 || values.overtime > 5
      || values.retention < 365 || values.retention > 3650
      || !weekend.length) {
      return res.status(400).json({ error: 'Invalid HR policy values' });
    }
    await conn.beginTransaction();
    transactionStarted = true;
    const [[current]] = await conn.query(
      `SELECT id,version,effective_from FROM hr_policy_versions
        WHERE tenant_id=? ORDER BY version DESC LIMIT 1 FOR UPDATE`,
      [req.tenantId]
    );
    if (current && dateOnly(effective_from) <= dateOnly(current.effective_from)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'تاريخ السياسة الجديدة يجب أن يكون بعد تاريخ آخر نسخة' });
    }
    if (current) {
      await conn.query(
        'UPDATE hr_policy_versions SET effective_to=DATE_SUB(?,INTERVAL 1 DAY) WHERE id=? AND tenant_id=?',
        [effective_from, current.id, req.tenantId]
      );
    }
    const id = uuidv4();
    const version = Number(current?.version || 0) + 1;
    await conn.query(
      `INSERT INTO hr_policy_versions
        (id,tenant_id,version,annual_leave_days,sick_leave_days,work_days_per_month,
         workday_minutes,grace_minutes,overtime_multiplier,audit_retention_days,
         weekend_days_json,effective_from,created_by,${ATTENDANCE_POLICY_COLUMNS})
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, req.tenantId, version, values.annual, values.sick, values.workDays,
        values.workMinutes, values.grace, values.overtime, values.retention, JSON.stringify(weekend),
        effective_from, req.staffRecord?.id || req.user?.uid || null,
        `${att.start}:00`, `${att.end}:00`, att.morningMin, att.eveningMin, att.morningCount, att.eveningCount,
        JSON.stringify(att.tiers.map(t => ({ over: Number(t.over), days: Number(t.days) })).sort((a, b) => a.over - b.over)),
        att.earlyTiered, att.freeDays, att.freeAfterMonths, att.weekendOvertime]
    );
    await writeAuditEvent({
      action: 'hr.policy.created',
      entityType: 'hr_policy',
      entityId: id,
      severity: 'warning',
      metadata: { version, effective_from },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, id, version });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/policies]', error.message);
    hrError(res, error);
  } finally {
    conn.release();
  }
});

router.get('/api/admin/hr/leaves', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireHr('view'), async (req, res) => {
  try {
    const { status, staff_id, month, year } = req.query;
    let sql = `
      SELECT l.*, s.name AS staff_name, s.role, s.image,
             a.name AS approved_by_name
      FROM leaves l
      JOIN staff s ON s.id=l.staff_id AND s.tenant_id=l.tenant_id
      LEFT JOIN staff a ON a.id=l.approved_by AND a.tenant_id=l.tenant_id
      WHERE l.tenant_id=?
    `;
    const params = [req.tenantId];
    const reach = staffReachSql(req.hrReach, 's');
    sql += reach.sql; params.push(...reach.params);
    if (status)   { sql += ' AND l.status = ?';  params.push(status); }
    if (staff_id) { sql += ' AND l.staff_id = ?'; params.push(staff_id); }
    if (month || year) {
      const numericYear = Number(year);
      const range = year && !month
        ? (Number.isInteger(numericYear) && numericYear >= 2000 && numericYear <= 2100
          ? { start: `${numericYear}-01-01`, end: `${numericYear + 1}-01-01` }
          : null)
        : reportMonth(month, year);
      if (!range) return res.status(400).json({ error: 'Invalid month/year' });
      sql += ' AND l.start_date >= ? AND l.start_date < ?';
      params.push(range.start, range.end);
    }
    sql += ' ORDER BY l.created_at DESC LIMIT 200';
    const [rows] = await pool.query(sql, params);
    res.json(rows.map(row => toNumbers(row, ["total_days"])));
  } catch (e) { hrError(res, e); }
});

// POST /api/admin/hr/leaves — submit leave or permission request
// How many requests wait for HR — leaves and salary advances still PENDING — over the staff the caller reaches: the badge on «الطلبات والإجازات» in the menu.
router.get('/api/admin/hr/requests-count', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireHr('view'), async (req, res) => {
  try {
    const reach = staffReachSql(req.hrReach, 's');
    const count = async table => (await pool.query(
      `SELECT COUNT(*) AS n FROM ${table} x JOIN staff s ON s.id=x.staff_id AND s.tenant_id=x.tenant_id WHERE x.tenant_id=? AND x.status='PENDING'${reach.sql}`, [req.tenantId, ...reach.params]))[0][0].n;
    const [leaves, advances] = await Promise.all([count('leaves'), count('salary_advances')]);
    res.json({ count: (Number(leaves) || 0) + (Number(advances) || 0), leaves: Number(leaves) || 0, advances: Number(advances) || 0 });
  } catch (e) { hrError(res, e); }
});

router.post('/api/admin/hr/leaves', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_leaves', 'branch_hr'), requireHr('manage', 'manage_leaves'), async (req, res) => {
  try {
    const { staff_id, type, start_date, end_date, start_time, end_time, reason } = req.body;
    if (!staff_id || !type || !start_date || !end_date) {
      return res.status(400).json({ error: 'staff_id, type, start_date, end_date are required' });
    }
    if (!(await staffInReach(pool, req, staff_id))) return outOfReach(res);
    const { policy, totalDays, startTime, endTime } = await createLeaveRequest(pool, {
      tenantId: req.tenantId, staffId: staff_id, type,
      startDate: start_date, endDate: end_date, startTime: start_time, endTime: end_time,
    });
    const id = uuidv4();
    await pool.query(
      `INSERT INTO leaves
        (id,tenant_id,policy_id,staff_id,type,start_date,end_date,start_time,end_time,total_days,reason,status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'PENDING')`,
      [id, req.tenantId, policy.id, staff_id, type, start_date, end_date, startTime, endTime, totalDays, reason || null]
    );

    // To HR, not to every bell in the building ('info' is a general notice).
    await createNotification('hr', `طلب ${LEAVE_LABELS_AR[type] || 'إجازة'}`,
      `اتسجل طلب من ${start_date} إلى ${end_date}`,
      { leave_id: id, staff_id, tab: 'hr' }, req.tenantId
    );
    await notifyBranchManagers(pool, {
      tenantId: req.tenantId, staffId: staff_id, title: `طلب ${LEAVE_LABELS_AR[type] || 'إجازة'}`,
      message: `اتسجل طلب من ${start_date} إلى ${end_date}`, data: { leave_id: id, staff_id, tab: 'hr' },
    });

    res.json({ ok: true, id, total_days: totalDays });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Internal server error' });
  }
});

// PUT /api/admin/hr/leaves/:id/status — approve or reject leave
router.put('/api/admin/hr/leaves/:id/status', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_leaves', 'branch_hr'), requireHr('manage', 'manage_leaves'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { id } = req.params;
    const { status, admin_note } = req.body;
    if (!['APPROVED','REJECTED','CANCELLED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const approver = req.staffRecord?.id || req.user?.uid || null;
    await conn.beginTransaction();
    transactionStarted = true;
    const [[leave]] = await conn.query(
      `SELECT id,policy_id,staff_id,type,start_date,end_date,start_time,end_time,total_days,status
         FROM leaves WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [id, req.tenantId]
    );
    if (!leave || !(await staffInReach(conn, req, leave.staff_id))) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Leave not found' });
    }
    const transitions = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['CANCELLED'] };
    if (!transitions[leave.status]?.includes(status)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: `Invalid leave transition: ${leave.status} → ${status}` });
    }
    if (status === 'APPROVED' && !holdsOwnerPowers(req) && String(leave.staff_id) === String(approver)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يجوز للموظف اعتماد إجازته بنفسه', code: 'LEAVE_SELF_APPROVAL' });
    }
    // Approving a leave writes its days into attendance, cancelling one takes them out: neither in a month whose payroll is closed (lib/payrollMonthLock.js).
    if (status !== 'REJECTED') {
      const monthClosed = await closedMonthRefusal(conn, req.tenantId, [dateOnly(leave.start_date), dateOnly(leave.end_date)]);
      if (monthClosed) { await conn.rollback(); transactionStarted = false; return res.status(409).json(monthClosed); }
    }

    // Set below for an annual leave that will go past the year's balance: HR is told, the approval is not refused (11 Nov 2026).
    let balanceWarning = null;
    // If approved, sync attendance record — for leave. A morning or evening
    // permission is a day the employee works: approving one wrote a LEAVE row
    // for it (a paid day away on the attendance sheet), and was refused
    // outright once they had checked in that morning («سجل حضور متعارض»).
    // It stands on its own row; payroll reads it to excuse the late minutes.
    if (status === 'APPROVED' && !HOUR_PERMITS.has(leave.type)) {
      const policy = leave.policy_id
        ? (await conn.query(
          `SELECT id,annual_leave_days,sick_leave_days,weekend_days_json
             FROM hr_policy_versions WHERE tenant_id=? AND id=? LIMIT 1`,
          [req.tenantId, leave.policy_id]
        ))[0][0]
        : await getEffectiveHrPolicy(conn, req.tenantId, leave.start_date);
      const allowance = leaveAllowance(policy, leave.type);
      if (allowance !== null) {
        // Each calendar year the leave touches is held to its own allowance, with the leave's days that fall in that year (a leave from 28 Dec to 4 Jan spends both years).
        const policyWeekend = (() => { const days = policy.weekend_days_json; try { return (Array.isArray(days) ? days : JSON.parse(days || '[5]')).map(Number); } catch { return [5]; } })();
        for (let year = Number(dateOnly(leave.start_date).slice(0, 4)); year <= Number(dateOnly(leave.end_date).slice(0, 4)); year += 1) {
          const [sameType] = await conn.query(
            `SELECT type,start_date,end_date,total_days FROM leaves
              WHERE tenant_id=? AND staff_id=? AND type=? AND status='APPROVED' AND id<>? AND start_date<=? AND end_date>=?`,
            [req.tenantId, leave.staff_id, leave.type, leave.id, `${year}-12-31`, `${year}-01-01`]
          );
          const usedInYear = sameType.reduce((sum, other) => sum + leaveDaysInYear(other, year, policyWeekend), 0);
          const thisLeave = leaveDaysInYear(leave, year, policyWeekend);
          if (usedInYear + thisLeave > allowance) {
            await conn.rollback(); transactionStarted = false;
            return res.status(409).json({ error: `رصيد ${leave.type} غير كافٍ`, code: 'LEAVE_BALANCE_EXCEEDED' });
          }
          // 11 Nov 2026, «الإجازة بتترفض أوتوماتيك؟ لا»: the year's 21 days are also spent by a free day and by an absence marked «من رصيد الإجازات» (lib/leaveBalance.js).
          // An annual leave that goes past what is left after those is not refused for it: the answer carries a warning and HR decides.
          if (leave.type === 'ANNUAL' && !balanceWarning) {
            const balance = await leaveBalanceOf(conn, { tenantId: req.tenantId, staffId: leave.staff_id, year, entitlement: allowance });
            if (thisLeave > balance.remaining) {
              balanceWarning = { code: 'LEAVE_BALANCE_LOW', remaining: balance.remaining, requested: thisLeave, message: `الرصيد المتبقي ${balance.remaining} يوم — الإجازة هتعدّي الرصيد` };
            }
          }
        }
      }
      // A day nobody punched on that was marked absent (by the daily job or by hand) is exactly what a leave approved afterwards covers: it is replaced by the
      // leave's own day below. Without this a leave asked for after the absence was marked could never be approved — nothing deletes a day. Any other record
      // (a punch, a free day, a half day) still blocks.
      const [[conflict]] = await conn.query(
        `SELECT id,date,status FROM attendance_logs
          WHERE tenant_id=? AND staff_id=? AND date BETWEEN ? AND ?
            AND (leave_id IS NULL OR leave_id<>?)
            AND NOT (status='ABSENT' AND leave_id IS NULL AND check_in IS NULL AND check_out IS NULL) LIMIT 1 FOR UPDATE`,
        [req.tenantId, leave.staff_id, leave.start_date, leave.end_date, leave.id]
      );
      if (conflict) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({
          error: `يوجد سجل حضور متعارض بتاريخ ${dateOnly(conflict.date)}`,
          code: 'ATTENDANCE_CONFLICT',
        });
      }
      const start = new Date(`${dateOnly(leave.start_date)}T12:00:00Z`);
      const end = new Date(`${dateOnly(leave.end_date)}T12:00:00Z`);
      // getEffectiveHrPolicy already parsed this into an array; JSON.parse on
      // an array threw, so a custom weekend fell back to Friday+Saturday.
      const weekends = new Set((() => {
        const days = policy.weekend_days_json;
        try { return (Array.isArray(days) ? days : JSON.parse(days || '[5]')).map(Number); } catch { return [5]; }
      })());
      for (const date = start; date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
        if (leave.type !== 'MATERNITY' && weekends.has(date.getUTCDay())) continue;
        const attendanceStatus = leave.type === 'PERMISSION' ? 'HALF_DAY' : 'LEAVE';
        await conn.query(
          "DELETE FROM attendance_logs WHERE tenant_id=? AND staff_id=? AND date=? AND status='ABSENT' AND leave_id IS NULL AND check_in IS NULL AND check_out IS NULL",
          [req.tenantId, leave.staff_id, date.toISOString().slice(0, 10)]
        );
        await conn.query(
          `INSERT INTO attendance_logs
            (id,tenant_id,staff_id,date,status,notes,source,leave_id)
           VALUES (UUID(),?,?,?,?,?,'MANUAL_ENTRY',?)`,
          [req.tenantId, leave.staff_id, date.toISOString().slice(0, 10), attendanceStatus,
            `إجازة معتمدة: ${leave.type}`, leave.id]
        );
      }
    } else if (status === 'CANCELLED') {
      await conn.query(
        'DELETE FROM attendance_logs WHERE tenant_id=? AND leave_id=?',
        [req.tenantId, leave.id]
      );
    }
    await conn.query(
      `UPDATE leaves SET status=?,approved_by=?,approved_at=NOW(),admin_note=?
        WHERE id=? AND tenant_id=?`,
      [status, approver, admin_note || null, id, req.tenantId]
    );
    await writeAuditEvent({
      action: `hr.leave.${status.toLowerCase()}`,
      entityType: 'leave',
      entityId: leave.id,
      severity: status === 'APPROVED' ? 'warning' : 'info',
      metadata: { from: leave.status, to: status, staff_id: leave.staff_id, total_days: leave.total_days },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    // The employee hears the answer on their own bell.
    const answer = { APPROVED: 'اتوافق على', REJECTED: 'اترفض', CANCELLED: 'اتلغى' }[status];
    createNotification('hr', `${answer} طلبك: ${LEAVE_LABELS_AR[leave.type] || 'إجازة'}`,
      `${dateOnly(leave.start_date)}${leave.start_time ? ` من ${leave.start_time} لـ ${leave.end_time}` : ` إلى ${dateOnly(leave.end_date)}`}${admin_note ? ` — ${String(admin_note).slice(0, 300)}` : ''}`,
      { leave_id: leave.id, tab: 'staff_home' }, req.tenantId, leave.staff_id).catch(() => {});
    res.json(balanceWarning ? { ok: true, warning: balanceWarning } : { ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// PUT /api/admin/hr/leaves/:id/type — an approved day off counted as one kind is changed to another (10 Dec 2026, the owner: «محتاج اقدر اعدل يوم محسوب انه مرضي
// او الغيه»; cancelling is PUT …/status CANCELLED, which takes its days off the attendance sheet). The days stay; payroll reads the kind from the leave.
const DAY_LEAVE_TYPES = new Set(['ANNUAL', 'SICK', 'UNPAID', 'MATERNITY', 'EMERGENCY', 'OTHER']);
router.put('/api/admin/hr/leaves/:id/type', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_leaves', 'branch_hr'), requireHr('manage', 'manage_leaves'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const type = String(req.body?.type || '').toUpperCase();
    if (!DAY_LEAVE_TYPES.has(type)) return res.status(400).json({ error: 'نوع الإجازة مش معروف' });
    await conn.beginTransaction();
    transactionStarted = true;
    const [[leave]] = await conn.query('SELECT id, staff_id, type, status FROM leaves WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!leave || !(await staffInReach(conn, req, leave.staff_id))) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ error: 'Leave not found' }); }
    if (!['APPROVED', 'PENDING'].includes(leave.status) || !DAY_LEAVE_TYPES.has(leave.type)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'النوع بيتغير لإجازة يوم كامل معلقة أو موافق عليها بس' });
    }
    await conn.query('UPDATE leaves SET type=? WHERE id=? AND tenant_id=?', [type, leave.id, req.tenantId]);
    await conn.query('UPDATE attendance_logs SET notes=? WHERE tenant_id=? AND leave_id=?', [`إجازة معتمدة: ${type}`, req.tenantId, leave.id]);
    await writeAuditEvent({ action: 'hr.leave.type_changed', entityType: 'leave', entityId: leave.id, severity: 'warning', metadata: { from: leave.type, to: type, staff_id: leave.staff_id }, req, db: conn });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, type });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// POST /api/admin/hr/salary — save/update salary structure
router.post('/api/admin/hr/salary', requireAuth, requireAdminOrStaff, requirePermission('manage_payroll'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { staff_id, base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed,
            deduction_social_insurance, deduction_tax, is_insured, other_allowances_json, currency, effective_from } = req.body;
    if (!staff_id) return res.status(400).json({ error: 'staff_id required' });
    if (isSelfMutation(req, staff_id)) {
      return res.status(409).json({ error: 'لا يجوز تعديل هيكل راتبك بنفسك', code: 'HR_SELF_MUTATION' });
    }
    if (base_salary !== undefined && base_salary !== null && base_salary !== '' && (!Number.isFinite(Number(base_salary)) || Number(base_salary) < 0)) {
      return res.status(400).json({ error: 'Invalid base salary' });
    }
    // A figure in a salary structure is a monthly amount: a typo («99,999,999» for a staff member paid nothing) would be paid at the next payroll run.
    // The same ten-million ceiling a payment has; an allowance or deduction left out counts as zero.
    for (const [field, value] of Object.entries({ base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed, deduction_social_insurance, deduction_tax })) {
      if (value === undefined || value === null || value === '') continue;
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) {
        return res.status(400).json({ error: 'المبلغ لازم يكون رقم من صفر لحد 10,000,000', code: 'SALARY_AMOUNT_INVALID', field });
      }
    }
    const allowancesRead = readOtherAllowances(other_allowances_json);
    if (allowancesRead.problems.length) return res.status(400).json({ error: allowancesRead.problems[0], code: 'SALARY_ALLOWANCES_INVALID' });
    // A sane monthly gross (lib/hrLimits.js; live 2 Dec 2026: 9,000,000).
    const ceiling = salaryCeilingRefusal({ base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed });
    if (ceiling) return res.status(400).json(ceiling);
    const startsOn = effective_from || cairoToday();
    if (startsOn < cairoToday()) {
      return res.status(400).json({ error: 'Salary effective date cannot be in the past' });
    }
    await conn.beginTransaction();
    const [[ownedStaff]] = await conn.query(
      'SELECT id FROM staff WHERE tenant_id=? AND id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.tenantId, staff_id]
    );
    if (!ownedStaff) {
      await conn.rollback();
      return res.status(404).json({ error: 'Staff record not found' });
    }
    const [[latest]] = await conn.query(
      `SELECT * FROM salary_structures
        WHERE tenant_id=? AND staff_id=? AND status='APPROVED'
        ORDER BY effective_from DESC LIMIT 1 FOR UPDATE`,
      [req.tenantId, staff_id]
    );
    if (latest && startsOn <= dateOnly(latest.effective_from)) {
      await conn.rollback();
      return res.status(409).json({ error: 'Salary effective date must follow the active approved structure' });
    }
    // A figure the request leaves out is the one in the structure in force. The staff page sends the base salary alone, and every allowance, the insurance
    // and the tax were saved as zero (14 Dec 2026).
    const given = value => value !== undefined && value !== null && value !== '';
    const kept = (value, column) => (given(value) ? value : (latest ? latest[column] : 0)) || 0;
    const baseSalary = given(base_salary) ? base_salary : latest?.base_salary;
    if (!given(baseSalary)) {
      await conn.rollback();
      return res.status(400).json({ error: 'staff_id and base_salary required' });
    }
    // Insurance is entered by hand (the owner, 14 Dec 2026): an employee marked insured has the amount HR typed taken off; one who is not has none.
    const insured = is_insured === undefined
      ? (latest ? (latest.is_insured == null ? Number(latest.deduction_social_insurance) > 0 : Number(latest.is_insured) === 1) : Number(deduction_social_insurance) > 0)
      : is_insured === true || is_insured === 1 || is_insured === '1' || is_insured === 'true';
    const insuranceAmount = insured ? Number(kept(deduction_social_insurance, 'deduction_social_insurance')) : 0;
    if (insured && !(insuranceAmount > 0)) {
      await conn.rollback();
      return res.status(400).json({ error: 'اكتب مبلغ خصم التأمين الشهري للموظف المتأمّن عليه', code: 'SALARY_INSURANCE_AMOUNT_REQUIRED' });
    }
    const carriedCeiling = salaryCeilingRefusal({
      base_salary: baseSalary, housing_allowance: kept(housing_allowance, 'housing_allowance'), transport_allowance: kept(transport_allowance, 'transport_allowance'),
      food_allowance: kept(food_allowance, 'food_allowance'), other_fixed: kept(other_fixed, 'other_fixed'),
    });
    if (carriedCeiling) {
      await conn.rollback();
      return res.status(400).json(carriedCeiling);
    }
    const id = uuidv4();
    // The owner's account too (it has no staff row): the approval then knows it was theirs (lib/hrLimits.js actorIdOf).
    const createdBy = actorIdOf(req);
    await conn.query(
      `INSERT INTO salary_structures
        (id,tenant_id,staff_id,base_salary,housing_allowance,transport_allowance,food_allowance,
         other_fixed,deduction_social_insurance,deduction_tax,is_insured,other_allowances_json,currency,
         effective_from,created_by,status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'PENDING')`,
      [id, req.tenantId, staff_id, baseSalary, kept(housing_allowance, 'housing_allowance'), kept(transport_allowance, 'transport_allowance'),
       kept(food_allowance, 'food_allowance'), kept(other_fixed, 'other_fixed'), insuranceAmount, kept(deduction_tax, 'deduction_tax'), insured ? 1 : 0,
       other_allowances_json ? JSON.stringify(other_allowances_json) : (latest?.other_allowances_json ?? null),
       currency || latest?.currency || 'EGP', startsOn, createdBy]
    );
    await writeAuditEvent({
      action: 'hr.salary_structure.created',
      entityType: 'staff',
      entityId: staff_id,
      severity: 'critical',
      metadata: { effective_from: startsOn, currency: currency || 'EGP' },
      req,
      db: conn,
    });
    await conn.commit();
    res.json({ ok: true, id, status: 'PENDING' });
  } catch (e) {
    await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// GET /api/admin/hr/attendance/:staffId — attendance logs for a staff member
router.put('/api/admin/hr/salary/:id/status', requireAuth, requireAdminOrStaff, requirePermission('manage_payroll'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { status } = req.body;
    if (!['APPROVED', 'REJECTED'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    await conn.beginTransaction();
    transactionStarted = true;
    const [[salary]] = await conn.query(
      `SELECT id,staff_id,status,created_by,effective_from FROM salary_structures
        WHERE tenant_id=? AND id=? LIMIT 1 FOR UPDATE`,
      [req.tenantId, req.params.id]
    );
    if (!salary) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Salary structure not found' });
    }
    if (salary.status !== 'PENDING') {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Only pending salary structures can be reviewed' });
    }
    const actor = actorIdOf(req);
    if (!actor || [salary.staff_id, salary.created_by].map(String).includes(String(actor))) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'فصل المهام يمنع صاحب الراتب أو منشئ التعديل من اعتماده', code: 'SALARY_SOD' });
    }
    if (status === 'APPROVED') {
      await conn.query(
        `UPDATE salary_structures SET effective_to=DATE_SUB(?,INTERVAL 1 DAY)
          WHERE tenant_id=? AND staff_id=? AND id<>? AND status='APPROVED' AND effective_to IS NULL`,
        [salary.effective_from, req.tenantId, salary.staff_id, salary.id]
      );
    }
    await conn.query(
      'UPDATE salary_structures SET status=?,approved_by=?,approved_at=NOW() WHERE tenant_id=? AND id=?',
      [status, actor, req.tenantId, salary.id]
    );
    await writeAuditEvent({
      action: `hr.salary_structure.${status.toLowerCase()}`,
      entityType: 'salary_structure',
      entityId: salary.id,
      severity: 'critical',
      metadata: { staff_id: salary.staff_id },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, status });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/salary/status]', error.message);
    hrError(res, error);
  } finally { conn.release(); }
});

// /api/admin/hr/attendance/summary (routes/hr/payroll.js) is registered after
// this file, so without the guard below «summary» was read as an employee id
// and the monthly attendance table always came back empty.
router.get('/api/admin/hr/attendance/:staffId', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireHr('view'), async (req, res, next) => {
  if (req.params.staffId === 'summary') return next();
  if (!(await staffInReach(pool, req, req.params.staffId).catch(() => false))) return outOfReach(res);
  try {
    const { staffId } = req.params;
    const { month, year } = req.query;
    const range = reportMonth(month, year);
    if (!range) return res.status(400).json({ error: 'month and year are invalid' });
    const [rows] = await pool.query(
      `SELECT id, staff_id, branch, date, check_in, check_out, total_hours, late_minutes, early_leave_minutes, deduction_days, permit_used, review_flag, leave_id,
              status, notes, source, import_batch_id, overtime_days, created_at, updated_at
       FROM attendance_logs WHERE staff_id=? AND tenant_id=? AND date>=? AND date<? ORDER BY date`,
      [staffId, req.tenantId, range.start, range.end]
    );
    // 8 Nov 2026, «تظهر الجمعه وتكتبه اجازه اسبوعيه»: a weekly day off with nothing recorded on it is shown as one (not stored: id null,
    // status WEEKLY_OFF). Worked, it has its own row, as overtime.
    const dayOf = value => (value instanceof Date ? cairoDayOf(value) : String(value).slice(0, 10));
    const held = new Set(rows.map(row => dayOf(row.date)));
    const weekend = normalizePolicy(await getEffectiveHrPolicy(pool, req.tenantId, String(range.start).slice(0, 10))).weekend;
    // An official holiday is shown the same way, by its name (lib/officialHolidays.js).
    const dates = monthDates(String(range.start).slice(0, 7));
    const holidays = await holidayDays(pool, { tenantId: req.tenantId, from: dates[0].date, to: dates[dates.length - 1].date });
    const offDays = dates
      .filter(day => (weekend.has(day.weekday) || holidays.has(day.date)) && !held.has(day.date))
      .map(day => ({ id: null, staff_id: staffId, date: day.date, check_in: null, check_out: null, total_hours: null, late_minutes: 0, early_leave_minutes: 0,
        deduction_days: 0, permit_used: null, review_flag: null, leave_id: null, status: 'WEEKLY_OFF',
        notes: holidays.has(day.date) ? `إجازة رسمية: ${holidays.get(day.date)}` : 'إجازة أسبوعية', source: 'POLICY', overtime_days: null }));
    const all = [...rows.map(row => toNumbers(row, ['total_hours', 'deduction_days', 'overtime_days'])), ...offDays]
      .sort((a, b) => dayOf(a.date).localeCompare(dayOf(b.date)));
    res.json(all);
  } catch (e) { hrError(res, e); }
});

// POST /api/admin/hr/attendance — manual attendance entry
router.post('/api/admin/hr/attendance', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_attendance', 'branch_hr'), requireHr('manage', 'manage_attendance'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { staff_id, date, check_in, check_out, status, notes } = req.body;
    if (!staff_id || !validDateOnly(date)) return res.status(400).json({ error: 'staff_id and valid date are required' });
    // 2 Dec 2026 live test: attendance was typed for a day still to come. A day is recorded once it has come.
    if (date > cairoToday()) return res.status(400).json({ error: 'مينفعش تسجّل حضور ليوم لسه ماجاش.', code: 'ATTENDANCE_DATE_IN_FUTURE' });
    // A month whose payroll is approved or paid is closed: its slips were drawn from these days (lib/payrollMonthLock.js).
    const monthClosed = await closedMonthRefusal(pool, req.tenantId, date);
    if (monthClosed) return res.status(409).json(monthClosed);
    // Nobody edits their own attendance: a day typed here is charged or excused by payroll.
    if (isSelfMutation(req, staff_id)) return res.status(409).json({ error: 'لا يجوز تعديل حضورك بنفسك', code: 'HR_SELF_MUTATION' });
    if (!(await staffInReach(conn, req, staff_id))) return outOfReach(res);
    // FREE_DAY is the paid day off every employee of six months has each month: stored as a HOLIDAY marked free_day, so a fingerprint re-upload counts it.
    // 3 Nov 2026, «الغياب دا باذن او بدون او من رصيد الاجازات»: an absence is told apart on the day. ABSENT is without permission and costs two days (4 Nov 2026,
    // lib/payrollCalc.js UNEXCUSED_ABSENCE_DAYS); ABSENT_EXCUSED is an ABSENT row marked 'excused' and costs the one. LEAVE_BALANCE is a HOLIDAY marked 'leave_balance': it costs nothing and spends a day of the year's 21.
    // OVERTIME (8 Nov 2026): a weekly day off that was worked, stored as PRESENT with overtime_days — what it is worth in days of pay (1, 1.5, 2 …),
    // the policy's weekend_overtime_days unless HR says otherwise. Nobody is late on it and nothing is deducted.
    const VALID_STATUSES = ['PRESENT','ABSENT','LATE','HALF_DAY','HOLIDAY','REMOTE','FREE_DAY','ABSENT_EXCUSED','LEAVE_BALANCE','OVERTIME'];
    if (status && !VALID_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid attendance status' });
    const manualDeduction = req.body.deduction_days === undefined || req.body.deduction_days === '' || req.body.deduction_days === null ? null : Number(req.body.deduction_days);
    if ((check_in && !validClockTime(check_in)) || (check_out && !validClockTime(check_out))) {
      return res.status(400).json({ error: 'Time must use HH:mm format' });
    }
    const overtime = status === 'OVERTIME';
    const overtimeTyped = req.body.overtime_days === undefined || req.body.overtime_days === '' || req.body.overtime_days === null ? null : Number(req.body.overtime_days);
    if (overtime && overtimeTyped !== null && !(Number.isFinite(overtimeTyped) && overtimeTyped > 0 && overtimeTyped <= 5)) {
      return res.status(400).json({ error: 'الأوفر تايم لازم يكون عدد أيام من أكتر من صفر لحد 5 (مثلاً 1 أو 1.5 أو 2)' });
    }
    const freeDay = status === 'FREE_DAY';
    const fromBalance = status === 'LEAVE_BALANCE';
    const safeStatus = freeDay || fromBalance ? 'HOLIDAY' : status === 'ABSENT_EXCUSED' ? 'ABSENT' : overtime ? 'PRESENT' : (status || 'PRESENT');
    const permit = freeDay ? 'free_day' : fromBalance ? 'leave_balance' : status === 'ABSENT_EXCUSED' ? 'excused' : null;
    // Calculate lateness against the employee schedule, then the tenant policy.
    let lateMin = 0;
    if (check_in && !overtime) {
      const [h,m2] = check_in.split(':').map(Number);
      const minutesIn = h * 60 + m2;
      const expected = await attendanceStart(conn, req.tenantId, staff_id, date);
      if (expected.isOffDay && safeStatus !== 'REMOTE') {
        return res.status(409).json({ error: 'لا يمكن تسجيل حضور عادي في يوم راحة مجدول' });
      }
      if (minutesIn > expected.start) lateMin = minutesIn - expected.start;
    }
    let totalHours = null;
    if (check_in && check_out) {
      const [hi,mi] = check_in.split(':').map(Number);
      const [ho,mo] = check_out.split(':').map(Number);
      const duration = (ho*60+mo) - (hi*60+mi);
      if (duration < 0) return res.status(400).json({ error: 'check_out must be after check_in' });
      totalHours = Math.round(duration / 60 * 100) / 100;
    }
    // What the day costs under the company policy (lib/attendancePolicy.js): the tiers on lateness and on leaving early. HR can type the number instead.
    const rules = normalizePolicy(await getEffectiveHrPolicy(conn, req.tenantId, date));
    const earlyMin = check_out && !overtime && !['ABSENT', 'HOLIDAY'].includes(safeStatus) ? Math.max(0, rules.end - toMinutes(check_out)) : 0;
    const judged = check_in && !overtime && !['ABSENT', 'HOLIDAY'].includes(safeStatus);
    const lateFromPolicy = judged ? Math.max(0, toMinutes(check_in) - rules.start) : 0;
    const computedDeduction = !judged && !earlyMin ? 0 : Math.min(1, tierDays(lateFromPolicy, rules.tiers) + (rules.earlyTiered ? tierDays(earlyMin, rules.tiers) : 0));
    const charged = manualDayDeduction({ status: overtime ? 'OVERTIME' : safeStatus, typed: manualDeduction, computed: computedDeduction });
    if (charged.error) return res.status(400).json({ error: charged.error });
    const deductionDays = charged.days;
    const overtimeDays = overtime ? (overtimeTyped ?? rules.weekendOvertimeDays) : null;
    await conn.beginTransaction();
    transactionStarted = true;
    const [[ownedStaff]] = await conn.query(
      'SELECT id FROM staff WHERE tenant_id=? AND id=? AND deleted_at IS NULL LIMIT 1',
      [req.tenantId, staff_id]
    );
    if (!ownedStaff) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Staff record not found' });
    }
    const [[existing]] = await conn.query(
      'SELECT leave_id, permit_used FROM attendance_logs WHERE tenant_id=? AND staff_id=? AND date=? LIMIT 1 FOR UPDATE',
      [req.tenantId, staff_id, date]
    );
    if (fromBalance) {
      const entitlement = Number((await getEffectiveHrPolicy(conn, req.tenantId, date)).annual_leave_days);
      const balance = await leaveBalanceOf(conn, { tenantId: req.tenantId, staffId: staff_id, year: Number(date.slice(0, 4)), entitlement });
      // The day being re-saved is already inside `used`.
      const available = balance.remaining + (existing?.permit_used === 'leave_balance' ? 1 : 0);
      if (available < 1) {
        await conn.rollback();
        transactionStarted = false;
        return res.status(409).json({ error: `رصيد الإجازات خلص: استُخدم ${balance.used} من ${balance.entitlement} يوم السنة دي`, code: 'LEAVE_BALANCE_EMPTY' });
      }
    }
    if (existing?.leave_id) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({
        error: 'لا يمكن تعديل يوم مرتبط بإجازة معتمدة؛ ألغِ الإجازة من مسار الإجازات أولًا',
        code: 'LEAVE_ATTENDANCE_LOCKED',
      });
    }
    await conn.query(
      `INSERT INTO attendance_logs (id, tenant_id, staff_id, date, check_in, check_out, total_hours, late_minutes, early_leave_minutes, deduction_days, permit_used, review_flag, status, notes, source, overtime_days)
       VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'MANUAL_ENTRY', ?)
       ON DUPLICATE KEY UPDATE check_in=VALUES(check_in), check_out=VALUES(check_out),
         total_hours=VALUES(total_hours), late_minutes=VALUES(late_minutes), early_leave_minutes=VALUES(early_leave_minutes),
         deduction_days=VALUES(deduction_days), permit_used=VALUES(permit_used), review_flag=NULL,
         status=VALUES(status), notes=VALUES(notes), source='MANUAL_ENTRY', overtime_days=VALUES(overtime_days)`,
      [req.tenantId, staff_id, date, check_in||null, check_out||null, totalHours, overtime ? 0 : lateMin, earlyMin, deductionDays, permit, safeStatus, notes||null, overtimeDays]
    );
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// Staff self check-in and check-out (/api/me/hr/attendance/*) were removed on
// 8 Oct 2026 (LOW-19 of the 7 Oct audit): no screen called them, production
// never received a call, and they let an employee mark themselves present —
// and on time, for payroll — from anywhere. Attendance comes from the
// fingerprint device import and the HR screen.

// GET /api/admin/hr/kpi/:staffId — KPI summary for a staff member
router.get('/api/admin/hr/kpi/:staffId', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const { staffId } = req.params;
    const { month, year } = req.query;
    const range = reportMonth(month, year);
    if (!range) return res.status(400).json({ error: 'month and year are invalid' });
    const { start, end } = range;

    // Auto-calculate actuals from CRM
    const [[actuals]] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND assigned_sales_id=? AND created_at>=? AND created_at<?) AS leads_assigned,
        (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND assigned_sales_id=? AND status IN ${CONVERTED_SQL} AND updated_at>=? AND updated_at<?) AS leads_converted,
        (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND assigned_sales_id=? AND status='contacted' AND updated_at>=? AND updated_at<?) AS leads_contacted,
        (SELECT COALESCE(SUM(amount_egp),0) FROM payments WHERE tenant_id=? AND staff_id=? AND status='paid' AND date>=? AND date<? AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS revenue_generated,
        (SELECT COUNT(*) FROM payments WHERE tenant_id=? AND staff_id=? AND status='paid' AND date>=? AND date<? AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS sales_count,
        (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND assigned_sales_id=? AND created_at>=? AND created_at<?) AS subscribers_enrolled
    `, Array.from({ length: 6 }, () => [req.tenantId, staffId, start, end]).flat());

    // KPI targets
    const [targets] = await pool.query(
      `SELECT id, staff_id, metric, target_value, period, from_date, to_date, notes, set_by, created_at
       FROM kpi_targets WHERE staff_id=? AND tenant_id=? AND from_date <= ? AND to_date >= ?`,
      [staffId, req.tenantId, start, start]
    );

    // Historical (last 6 months)
    const [history] = await pool.query(`
      SELECT MONTH(date) AS month, YEAR(date) AS year,
             COUNT(*) AS sales_count, SUM(amount_egp) AS revenue
      FROM payments
      WHERE staff_id=? AND tenant_id=? AND status='paid' AND date >= DATE_SUB(${sqlCairoToday()}, INTERVAL 6 MONTH) AND deleted_at IS NULL AND ${repMoneySql('payments')}
      GROUP BY YEAR(date), MONTH(date) ORDER BY YEAR(date) DESC, MONTH(date) DESC
    `, [staffId, req.tenantId]);

    // Customer-service performance for this agent (interconnects CS ↔ HR): how
    // many tickets they handled, resolution rate, first-response speed + SLA.
    const [[row]] = await pool.query(`
        SELECT COUNT(*) AS tickets_assigned,
               SUM(status IN ('resolved','closed')) AS tickets_resolved,
               AVG(CASE WHEN first_response_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, created_at, first_response_at) END) AS avg_first_response_min,
               SUM(first_response_at IS NOT NULL) AS responded,
               SUM(first_response_at IS NOT NULL AND (sla_due_at IS NULL OR first_response_at <= sla_due_at)) AS sla_met
          FROM support_tickets
         WHERE tenant_id=? AND assigned_to=? AND created_at>=? AND created_at<?`,
      [req.tenantId, staffId, start, end]);
    const cs = {
      tickets_assigned: Number(row.tickets_assigned || 0),
      tickets_resolved: Number(row.tickets_resolved || 0),
      avg_first_response_min: row.avg_first_response_min != null ? Math.round(row.avg_first_response_min) : null,
      sla_compliance: row.responded ? Math.round((row.sla_met / row.responded) * 100) : null,
    };

    res.json({ actuals, targets, history, cs });
  } catch (e) { hrError(res, e); }
});

// ══════════════════════════════════════════════════════════════════════════════
// HR — PAYROLL
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/admin/hr/payroll — list payroll runs
module.exports = router;
