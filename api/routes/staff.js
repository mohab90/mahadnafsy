'use strict';

const express = require('express');
const { departmentOf } = require('../lib/staffDepartment');
const { staffContactProblem } = require('../lib/staffContact');
const router = express.Router();
const { syncStaffName } = require('../lib/staffNameCopies');
const logger = require('../lib/logger').child({ module: 'staff-route' });
const { sqlCairoToday } = require('../lib/dates');

const routeError = (res, error, message = 'route failed') => failRoute(res, error, message);

const { uuidv4 } = require('../lib/id');
const { pool } = require('../lib/db');
const { tryJson, EMAIL_RE, failRoute } = require('../lib/helpers');
const { requireAuth, requireAdmin, requireSuperAdmin, requireAdminOrStaff, requirePermission, holdsOwnerPowers, isOwnerAddress, isOwnerRequest } = require('../middleware/auth');
const { privilegedAccountRefusal } = require('../lib/privilegedAccountGuard');
const { writeAuditEvent } = require('../lib/auditTrail');
const { handBackWork } = require('../lib/followUpPool');

// The roles that can administer a tenant. Mirrors SUPER_ADMIN_ROLES in
// middleware/auth.js — the delete guard below has to know what an owner is in
// order to refuse removing the last one.
const SUPER_ADMIN_ROLES = ['admin', 'manager'];
const { hasPermission, isSalesJob, normalizeDataScope, resolveDataScope, resolvePermissions, DATA_SCOPE, PERMISSIONS } = require('../constants/permissions');
const { mapTherapist } = require('../lib/mappers');
const { consultationClock } = require('../lib/consultationRequests');
const { onConsultationCompleted } = require('../lib/consultationCompletion');
const { assertGrantable, heldByTarget, readRequestedPermissions, roleIsOwnersToGive, MONEY_ROLE_REFUSAL } = require('../lib/permissionGrant');
const { branchIdForBranch } = require('../lib/branches');
const { seesHrPay } = require('../lib/branchHr');

/**
 * The branch this reader is confined to, or null for the whole institute.
 *
 * A branch manager's clients, money, leads and orders are already filtered to
 * their branch by the routes that serve them. This list was not: it answered
 * every employee of every branch, and manage_staff let them rewrite any row.
 * One reading of the same data scope, so the staff screen agrees with the
 * rest of the panel.
 *
 * Who is "in the branch" is the scope, not only the branch column. The Dokki
 * receptionist was filed under «فرع آخر» while working nothing but Dokki, and
 * a manager who cannot see their own receptionist has the wrong list — so an
 * employee whose effective scope is this branch belongs to it whatever the
 * column says. `roles` are those whose default scope is this branch, which is
 * what a row with no scope of its own inherits.
 */
function staffBranchScope(req) {
  const scope = resolveDataScope(req.staffRecord, { isSuperAdmin: req.isSuperAdmin, fallback: 'all' });
  const value = String(scope || '');
  if (!value.startsWith('branch:')) return null;
  return {
    branchId: branchIdForBranch(value.slice('branch:'.length)),
    scope: value,
    roles: Object.entries(DATA_SCOPE)
      .filter(([, roleScope]) => roleScope === value)
      .map(([role]) => role),
  };
}

/** The reader's own row is theirs wherever it is filed. */
function inBranch(scope, row, selfId) {
  if (!scope || !row) return true;
  if (selfId && row.id === selfId) return true;
  if (row.branch_id === scope.branchId) return true;
  const own = normalizeDataScope(row.data_scope);
  return own ? own === scope.scope : scope.roles.includes(String(row.role || '').toLowerCase());
}

router.get('/api/staff/therapist-portal', requireAuth, requireAdminOrStaff, requirePermission('manage_consultations'), async (req, res) => {
  try {
    const staffId = req.staffRecord?.id;
    if (!staffId) return res.status(403).json({ error: 'حسابك مش مربوط بملف موظف — كلم الإدارة تربطه' });
    const [[therapist]] = await pool.query(
      `SELECT t.* FROM therapists t
        WHERE t.tenant_id=? AND t.staff_id=? AND t.is_active=1
        LIMIT 1`,
      [req.tenantId, staffId]
    );
    if (!therapist) return res.status(404).json({ error: 'No active therapist profile is linked to this account' });
    const [slots] = await pool.query(
      `SELECT id, therapist_id, day, start_time, end_time, timezone, label, meeting_link, is_active
         FROM therapist_slots WHERE therapist_id=? ORDER BY day, start_time`,
      [therapist.id]
    );
    therapist.slots = slots;
    const [consultations] = await pool.query(
      `SELECT id, client_name, client_email, client_phone, therapist_id, session_type,
              session_date, slot_id, timezone, status, notes, amount, currency,
              session_duration_minutes, meeting_link, created_at, source
         FROM consultations
        WHERE tenant_id=? AND therapist_id=? AND deleted_at IS NULL
        ORDER BY session_date DESC LIMIT 500`,
      [req.tenantId, therapist.id]
    );
    res.json({
      // The therapist's own portal — their own slots, their own links.
      therapist: mapTherapist(therapist, true),
      consultations: consultations.map(row => ({
        id: row.id,
        clientName: row.client_name,
        clientEmail: row.client_email || undefined,
        clientPhone: row.client_phone || undefined,
        therapistId: row.therapist_id,
        therapistName: therapist.name,
        sessionType: String(row.session_type || 'INDIVIDUAL').toLowerCase(),
        sessionDate: row.session_date,
        slotId: row.slot_id || undefined,
        timezone: row.timezone || undefined,
        status: String(row.status || 'PENDING').toLowerCase(),
        notes: row.notes || '',
        amount: row.amount === null ? undefined : Number(row.amount),
        currency: row.currency || undefined,
        sessionDurationMinutes: row.session_duration_minutes || undefined,
        meetingLink: row.meeting_link || undefined,
        createdAt: row.created_at,
        // site_express is the urgent «خلال 60 دقيقة» session; anything else has a day and an hour.
        source: row.source || undefined,
        sessionTime: consultationClock(row),
      })),
    });
  } catch (e) {
    routeError(res, e, 'therapist portal load failed');
  }
});

router.patch('/api/staff/therapist-portal/consultations/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_consultations'), async (req, res) => {
  try {
    const staffId = req.staffRecord?.id;
    if (!staffId) return res.status(403).json({ error: 'حسابك مش مربوط بملف موظف — كلم الإدارة تربطه' });
    const fields = [];
    const params = [];
    if (req.body?.status !== undefined) {
      const status = String(req.body.status).toUpperCase();
      if (!['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(status)) {
        return res.status(400).json({ error: 'Invalid consultation status' });
      }
      fields.push('c.status=?');
      params.push(status);
    }
    if (req.body?.notes !== undefined) {
      if (typeof req.body.notes !== 'string' || req.body.notes.length > 5000) {
        return res.status(400).json({ error: 'Notes must be at most 5000 characters' });
      }
      fields.push('c.notes=?');
      params.push(req.body.notes);
    }
    if (!fields.length) return res.status(400).json({ error: 'Nothing to update' });
    const [result] = await pool.query(
      `UPDATE consultations c
         JOIN therapists t ON t.id=c.therapist_id AND t.tenant_id=c.tenant_id
          SET ${fields.join(', ')}
        WHERE c.id=? AND c.tenant_id=? AND c.deleted_at IS NULL
          AND t.staff_id=? AND t.is_active=1`,
      [...params, req.params.id, req.tenantId, staffId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Assigned consultation not found' });
    if (String(req.body?.status || '').toUpperCase() === 'COMPLETED') await onConsultationCompleted(pool, { tenantId: req.tenantId, consultationId: req.params.id, actor: staffId });
    res.json({ ok: true });
  } catch (e) {
    routeError(res, e, 'therapist consultation update failed');
  }
});

// HR holds manage_staff and could not use it: this route demanded a super
// admin, so "أضف موظف" failed for the one role whose job it is. The
// permission now opens the door, and the two ways it could be abused are
// closed below — nobody may mint a role above their own, or grant a
// permission they do not themselves hold.
// requirePermission reads req.staffRecord and req.isSuperAdmin, and requireAuth
// sets neither — only the requireAdmin* family does. This route went straight
// from requireAuth to requirePermission, so it answered 403 "Staff record not
// found" to every caller including the owner, in about five milliseconds: adding
// an employee from the HR screen had never once worked. It was the only route of
// the 362 guarded this way that was missing it.
router.post('/api/admin/staff', requireAuth, requireAdminOrStaff, requirePermission('manage_staff'), async (req, res) => {
  try {
    const s = req.body;
    const id = s.id || uuidv4();
    const role = ((s.role || 'other').toUpperCase());

    // A staff row with no name or no email is not a record anyone can use: the
    // email is the login identity and the unique key, and a second row with a
    // blank one collides with the first.
    const name = String(s.name || '').trim();
    const email = String(s.email || '').trim().toLowerCase();
    if (!name) return res.status(400).json({ error: 'اسم الموظف مطلوب', code: 'NAME_REQUIRED' });
    if (!email) return res.status(400).json({ error: 'بريد الموظف مطلوب', code: 'EMAIL_REQUIRED' });
    // The sign-in code of the accounts that need one goes to this address, so an address that is not one leaves the employee locked out with nothing to say why
    // (report 32a4b5df, R-04): refused when it is typed, as the login made from it already is (routes/auth/staffAccounts.js).
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'البريد الإلكتروني مش مكتوب صح — اكتبه زي name@gmail.com، لأن كود الدخول بيتبعت عليه', code: 'EMAIL_INVALID' });

    // Privilege escalation guard. Without it, manage_staff would be the
    // right to create an ADMIN and take over the tenant.
    const PRIVILEGED_ROLES = ['ADMIN', 'MANAGER'];
    if ((!req.isSuperAdmin || !holdsOwnerPowers(req)) && PRIVILEGED_ROLES.includes(role)) {
      return res.status(403).json({ error: 'إنشاء حساب بصلاحية مدير أو أدمن يحتاج صلاحية المالك' });
    }
    const firebaseUid = s.firebaseUid || s.firebase_uid || null;
    // Normalise to a MySQL DATETIME literal — a raw ISO string ('...T...Z') is
    // rejected by DATETIME columns, which 500'd staff creation when no date was supplied.
    const joinedAt = String(s.joinedAt || s.joined_at || new Date().toISOString()).slice(0, 19).replace('T', ' ');
    const commissionRate = s.commissionRate || s.commission_rate || null;
    let isActive = s.is_active !== undefined ? s.is_active : (s.status === 'inactive' ? 0 : 1);
    // …and may not hand out a permission they were never given. This used
    // to test `Array.isArray(s.permissions)` while storing `s.permissions_json`,
    // so sending the list as a JSON string walked straight past it.
    // This route upserts: an existing id rewrites that row's role, permissions
    // and data scope. A non-owner may not rewrite a manager's row, and what the
    // employee already holds is not a new grant (see lib/permissionGrant.js).
    const [[existingStaff]] = await pool.query(
      'SELECT id, tenant_id, email, phone, role, permissions_json, data_scope, branch_id, is_active FROM staff WHERE id=? AND tenant_id=? LIMIT 1',
      [id, req.tenantId]);
    // A branch manager writes inside their branch. Rewriting another branch's
    // employee, or filing a new one under a branch that is not theirs, is the
    // same reach the list above stopped answering.
    const writeBranch = staffBranchScope(req);
    if (writeBranch) {
      // Whoever the list shows them, they may edit — the same rule, so a
      // manager never sees a colleague they cannot save. Their own row counts
      // wherever it is filed (inBranch), and a new employee may not be filed
      // under someone else's branch.
      if (existingStaff && !inBranch(writeBranch, existingStaff, req.staffRecord?.id)) {
        return res.status(403).json({
          error: 'الموظف ده مش في فرعك', code: 'OUTSIDE_YOUR_BRANCH',
        });
      }
      if (!existingStaff && s.branch_id && s.branch_id !== writeBranch.branchId) {
        return res.status(403).json({
          error: 'إضافة موظف في فرع تاني متاحة للإدارة فقط', code: 'OUTSIDE_YOUR_BRANCH',
        });
      }
    }
    // An administrator's own row is theirs to edit (their name, phone, photo); another administrator's is the owner's.
    // the owner's own file is the owner's alone, whoever holds the owner's powers
    if (existingStaff && isOwnerAddress(existingStaff.email) && !isOwnerRequest(req) && existingStaff.id !== req.staffRecord?.id) {
      return res.status(403).json({ error: 'ملف المالك للمالك بس', code: 'OWNER_FILE' });
    }
    if (existingStaff && (!req.isSuperAdmin || !holdsOwnerPowers(req)) && existingStaff.id !== req.staffRecord?.id
        && PRIVILEGED_ROLES.includes(String(existingStaff.role || '').toUpperCase())) {
      return res.status(403).json({
        error: 'تعديل حساب مدير يحتاج صلاحية المالك',
        code: 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT',
      });
    }
    // A job with money powers is the owner's to give, and so is the row of whoever holds one (7 Dec 2026 review, S2). The screen re-sends the
    // whole record, so the role guard looks at a role that changes; editing yourself is the self-edit rules' below.
    const ownerGives = req.isSuperAdmin && holdsOwnerPowers(req);
    const editsSelf = existingStaff && existingStaff.id === req.staffRecord?.id;
    if (!ownerGives && !editsSelf) {
      const roleChanges = !existingStaff || role !== String(existingStaff.role || 'other').toUpperCase();
      const givesMoneyRole = roleChanges && roleIsOwnersToGive(role, req.tenantId);
      const touchesMoneyRow = existingStaff && existingStaff.id !== req.staffRecord?.id && roleIsOwnersToGive(existingStaff.role, req.tenantId);
      if (givesMoneyRole || touchesMoneyRow) return res.status(403).json(MONEY_ROLE_REFUSAL);
    }
    // An account is switched on or off by the end-of-service workflow, or by the administration: saving the record «active» brought back an
    // employee whose service had ended, with their leads routing and a full month's pay (7 Dec 2026 review, S8 — the HR screen already refused it).
    // A record that does not say leaves the row as it is, never «active» by default.
    if (existingStaff && s.is_active === undefined && s.status === undefined) isActive = existingStaff.is_active;
    if (existingStaff && !req.isSuperAdmin && Number(isActive ? 1 : 0) !== Number(existingStaff.is_active ? 1 : 0)) {
      return res.status(409).json({
        error: 'تشغيل أو إيقاف حساب موظف بيتعمل من «إنهاء الخدمة» أو من الإدارة', code: 'USE_OFFBOARDING_WORKFLOW',
      });
    }
    // Nobody sets their own pay.
    //
    // This route writes commission_rate, monthly_bonus and the targets, and
    // manage_staff is what HR holds — so an account could open its own row,
    // raise its own commission and save. Everything else about themselves
    // (name, phone, photo) is theirs to edit; these four are the owner's.
    const OWN_PAY_FIELDS = ['commissionRate', 'commission_rate', 'monthlyBonus', 'monthly_bonus',
      'monthlyTarget', 'monthly_target', 'monthlyLeadsTarget', 'monthly_leads_target'];
    const editingSelf = Boolean(existingStaff && req.staffRecord?.id && existingStaff.id === req.staffRecord.id);
    if (editingSelf && !req.isSuperAdmin) {
      // …nor their own job or permissions (6 Dec 2026 review, S2: HR changed its own role to the accountant's and corrected payments with it). The
      // screen re-sends the whole record, so only a role that differs, or a permission list that differs from what the row holds, is a change.
      const roleChanged = s.role !== undefined && role !== String(existingStaff.role || 'other').toUpperCase();
      const askedPermissions = readRequestedPermissions(s);
      const storedPermissions = readRequestedPermissions({ permissions_json: existingStaff.permissions_json }) || [];
      const permissionsChanged = Array.isArray(askedPermissions)
        && [...new Set(askedPermissions)].sort().join(',') !== [...new Set(storedPermissions)].sort().join(',');
      if (roleChanged || (permissionsChanged && existingStaff.permissions_json != null)) {
        return res.status(403).json({ error: 'تغيير وظيفتك أو صلاحياتك انت شخصياً متاح للإدارة بس.', code: 'OWN_ROLE_REFUSED' });
      }
      const touched = OWN_PAY_FIELDS.filter(field => s[field] !== undefined && s[field] !== null && s[field] !== '');
      if (touched.length) {
        return res.status(403).json({
          error: 'تعديل العمولة أو المكافأة أو التارجت لحسابك الشخصي متاح للإدارة فقط.',
          code: 'OWN_PAY_REFUSED',
        });
      }
    }
    const grant = assertGrantable(req, s, {
      alreadyHeld: heldByTarget({ existingStaff, role: role.toLowerCase(), tenantId: req.tenantId }),
    });
    if (!grant.ok) return res.status(grant.status).json(grant.body);
    const permissionsJson = grant.permissionsJson;
    // Per-staff override for the role-keyed DATA_SCOPE. Anything the validator
    // does not recognise becomes NULL, i.e. "fall back to the role default" —
    // an unparsable value must never widen someone's reach.
    const dataScope = normalizeDataScope(s.dataScope ?? s.data_scope);
    // Data scope is access, the same as permissions: editing it on an existing
    // employee is owner-only in hr/employees.js. Setting one here is too,
    // unless it leaves the employee exactly where they already were.
    if (!req.isSuperAdmin && dataScope !== null
        && dataScope !== normalizeDataScope(existingStaff?.data_scope)) {
      return res.status(403).json({
        error: 'تعديل نطاق البيانات متاح لمدير النظام فقط',
        code: 'PERMISSIONS_REQUIRE_SUPERADMIN',
      });
    }
    // Sales-target / bonus fields (camelCase from frontend or snake_case direct).
    // `undefined` is coalesced to null so the field is cleared rather than left stale.
    const numOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
    const monthlyTarget      = numOrNull(s.monthlyTarget      ?? s.monthly_target);
    const monthlyTargetType  = s.monthlyTargetType ?? s.monthly_target_type ?? null;
    const monthlyLeadsTarget = numOrNull(s.monthlyLeadsTarget ?? s.monthly_leads_target);
    const monthlyBonus       = numOrNull(s.monthlyBonus       ?? s.monthly_bonus);

    // A phone no one can be reached on («23456») or a placeholder address, refused when it is typed (lib/staffContact.js).
    const badContact = staffContactProblem({ phone: s.phone, email }, existingStaff || null);
    if (badContact) return res.status(400).json(badContact);

    const [[foreignId]] = await pool.query(
      'SELECT tenant_id FROM staff WHERE id=? LIMIT 1', [id]
    );
    if (foreignId && foreignId.tenant_id !== req.tenantId) {
      return res.status(403).json({ error: 'Staff id belongs to another tenant' });
    }

    // Say which employee already holds this address, and whether they are
    // simply archived — in which case restoring them is what was meant, and
    // there is now a route for it.
    const [[emailOwner]] = await pool.query(
      `SELECT id, name, deleted_at FROM staff
        WHERE tenant_id=? AND id<>? AND LOWER(TRIM(email))=? LIMIT 1`,
      [req.tenantId, id, email]
    );
    if (emailOwner) {
      return res.status(409).json(emailOwner.deleted_at ? {
        error: `البريد ده مسجّل على ${emailOwner.name || 'موظف'} المحذوف — استعِد حسابه بدل إنشاء واحد جديد`,
        code: 'EMAIL_BELONGS_TO_DELETED_STAFF',
        staffId: emailOwner.id,
      } : {
        error: `البريد ده مستخدم بالفعل لـ ${emailOwner.name || 'موظف آخر'}`,
        code: 'EMAIL_TAKEN',
        staffId: emailOwner.id,
      });
    }

    // A request that does not mention permissions or the data scope leaves the saved ones as they are (COALESCE): the row is upserted, and a save from a screen that
    // knows nothing of the grid used to write NULL over it — «the grid went back to the role's» (23 Nov 2026).
    const [[named]] = existingStaff ? await pool.query('SELECT name FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [id, req.tenantId]) : [[]];
    await pool.query(
      `INSERT INTO staff (id, tenant_id, branch_id, firebase_uid, name, email, phone, role, image, specialization, joined_at, is_active, notes, commission_rate, permissions_json, data_scope, monthly_target, monthly_target_type, monthly_leads_target, monthly_bonus)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), phone=VALUES(phone), role=VALUES(role), image=VALUES(image), is_active=VALUES(is_active), notes=VALUES(notes), commission_rate=VALUES(commission_rate), permissions_json=COALESCE(VALUES(permissions_json), permissions_json), data_scope=COALESCE(VALUES(data_scope), data_scope), monthly_target=VALUES(monthly_target), monthly_target_type=VALUES(monthly_target_type), monthly_leads_target=VALUES(monthly_leads_target), monthly_bonus=VALUES(monthly_bonus)`,
      [id, req.tenantId, s.branch_id || writeBranch?.branchId || 'branch-other', firebaseUid, name, email, s.phone || '', role, s.image || null, s.specialization || null, joinedAt, isActive, s.notes || null, commissionRate, permissionsJson, dataScope, monthlyTarget, monthlyTargetType, monthlyLeadsTarget, monthlyBonus]
    );
    if (existingStaff) await syncStaffName(pool, { tenantId: req.tenantId, staffId: id, name, before: named?.name });
    // A rep moved out of sales leaves their leads behind: Yasmin Farid, sales in
    // April and collection since, still held 1,433 of them, in no list the desk
    // distributes from. They go back to «محلي جديد» — «اي ليد غير بتوع السيلز
    // خليه في محلي جديد».
    // The combined job still sells, so a rep moved to it keeps them (19 Dec 2026).
    if (isSalesJob(existingStaff?.role) && !isSalesJob(role)) {
      await pool.query(
        'UPDATE leads SET assigned_sales_id=NULL, assigned_sales_name=NULL WHERE tenant_id=? AND assigned_sales_id=?',
        [req.tenantId, id]);
    }
    // Saved as not active: the account is closed, and its open work goes to «داتا متابعة» as from the toggle (6 Dec 2026, the owner).
    let handedBack = null;
    if (existingStaff && Number(existingStaff.is_active) && !Number(isActive)) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        handedBack = await handBackWork(conn, { tenantId: req.tenantId, staff: { id, name, role, branch_id: existingStaff.branch_id }, actor: req.staffRecord?.name || req.user?.email || 'الإدارة' });
        await conn.commit();
      } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
    }
    res.json({ ok: true, id, handedBack });
  } catch (e) {
    // The check above catches the ordinary case; this is the race, and it must
    // still say what happened rather than reporting a server fault.
    if (e && e.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'البريد ده مستخدم بالفعل لموظف آخر', code: 'EMAIL_TAKEN' });
    }
    routeError(res, e);
  }
});

// This list is loaded broadly across the admin app for name lookups (assignee
// dropdowns etc.), so the route itself stays open to any authenticated staff —
// but sensitive fields (email/phone/notes/permissions/commission) require
// view_staff (HR-04/05). req.isAdmin was never actually set anywhere (only
// req.isSuperAdmin is), so this check was always false and hid these fields
// from real admins too.
router.get('/api/admin/staff', requireAuth, requireAdminOrStaff, requirePermission('view_staff'), async (req, res) => {
  try {
    const canViewSensitive = req.isSuperAdmin === true || hasPermission(req.staffRecord, PERMISSIONS.VIEW_STAFF);
    // The pay — salary, commission rate, bonus — is the administration's and the HR manager's, and each employee's own (7 Dec 2026; lib/branchHr.js seesHrPay).
    const allPay = seesHrPay(req);
    const seesPayOf = row => allPay || String(row.id) === String(req.staffRecord?.id || '');
    // A branch manager reads their own branch — everyone whose work is scoped
    // to it, and their own row, which is theirs wherever it sits.
    const branch = staffBranchScope(req);
    const [rows] = await pool.query(
      `SELECT s.id,s.firebase_uid,s.name,s.email,s.phone,s.role,s.is_active,s.is_test,s.image,
              s.specialization,s.joined_at,s.created_at,s.notes,s.commission_rate,s.permissions_json,s.data_scope,
              s.monthly_target,s.monthly_target_type,s.monthly_leads_target,s.monthly_bonus,
              s.national_id,s.address,s.hr_notes,s.department_id,d.name AS department_name,
              ss.base_salary
         FROM staff s
         LEFT JOIN hr_departments d ON d.id=s.department_id AND d.tenant_id=s.tenant_id
         LEFT JOIN salary_structures ss ON ss.id=(
           SELECT x.id FROM salary_structures x
            WHERE x.tenant_id=s.tenant_id AND x.staff_id=s.id AND x.status='APPROVED'
              AND x.effective_from<=${sqlCairoToday()} AND (x.effective_to IS NULL OR x.effective_to>=${sqlCairoToday()})
            ORDER BY x.effective_from DESC LIMIT 1
         )
        WHERE s.tenant_id=? AND s.deleted_at IS NULL
              ${branch ? `AND (s.branch_id = ? OR s.id=? OR s.data_scope = ?
                            OR (s.data_scope IS NULL AND LOWER(s.role) IN (${branch.roles.map(() => '?').join(',') || "''"})))` : ''}
        ORDER BY s.name ASC`,
      branch
        ? [req.tenantId, branch.branchId, req.staffRecord?.id || '', branch.scope, ...branch.roles]
        : [req.tenantId]
    );
    res.json(rows.map(r => ({
      id: r.id,
      name: r.name || '',
      email: canViewSensitive ? (r.email || '') : '',
      phone: canViewSensitive ? (r.phone || '') : '',
      role: (r.role || 'other').toLowerCase(),
      status: r.is_active ? 'active' : 'inactive',
      // A test account (migration 465): left out of routing, the executor lists and the staff reports.
      isTest: Number(r.is_test) === 1,
      image: r.image || null,
      specialization: r.specialization || null,
      joinedAt: r.joined_at || r.created_at || null,
      firebaseUid: canViewSensitive ? (r.firebase_uid || null) : null,
      commissionRate: seesPayOf(r) ? (r.commission_rate || null) : null,
      notes: canViewSensitive ? (r.notes || null) : null,
      salary: seesPayOf(r) ? Number(r.base_salary || 0) : undefined,
      monthlyTarget: canViewSensitive ? Number(r.monthly_target || 0) : undefined,
      monthlyTargetType: canViewSensitive ? (r.monthly_target_type || 'egp') : undefined,
      monthlyLeadsTarget: canViewSensitive ? Number(r.monthly_leads_target || 0) : undefined,
      monthlyBonus: seesPayOf(r) ? Number(r.monthly_bonus || 0) : undefined,
      nationalId: canViewSensitive ? (r.national_id || '') : undefined,
      address: canViewSensitive ? (r.address || '') : undefined,
      hrNotes: canViewSensitive ? (r.hr_notes || '') : undefined,
      departmentId: canViewSensitive ? (r.department_id || null) : undefined,
      department: canViewSensitive ? departmentOf({ departmentName: r.department_name, role: r.role }) : undefined,
      // null, not [], when the row carries no override: [] is now a real answer
      // meaning "none at all", and a screen that cannot tell the two apart sends
      // the empty one back and silently revokes the role's defaults.
      permissions: canViewSensitive ? (r.permissions_json ? tryJson(r.permissions_json, []) : null) : [],
      // What the account can do in fact — the override when there is one, else the job's own list ('*' for the whole of it) — so a reader of this list need not
      // know what `null` above stands for (report 32a4b5df, R-05).
      effectivePermissions: canViewSensitive ? resolvePermissions({ role: r.role, permissions_json: r.permissions_json, tenant_id: req.tenantId }) : [],
      dataScope: canViewSensitive ? (r.data_scope || '') : undefined,
    })));
  } catch (e) {
    routeError(res, e);
  }
});

router.get('/api/staff/me', requireAuth, async (req, res) => {
  try {
    const email = (req.user?.email || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'No email in token' });
    const [rows] = await pool.query(
      'SELECT id, firebase_uid, name, email, phone, role, is_active, image, specialization, joined_at, created_at, notes, commission_rate, permissions_json FROM staff WHERE tenant_id=? AND email = ? AND is_active = 1 LIMIT 1',
      [req.tenantId, email]
    );
    // A refusal, not an empty 200: a student asking for staff data is not
    // «staff with nothing to show».
    if (!rows.length) return res.status(403).json({ error: 'Not a staff member', code: 'NOT_STAFF' });
    const r = rows[0];
    res.json({
      id: r.id,
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      role: (r.role || 'other').toLowerCase(),
      status: r.is_active ? 'active' : 'inactive',
      image: r.image || null,
      specialization: r.specialization || null,
      joinedAt: r.joined_at || r.created_at || null,
      firebaseUid: r.firebase_uid || null,
      commissionRate: r.commission_rate || null,
      notes: r.notes || null,
      // null, not []. NULL in the column means "whatever the role grants"; an
      // empty list is an override meaning none. This sent [] for both, and this
      // is the only answer about themselves that an employee without view_staff
      // ever gets — so a new employee on their role's defaults signed in with
      // every permission refused and no screen open.
      permissions: r.permissions_json ? tryJson(r.permissions_json, []) : null,
    });
  } catch (e) {
    routeError(res, e);
  }
});

router.patch('/api/staff/me', requireAuth, async (req, res) => {
  try {
    const email = (req.user?.email || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'No email in token' });
    const { name, phone, image } = req.body || {};
    const fields = [];
    const vals = [];
    if (name !== undefined && typeof name === 'string') { fields.push('name = ?'); vals.push(name.slice(0, 120)); }
    if (phone !== undefined && typeof phone === 'string') { fields.push('phone = ?'); vals.push(phone.slice(0, 30)); }
    if (image !== undefined && (image === null || typeof image === 'string')) { fields.push('image = ?'); vals.push(image ? image.slice(0, 500) : null); }
    if (fields.length === 0) return res.status(400).json({ error: 'No updatable fields provided' });
    vals.push(req.tenantId, email);
    const [[mine]] = await pool.query('SELECT id, name FROM staff WHERE tenant_id=? AND email=? LIMIT 1', [req.tenantId, email]);
    const [result] = await pool.query(`UPDATE staff SET ${fields.join(', ')} WHERE tenant_id=? AND email = ?`, vals);
    if (!result.affectedRows) return res.status(404).json({ error: 'Staff not found' });
    if (typeof name === 'string') {
      await syncStaffName(pool, { tenantId: req.tenantId, staffId: mine?.id, name: name.slice(0, 120), before: mine?.name });
    }
    res.json({ ok: true });
  } catch (e) {
    routeError(res, e);
  }
});

router.delete('/api/admin/staff/:id', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const [[target]] = await pool.query(
      'SELECT id, name, email, role, is_active FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
      [req.params.id, req.tenantId]
    );
    if (!target) return res.status(404).json({ error: 'الموظف غير موجود', code: 'STAFF_NOT_FOUND' });
    const refusal = privilegedAccountRefusal(req, target);
    if (refusal) return res.status(refusal.status).json(refusal.body);

    // The screen already refuses this; the route has to as well, or a direct
    // call locks the caller out of their own tenant.
    if (req.staffRecord?.id && req.staffRecord.id === target.id) {
      return res.status(409).json({ error: 'لا يمكنك حذف حسابك الخاص', code: 'CANNOT_DELETE_SELF' });
    }

    // And the last owner standing cannot go either: with no admin or manager
    // left, nothing in this tenant can create one back.
    if (SUPER_ADMIN_ROLES.includes(String(target.role || '').toLowerCase())) {
      const [[owners]] = await pool.query(
        `SELECT COUNT(*) AS n FROM staff
           WHERE tenant_id=? AND deleted_at IS NULL AND is_active=1
             AND LOWER(role) IN (?, ?)`,
        [req.tenantId, SUPER_ADMIN_ROLES[0], SUPER_ADMIN_ROLES[1]]
      );
      if (Number(owners?.n || 0) <= 1) {
        return res.status(409).json({
          error: 'دا آخر حساب بصلاحية مدير — عيّن مدير تاني الأول',
          code: 'LAST_OWNER',
        });
      }
    }

    // Not while clients or open leads are filed on them: 334 clients were left on collection officers who had been deleted, and nobody followed them up
    // (6 Dec 2026 review, R1). Move them first (توزيع العملاء / الليدز), then delete.
    const terminal = require('../lib/leadStatuses').TERMINAL_LIST;
    const [[held]] = await pool.query(
      `SELECT (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_cs_id=? OR assigned_sales_id=?)) AS clients,
              (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND hidden=0 AND assigned_sales_id=? AND COALESCE(status,'') NOT IN (?)) AS leads`,
      [req.tenantId, target.id, target.id, req.tenantId, target.id, terminal]
    );
    if (Number(held?.clients) || Number(held?.leads)) {
      return res.status(409).json({
        error: `«${target.name}» عليه ${Number(held.clients)} عميل و${Number(held.leads)} ليد مفتوح — انقلهم لموظف تاني الأول وبعدين امسحه`,
        code: 'STAFF_HAS_CLIENTS', clients: Number(held.clients), leads: Number(held.leads),
      });
    }

    // deleted_at is what the list filters on. Setting is_active alone left the
    // person on screen, which is the whole complaint. is_active goes with it so
    // every reader that checks either one agrees.
    const [result] = await pool.query(
      'UPDATE staff SET is_active=0, deleted_at=NOW() WHERE id=? AND tenant_id=? AND deleted_at IS NULL',
      [req.params.id, req.tenantId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'الموظف غير موجود', code: 'STAFF_NOT_FOUND' });

    // The same closing as the end of offboarding (routes/hr/offboarding.js): a deleted therapist stayed on the site and open for consultations, and their
    // sign-in kept its sessions. The sign-in stays open only for a person who is also a client with a course of their own (one login serves both).
    const email = String(target.email || '').toLowerCase().trim();
    if (email) {
      const [[client]] = await pool.query(
        `SELECT s.id FROM subscribers s JOIN enrollments en ON en.subscriber_id=s.id AND en.tenant_id=s.tenant_id AND en.status='active'
          WHERE s.tenant_id=? AND s.deleted_at IS NULL AND LOWER(TRIM(s.email))=? LIMIT 1`,
        [req.tenantId, email]
      );
      await pool.query(
        `UPDATE users
            SET is_active=IF(?,1,0),session_version=session_version+1,
                active_session_id=NULL,active_session_ip_hash=NULL,
                active_session_started_at=NULL,active_session_last_seen_at=NULL
          WHERE tenant_id=? AND LOWER(TRIM(email))=?`,
        [client ? 1 : 0, req.tenantId, email]
      );
    }
    await pool.query(
      `UPDATE therapists
          SET is_active=0,is_consultation_enabled=0,featured=0,show_on_home=0,show_on_about=0
        WHERE tenant_id=? AND staff_id=?`,
      [req.tenantId, target.id]
    );

    await writeAuditEvent({
      action: 'staff.deleted', entityType: 'staff', entityId: target.id,
      tenantId: req.tenantId, actorEmail: req.user?.email || null,
      after: { name: target.name, email: target.email, role: target.role },
    }).catch(() => {});

    res.json({ ok: true });
  } catch (e) {
    routeError(res, e);
  }
});

// PUT /api/admin/staff/:id/restore — the other half of the promise
//
// The delete dialog says «سجله وتاريخه المالي يبقى محفوظًا، ويمكن إعادة تفعيله
// لاحقًا», and nothing implemented the second half: once removed there was no
// route and no screen that could bring anyone back.
router.put('/api/admin/staff/:id/restore', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const [[target]] = await pool.query(
      'SELECT id, name, email, role FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NOT NULL LIMIT 1',
      [req.params.id, req.tenantId]
    );
    if (!target) return res.status(404).json({ error: 'مفيش موظف محذوف بالمعرّف ده', code: 'STAFF_NOT_FOUND' });
    const refusal = privilegedAccountRefusal(req, target);
    if (refusal) return res.status(refusal.status).json(refusal.body);

    // The email is unique per tenant, so a live row may have taken it since.
    const [[clash]] = await pool.query(
      `SELECT id FROM staff
        WHERE tenant_id=? AND deleted_at IS NULL AND id<>?
          AND LOWER(TRIM(email))=LOWER(TRIM(?)) LIMIT 1`,
      [req.tenantId, target.id, target.email || '']
    );
    if (clash) {
      return res.status(409).json({
        error: 'فيه موظف نشط بنفس البريد — غيّر بريد أحدهما قبل الاستعادة',
        code: 'EMAIL_TAKEN',
      });
    }

    await pool.query(
      'UPDATE staff SET deleted_at=NULL, is_active=1 WHERE id=? AND tenant_id=?',
      [req.params.id, req.tenantId]
    );
    // Delete closed the sign-in; bringing the employee back opens it again. The therapist page stays hidden until someone shows it on purpose.
    if (String(target.email || '').trim()) {
      await pool.query(
        'UPDATE users SET is_active=1 WHERE tenant_id=? AND LOWER(TRIM(email))=?',
        [req.tenantId, String(target.email).toLowerCase().trim()]
      );
    }
    await writeAuditEvent({
      action: 'staff.restored', entityType: 'staff', entityId: target.id,
      tenantId: req.tenantId, actorEmail: req.user?.email || null,
      after: { name: target.name, email: target.email },
    }).catch(() => {});
    res.json({ ok: true, id: target.id });
  } catch (e) {
    routeError(res, e);
  }
});

module.exports = router;
