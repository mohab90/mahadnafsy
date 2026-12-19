'use strict';
const { leaveBalanceOf } = require('../../lib/leaveBalance');
const { staffContactProblem } = require('../../lib/staffContact');
const { departmentOf } = require('../../lib/staffDepartment');
const { syncStaffName } = require('../../lib/staffNameCopies');
const { isSelfMutation } = require('../../lib/hrSelfMutation');
const { privilegedAccountRefusal, roleChangeRefusal } = require('../../lib/privilegedAccountGuard');
const { CONVERTED_SQL } = require('../../lib/leadStatuses');
const { Router } = require('express');
const router = Router();
const { hrError, requirePermission, requireAnyPermission, logger, pool, getStaffIdByEmail, tryJson, requireAuth, requireAdmin, requireAdminOrStaff, createNotification, uuidv4, postJournalEntry, toEgp, getFxToEgp, logFinancialAudit, _resolveStaffByUser } = require('./_shared');
const { getEffectiveHrPolicy } = require('../../lib/hrPolicy');
const { PERMISSIONS, RETIRED_PERMISSIONS, ROLES, normalizeDataScope } = require('../../constants/permissions');
const { isKnownDenial } = require('../../constants/finePermissions');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { requireHr, staffReachSql, seesHrPay } = require('../../lib/branchHr');
const { sqlCairoToday, cairoYearMonth } = require('../../lib/dates');
const { repMoneySql } = require('../../lib/repRevenue');


// GET /api/admin/hr/employees — list all employees with HR info
// A branch manager sees their branch's staff (lib/branchHr.js).
router.get('/api/admin/hr/employees', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireHr('view'), async (req, res) => {
  try {
    const reach = staffReachSql(req.hrReach, 's');
    // A branch manager reaches their branch's people, not their pay (same rule as the month sheet): the commission rate goes only to the administration and the HR manager (seesHrPay).
    const seesPay = Boolean(req.hrReach?.all) && seesHrPay(req);
    const [employees] = await pool.query(`
      SELECT s.id, s.name, s.email, s.phone, s.role, s.image, s.is_active,
             s.department_id, s.manager_id, s.employment_type, s.hire_date,
             ${seesPay ? 's.commission_rate' : 'NULL AS commission_rate'}, s.joined_at,
             d.name AS department_name,
             m.name AS manager_name
      FROM staff s
      LEFT JOIN hr_departments d ON d.id = s.department_id AND d.tenant_id=s.tenant_id
      LEFT JOIN staff m ON m.id = s.manager_id AND m.tenant_id=s.tenant_id
      WHERE s.tenant_id=? AND s.deleted_at IS NULL${reach.sql}
      ORDER BY s.name ASC
    `, [req.tenantId, ...reach.params]);
    // A department HR named, else the one the job says (lib/staffDepartment.js) — never empty (9 Dec 2026: all 29 active staff had none on live).
    res.json(employees.map(row => ({ ...row, department_name: departmentOf({ departmentName: row.department_name, role: row.role }) })));
  } catch (e) { hrError(res, e); }
});

// GET /api/admin/hr/employees/:id — full employee profile
router.get('/api/admin/hr/employees/:id', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const { id } = req.params;
    // Basic staff info
    const [[staff]] = await pool.query(`
      SELECT s.id,s.name,s.email,s.phone,s.role,s.image,s.specialization,s.joined_at,
             s.is_active,s.notes,s.commission_rate,s.created_at,s.monthly_target,
             s.monthly_target_type,s.monthly_leads_target,s.monthly_bonus,
             s.department_id,s.manager_id,s.employment_type,s.hire_date,s.birth_date,
             s.bank_name,s.national_id,s.address,s.hr_notes,s.termination_date,
             d.name AS department_name,m.name AS manager_name
      FROM staff s
      LEFT JOIN hr_departments d ON d.id = s.department_id AND d.tenant_id=s.tenant_id
      LEFT JOIN staff m ON m.id = s.manager_id AND m.tenant_id=s.tenant_id
      WHERE s.id=? AND s.tenant_id=? AND s.deleted_at IS NULL LIMIT 1
    `, [id, req.tenantId]);
    if (!staff) return res.status(404).json({ error: 'Employee not found' });
    staff.department_name = departmentOf({ departmentName: staff.department_name, role: staff.role });

    // Current salary structure
    const [[salary]] = await pool.query(`
      SELECT id, staff_id, base_salary, housing_allowance, transport_allowance, food_allowance, other_fixed,
             deduction_social_insurance, deduction_tax, is_insured,
             other_allowances_json, currency, effective_from, effective_to, created_by, created_at
      FROM salary_structures
      WHERE staff_id=? AND tenant_id=? AND status='APPROVED'
        AND effective_from<=${sqlCairoToday()} AND (effective_to IS NULL OR effective_to >= ${sqlCairoToday()})
      ORDER BY effective_from DESC LIMIT 1
    `, [id, req.tenantId]);

    // Commission this month from crm_commissions
    // The Cairo month: the server's (UTC) one is still last month for the
    // first two or three hours of the 1st.
    const { month: curMonth, year: curYear } = cairoYearMonth();
    // Half-open month window [monthStart, nextMonthStart) for the leads/payments
    // KPI subqueries below. MONTH(col)=? AND YEAR(col)=? can't use an index and
    // those two tables grow without bound, unlike the staff-sized HR tables.
    const pad2 = (n) => String(n).padStart(2, '0');
    const monthStart = `${curYear}-${pad2(curMonth)}-01`;
    const nextMonthStart = curMonth === 12 ? `${curYear + 1}-01-01` : `${curYear}-${pad2(curMonth + 1)}-01`;
    const [[commThisMonth]] = await pool.query(`
      SELECT COALESCE(SUM(commission_amount),0) AS total, COUNT(*) AS count
      FROM crm_commissions
      WHERE staff_id=? AND tenant_id=? AND month=? AND year=? AND status != 'CANCELLED'
    `, [id, req.tenantId, curMonth, curYear]);

    // Fallback: calculate commission from payments if crm_commissions is empty
    // Uses commission_rules percentage when staff commission_rate=0
    let commissionFallback = null;
    if (!commThisMonth || commThisMonth.count === 0) {
      // Get effective commission rate: prefer commission_rules, fallback to staff.commission_rate
      const [[activeRule]] = await pool.query(`
        SELECT cr.percentage_value
        FROM commission_rules cr
        WHERE cr.tenant_id=? AND cr.is_active = 1
          AND (cr.staff_id = ? OR (cr.staff_id IS NULL AND JSON_CONTAINS(cr.apply_to_roles, JSON_QUOTE(
            (SELECT role FROM staff WHERE id=? AND tenant_id=? LIMIT 1)
          ))))
          AND cr.calc_type = 'PERCENTAGE'
          AND (cr.effective_to IS NULL OR cr.effective_to >= ${sqlCairoToday()})
          AND cr.effective_from <= ${sqlCairoToday()}
        ORDER BY cr.staff_id DESC, cr.priority ASC
        LIMIT 1
      `, [req.tenantId, id, id, req.tenantId]);
      const effectiveRate = activeRule?.percentage_value || null;

      const [[fb]] = await pool.query(`
        SELECT COALESCE(SUM(p.amount_egp * COALESCE(?, COALESCE(s.commission_rate,0)) / 100), 0) AS total,
               COUNT(*) AS count
        FROM payments p
        JOIN staff s ON s.id=p.staff_id AND s.tenant_id=p.tenant_id
        WHERE p.staff_id = ?
          AND p.tenant_id = ?
          AND p.status = 'paid'
          AND p.date >= ? AND p.date < ? AND p.deleted_at IS NULL AND ${repMoneySql('p')}
      `, [effectiveRate, id, req.tenantId, monthStart, nextMonthStart]);
      commissionFallback = fb ? { ...fb, usedRate: effectiveRate } : fb;
    }

    // All commission history (last 6 months) from payments
    // Uses effective commission_rate from staff or commission_rules
    const [[ruleForHistory]] = await pool.query(`
      SELECT percentage_value FROM commission_rules
      WHERE tenant_id=? AND is_active=1 AND calc_type='PERCENTAGE'
        AND (staff_id=? OR staff_id IS NULL)
        AND (effective_to IS NULL OR effective_to >= ${sqlCairoToday()})
      ORDER BY staff_id DESC LIMIT 1
    `, [req.tenantId, id]);
    const histRate = ruleForHistory?.percentage_value || null;
    const [commHistory] = await pool.query(`
      SELECT MONTH(p.date) AS month, YEAR(p.date) AS year,
             SUM(p.amount_egp) AS total_sales,
             SUM(p.amount_egp * COALESCE(?, COALESCE(s.commission_rate,0)) / 100) AS commission,
             COUNT(*) AS sales_count
      FROM payments p
      JOIN staff s ON s.id=p.staff_id AND s.tenant_id=p.tenant_id
      WHERE p.staff_id=? AND p.tenant_id=? AND p.status='paid' AND p.date >= DATE_SUB(${sqlCairoToday()}, INTERVAL 6 MONTH) AND p.deleted_at IS NULL AND ${repMoneySql('p')}
      GROUP BY YEAR(p.date), MONTH(p.date)
      ORDER BY YEAR(p.date) DESC, MONTH(p.date) DESC
    `, [histRate, id, req.tenantId]);

    // Attendance this month
    const [[attendance]] = await pool.query(`
      SELECT
        COUNT(CASE WHEN status IN ('PRESENT','LATE','REMOTE') THEN 1 END) AS present_days,
        COUNT(CASE WHEN status = 'ABSENT' THEN 1 END) AS absent_days,
        COUNT(CASE WHEN status = 'LATE' THEN 1 END) AS late_days,
        COUNT(CASE WHEN status = 'HALF_DAY' THEN 1 END) AS half_days,
        COALESCE(SUM(late_minutes),0) AS total_late_minutes
      FROM attendance_logs
      WHERE staff_id=? AND tenant_id=? AND MONTH(date)=? AND YEAR(date)=?
    `, [id, req.tenantId, curMonth, curYear]);

    // The leave balance, as the employee's own page and the approval read it (lib/leaveBalance.js): the free days and the absences taken from the balance count too.
    const policy = await getEffectiveHrPolicy(pool, req.tenantId);
    const balance = await leaveBalanceOf(pool, { tenantId: req.tenantId, staffId: id, year: curYear, entitlement: Number(policy.annual_leave_days) || 21 });

    // All leaves (last 20)
    const [leaveHistory] = await pool.query(`
      SELECT l.*, a.name AS approved_by_name
      FROM leaves l
      LEFT JOIN staff a ON a.id=l.approved_by AND a.tenant_id=l.tenant_id
      WHERE l.staff_id=? AND l.tenant_id=?
      ORDER BY l.created_at DESC LIMIT 20
    `, [id, req.tenantId]);

    // Pending leaves (for HR approval view)
    const [pendingLeaves] = await pool.query(`
      SELECT l.*, s.name AS staff_name, s.role, s.image
      FROM leaves l
      JOIN staff s ON s.id=l.staff_id AND s.tenant_id=l.tenant_id
      WHERE l.status='PENDING' AND l.tenant_id=?
      ORDER BY l.created_at ASC
    `, [req.tenantId]);

    // KPI this month: leads handled, converted, revenue
    const [[kpi]] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND assigned_sales_id=? AND created_at >= ? AND created_at < ?) AS leads_assigned,
        (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND assigned_sales_id=? AND status IN ${CONVERTED_SQL} AND updated_at >= ? AND updated_at < ?) AS leads_converted,
        (SELECT COALESCE(SUM(amount_egp),0) FROM payments WHERE tenant_id=? AND staff_id=? AND status='paid' AND date >= ? AND date < ? AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS revenue_generated
    `, [req.tenantId, id, monthStart, nextMonthStart, req.tenantId, id, monthStart, nextMonthStart, req.tenantId, id, monthStart, nextMonthStart]);

    // The pay in the file — salary, bank, commission, bonus — is the administration's and the HR manager's (lib/branchHr.js seesHrPay).
    const pay = seesHrPay(req);
    res.json({
      staff: pay ? staff : { ...staff, commission_rate: null, monthly_bonus: null, bank_name: null },
      salary: pay ? salary || null : null,
      commission: pay ? {
        thisMonth: commThisMonth?.count > 0 ? commThisMonth : commissionFallback,
        history: commHistory,
      } : { thisMonth: null, history: [] },
      paySeen: pay,
      attendance: attendance || {},
      leaveBalance: {
        annualEntitlement: balance.entitlement,
        usedDays: balance.used,
        remaining: balance.remaining,
      },
      leaveHistory,
      pendingLeaves,
      kpi: kpi || {},
    });
  } catch (e) { hrError(res, e); }
});

// PUT /api/admin/hr/employees/:id — update employee HR info
router.put('/api/admin/hr/employees/:id', requireAuth, requireAdminOrStaff, requirePermission('edit_staff_file'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { id } = req.params;
    await conn.beginTransaction();
    transactionStarted = true;
    const [[current]] = await conn.query(
      `SELECT id,name,email,phone,role,is_active,bank_name,national_id FROM staff
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [id, req.tenantId]
    );
    if (!current) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Employee not found' });
    }
    // Self-mutation guard. `permissions`/`data_scope` belong here for the same
    // reason compensation does: they are the two fields whose whole purpose is
    // to limit what this person can reach, so nobody edits their own.
    const protectedCompensation = [
      'commission_rate', 'monthly_target', 'monthly_target_type', 'monthly_bonus', 'is_active',
      'permissions', 'permissions_json', 'data_scope', 'dataScope',
    ];
    if (isSelfMutation(req, id) && protectedCompensation.some(key => req.body[key] !== undefined)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يجوز تعديل بياناتك التعويضية أو حالة حسابك بنفسك', code: 'HR_SELF_MUTATION' });
    }
    if (req.body.is_active !== undefined && Number(req.body.is_active) !== Number(current.is_active)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({
        error: 'تعطيل الموظف يجب أن يتم من مسار إنهاء الخدمة لضمان نقل العمل وإلغاء الحساب',
        code: 'USE_OFFBOARDING_WORKFLOW',
      });
    }
    const allowed = [
      'name','email','phone','image','specialization','joined_at','notes',
      'department_id','manager_id','employment_type','hire_date','birth_date','bank_name',
      'national_id','address','hr_notes','commission_rate','monthly_target',
      'monthly_target_type','monthly_bonus',
    ];
    if (req.isSuperAdmin && req.body.role !== undefined) allowed.push('role');
    const updates = {};
    for (const k of allowed) { if (req.body[k] !== undefined) updates[k] = req.body[k] ?? null; }
    // Who may change the role and the sign-in email of an administrator, or their own role (12 Dec 2026 QA, item 12): lib/privilegedAccountGuard.js.
    // An administrator's bank and national id are the owner's to change: HR could rewrite where an administrator's pay goes (QA 20).
    // Same guard as the role and the sign-in email. The phone is contact only (it signs no one in), so it stays HR's.
    const sensitiveChanges = ['bank_name', 'national_id'].some(key => updates[key] !== undefined && String(updates[key] ?? '') !== String(current[key] ?? ''));
    const sensitiveRefusal = sensitiveChanges ? privilegedAccountRefusal(req, current) : null;
    if (sensitiveRefusal) {
      await conn.rollback(); transactionStarted = false;
      return res.status(sensitiveRefusal.status).json(sensitiveRefusal.body);
    }
    const emailChanges = updates.email !== undefined && String(updates.email || '').trim().toLowerCase() !== String(current.email || '').trim().toLowerCase();
    const accessRefusal = roleChangeRefusal(req, { targetStaffId: id, fromRole: current.role, toRole: updates.role })
      || ((emailChanges || (updates.role !== undefined && String(updates.role || '').toLowerCase() !== String(current.role || '').toLowerCase())) ? privilegedAccountRefusal(req, current) : null);
    if (accessRefusal) {
      await conn.rollback(); transactionStarted = false;
      return res.status(accessRefusal.status).json(accessRefusal.body);
    }
    // The email is the account's sign-in and where its password reset goes: changing it hands the account to whoever owns the new address. Only the administration does
    // it (code review, 6 Dec 2026: HR could move the administration's own email).
    if (updates.email !== undefined && String(updates.email || '').trim().toLowerCase() !== String(current.email || '').trim().toLowerCase() && !req.isSuperAdmin) {
      await conn.rollback(); transactionStarted = false;
      return res.status(403).json({ error: 'تغيير إيميل الدخول للإدارة بس', code: 'EMAIL_CHANGE_ADMIN_ONLY' });
    }

    // A phone no one can be reached on («23456») or a placeholder address, refused when it is typed (lib/staffContact.js).
    const badContact = staffContactProblem({ phone: updates.phone, email: updates.email }, current);
    if (badContact) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json(badContact);
    }

    // Access control fields. The staff-profile page has shown a full permission
    // grid and a data-scope picker for a while, but neither was in `allowed`, so
    // every tick the admin made was silently dropped on save and the account
    // kept running on its role defaults — which is exactly why staff accounts
    // showed sections nobody had granted them. Super-admin only: granting
    // permissions is an authority change, not an HR data edit.
    // Sending these without the authority to set them used to be ignored in
    // silence: the save returned 200, the page reloaded, and the grid the admin
    // had just ticked came back exactly as it was — indistinguishable from a
    // save that never happened. Refuse loudly instead, so the reason is on
    // screen rather than inferred.
    const sentAccessFields = ['permissions', 'permissions_json', 'data_scope', 'dataScope']
      .some(key => req.body[key] !== undefined);
    if (sentAccessFields && !req.isSuperAdmin) {
      await conn.rollback(); transactionStarted = false;
      return res.status(403).json({
        error: 'تعديل الصلاحيات ونطاق البيانات متاح لمدير النظام فقط',
        code: 'PERMISSIONS_REQUIRE_SUPERADMIN',
      });
    }
    // An administrator's or manager's permissions and data scope are the owner's to change, like their role (review, 17 Dec 2026: a MANAGER
    // passes isSuperAdmin and could rewrite another manager's grid).
    const accessFieldsRefusal = sentAccessFields ? privilegedAccountRefusal(req, current) : null;
    if (accessFieldsRefusal) {
      await conn.rollback(); transactionStarted = false;
      return res.status(accessFieldsRefusal.status).json(accessFieldsRefusal.body);
    }

    if (req.isSuperAdmin) {
      const rawPerms = req.body.permissions !== undefined ? req.body.permissions : req.body.permissions_json;
      if (rawPerms !== undefined) {
        const list = Array.isArray(rawPerms) ? rawPerms : tryJson(rawPerms, null);
        if (!Array.isArray(list)) {
          await conn.rollback(); transactionStarted = false;
          return res.status(400).json({ error: 'permissions must be an array' });
        }
        const known = new Set(Object.values(PERMISSIONS));
        // A key the system no longer has (retired) is dropped, not refused: the grid sends back everything stored, and one stale name blocked every save.
        const retired = new Set(RETIRED_PERMISSIONS);
        const kept = list.map(String).filter(p => !retired.has(p));
        const unknown = kept.filter(p => !known.has(p) && !isKnownDenial(p));
        if (unknown.length) {
          await conn.rollback(); transactionStarted = false;
          return res.status(400).json({ error: `صلاحيات غير معروفة: ${unknown.join(', ')}`, code: 'PERMISSIONS_UNKNOWN' });
        }
        // An emptied grid is stored as '[]' and means none. NULL is reserved for
        // "this request did not mention permissions", which is the case that
        // never reaches here. Storing NULL for an empty grid is how revoking
        // everything used to come back as the role's own list.
        updates.permissions_json = JSON.stringify([...new Set(kept)]);
      }
      const rawScope = req.body.data_scope !== undefined ? req.body.data_scope : req.body.dataScope;
      if (rawScope !== undefined) updates.data_scope = normalizeDataScope(rawScope);
      // A new job with no permissions chosen for it takes the new job's own (NULL: the role's list, lib/permissions). The old job's list stayed on the
      // account, so a sales rep moved to reception still recorded and approved payments. Permissions sent with the change are kept as sent.
      const roleMoves = updates.role !== undefined && String(updates.role || '').toLowerCase() !== String(current.role || '').toLowerCase();
      if (roleMoves && rawPerms === undefined) updates.permissions_json = null;
    }
    if (!Object.keys(updates).length) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'Nothing to update' });
    }
    if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(updates.email))) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'Invalid employee email' });
    }
    if (updates.email) updates.email = String(updates.email).trim().toLowerCase();
    if (updates.role) {
      // Every job the permission table knows (constants/permissions.js ROLES = staff.role's ENUM); a list of its own here missed «سيلز وتحصيل» and «مسئول تسويق».
      const roles = new Set(Object.values(ROLES).map(role => role.toUpperCase()));
      updates.role = String(updates.role).toUpperCase();
      if (!roles.has(updates.role)) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'Invalid staff role' });
      }
    }
    if (updates.employment_type) {
      updates.employment_type = String(updates.employment_type).toUpperCase();
      if (!['FULL_TIME','PART_TIME','CONTRACT','FREELANCE'].includes(updates.employment_type)) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'Invalid employment type' });
      }
    }
    if (updates.monthly_target_type && !['egp', 'clients', 'bookings'].includes(updates.monthly_target_type)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'Invalid target type' });
    }
    for (const key of ['commission_rate', 'monthly_target', 'monthly_bonus']) {
      if (updates[key] !== undefined && (!Number.isFinite(Number(updates[key])) || Number(updates[key]) < 0)) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: `Invalid ${key}` });
      }
    }
    if (updates.commission_rate !== undefined && Number(updates.commission_rate) > 100) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'commission_rate cannot exceed 100' });
    }
    if (updates.department_id) {
      const [[department]] = await conn.query(
        'SELECT id FROM hr_departments WHERE tenant_id=? AND id=? AND is_active=1 LIMIT 1',
        [req.tenantId, updates.department_id]
      );
      if (!department) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'Department does not belong to tenant or is inactive' });
      }
    }
    if (updates.manager_id) {
      if (String(updates.manager_id) === String(id)) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'Employee cannot manage themselves' });
      }
      const [[manager]] = await conn.query(
        'SELECT id FROM staff WHERE tenant_id=? AND id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1',
        [req.tenantId, updates.manager_id]
      );
      if (!manager) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'Manager does not belong to tenant or is inactive' });
      }
    }
    const setClauses = Object.keys(updates).map(k => `\`${k}\` = ?`).join(', ');
    const vals = [...Object.values(updates), id, req.tenantId];
    await conn.query(`UPDATE staff SET ${setClauses} WHERE id=? AND tenant_id=? AND deleted_at IS NULL`, vals);
    if (updates.name && updates.name !== current.name) await syncStaffName(conn, { tenantId: req.tenantId, staffId: id, name: updates.name, before: current.name });
    if (updates.email && updates.email !== String(current.email || '').toLowerCase()) {
      await conn.query(
        `UPDATE users
            SET email=?,session_version=session_version+1,
                active_session_id=NULL,active_session_ip_hash=NULL
          WHERE tenant_id=? AND LOWER(TRIM(email))=?`,
        [updates.email, req.tenantId, String(current.email || '').toLowerCase()]
      );
    }
    await writeAuditEvent({
      action: 'hr.employee.updated',
      entityType: 'staff',
      entityId: id,
      severity: ['email','role','commission_rate','monthly_bonus','permissions_json','data_scope'].some(key => updates[key] !== undefined)
        ? 'critical'
        : 'warning',
      metadata: { fields: Object.keys(updates) },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    if (e?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email already belongs to another account' });
    logger.error('[hr/employees/update]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// GET /api/admin/hr/departments
router.get('/api/admin/hr/departments', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, name, branch, manager_id, description, is_active, created_at FROM hr_departments WHERE tenant_id=? AND is_active=1 ORDER BY name',
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// GET /api/admin/hr/leaves — all leaves for HR/manager (with filters)
module.exports = router;
