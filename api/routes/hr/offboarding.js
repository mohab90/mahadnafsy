'use strict';
const { TERMINAL_LIST } = require('../../lib/leadStatuses');
const { Router } = require('express');
const router = Router();
const {
  requirePermission, logger, pool, requireAuth, requireAdminOrStaff,
  uuidv4, invalidateIdentity,
  hrError,
} = require('./_shared');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { cairoToday, sqlCairoToday } = require('../../lib/dates');
const { handBackWork } = require('../../lib/followUpPool');
const { settleLeaver, settlementOf } = require('../../lib/finalSettlement');

// Two steps are what the approval itself does — the account closed, the clients, leads and tasks handed back (handBackWork) — so nobody ticks them by hand
// (7 Dec 2026 live test: «0/5 بعد 6 أيام»): they read done when the account is off / nothing is left on the name, and the approval closes them.
const AUTO_STEPS = { 'إلغاء صلاحيات الأنظمة والحسابات': 'account', 'تسليم المهام والملفات': 'handover' };
const DEFAULT_CHECKLIST = [
  { task: 'استلام العهدة والأصول', done: false },
  { task: 'إلغاء صلاحيات الأنظمة والحسابات', done: false, auto: 'account' },
  { task: 'المخالصة المالية النهائية', done: false },
  { task: 'مقابلة إنهاء الخدمة', done: false },
  { task: 'تسليم المهام والملفات', done: false, auto: 'handover' },
];
const autoOf = item => item?.auto || AUTO_STEPS[String(item?.task || '').trim()] || null;
/** The checklist as it stands: each self-closing step marked, and done when its work is (live) or the offboarding was approved. */
const withAutoSteps = (list, { accountOff = false, workLeft = 1, completed = false } = {}) => list.map(item => {
  const auto = autoOf(item);
  if (!auto) return item;
  const done = completed || item.done === true || (auto === 'account' ? accountOff : workLeft === 0);
  return { ...item, auto, done };
});
// A lead that said no is not open work to hand a colleague.
const TERMINAL_LEAD_STATUSES = TERMINAL_LIST;
const parseChecklist = value => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
};

router.get('/api/admin/hr/offboarding', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT o.id, o.staff_id, o.staff_name, o.reason, o.last_working_day, o.status,
             o.checklist, o.notes, o.created_at, o.completed_at,
             s.email AS staff_email, s.role AS staff_role, s.is_active AS staff_active,
             (SELECT COUNT(*) FROM leads l WHERE l.tenant_id=o.tenant_id AND l.deleted_at IS NULL AND l.status NOT IN (?) AND (l.assigned_sales_id=o.staff_id OR l.assigned_cs_id=o.staff_id))
           + (SELECT COUNT(*) FROM subscribers c WHERE c.tenant_id=o.tenant_id AND c.deleted_at IS NULL AND (c.assigned_sales_id=o.staff_id OR c.assigned_cs_id=o.staff_id))
           + (SELECT COUNT(*) FROM tasks t WHERE t.tenant_id=o.tenant_id AND t.assigned_to=o.staff_id AND t.status IN ('todo','in_progress')) AS work_left
        FROM staff_offboarding o
        LEFT JOIN staff s ON s.id=o.staff_id AND s.tenant_id=o.tenant_id
       WHERE o.tenant_id=?
       ORDER BY o.created_at DESC LIMIT 300
    `, [TERMINAL_LEAD_STATUSES, req.tenantId]);
    res.json(rows.map(({ staff_active: staffActive, work_left: workLeft, ...row }) => ({
      ...row, work_left: Number(workLeft) || 0,
      checklist: withAutoSteps(parseChecklist(row.checklist), { accountOff: Number(staffActive) === 0, workLeft: Number(workLeft) || 0, completed: row.status === 'completed' }),
    })));
  } catch (error) {
    logger.error('[hr/offboarding]', error.message);
    hrError(res, error);
  }
});

router.post('/api/admin/hr/offboarding', requireAuth, requireAdminOrStaff, requirePermission('manage_offboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { staff_id, reason, last_working_day, notes } = req.body;
    if (!staff_id) return res.status(400).json({ error: 'staff_id required' });
    if (req.staffRecord?.id === staff_id) {
      return res.status(409).json({ error: 'لا يمكن للموظف بدء إنهاء خدمته بنفسه' });
    }
    await conn.beginTransaction();
    transactionStarted = true;
    const [[staff]] = await conn.query(
      `SELECT id,name,role FROM staff
        WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [staff_id, req.tenantId]
    );
    if (!staff) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Active staff member not found' });
    }
    const [[existing]] = await conn.query(
      `SELECT id FROM staff_offboarding
        WHERE staff_id=? AND tenant_id=? AND status='in_progress' LIMIT 1 FOR UPDATE`,
      [staff_id, req.tenantId]
    );
    if (existing) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({ error: 'إنهاء خدمة الموظف ده شغال بالفعل' });
    }
    const id = uuidv4();
    const safeReason = ['resignation', 'termination', 'end_contract', 'other'].includes(reason) ? reason : 'resignation';
    await conn.query(
      `INSERT INTO staff_offboarding
        (id,tenant_id,staff_id,staff_name,reason,last_working_day,checklist,notes,created_by)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [id, req.tenantId, staff_id, staff.name || null, safeReason, last_working_day || null,
        JSON.stringify(DEFAULT_CHECKLIST), notes || null, req.staffRecord?.id || null]
    );
    await writeAuditEvent({
      action: 'hr.offboarding.started',
      entityType: 'staff',
      entityId: staff_id,
      severity: 'warning',
      metadata: { offboarding_id: id, reason: safeReason, role: staff.role },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, id });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/offboarding]', error.message);
    hrError(res, error);
  } finally {
    conn.release();
  }
});

async function assignedWork(conn, tenantId, staffId) {
  // Every result, not the first: `const [results] = await Promise.all(…)` kept
  // the tasks query alone, read its rows as if they were seven results, and
  // summed to NaN — `NaN > 0` is false, so an employee with open leads, clients
  // and tickets was switched off with all of it still on their name.
  const results = await Promise.all([
    conn.query(
      "SELECT COUNT(*) total FROM tasks WHERE tenant_id=? AND assigned_to=? AND status IN ('todo','in_progress')",
      [tenantId, staffId]
    ),
    conn.query(
      `SELECT COUNT(*) total FROM leads
        WHERE tenant_id=? AND deleted_at IS NULL
          AND (assigned_sales_id=? OR assigned_cs_id=?)
          AND status NOT IN (?)`,
      [tenantId, staffId, staffId, TERMINAL_LEAD_STATUSES]
    ),
    conn.query(
      `SELECT COUNT(*) total FROM subscribers
        WHERE tenant_id=? AND deleted_at IS NULL AND is_active=1
          AND (assigned_sales_id=? OR assigned_cs_id=?)`,
      [tenantId, staffId, staffId]
    ),
    conn.query(
      `SELECT COUNT(*) total FROM consultations
        WHERE tenant_id=? AND deleted_at IS NULL AND assigned_staff_id=?
          AND status IN ('PENDING','CONFIRMED')`,
      [tenantId, staffId]
    ),
    conn.query(
      `SELECT COUNT(*) total FROM support_tickets
        WHERE tenant_id=? AND deleted_at IS NULL AND assigned_to=?
          AND status IN ('open','in_progress')`,
      [tenantId, staffId]
    ),
    conn.query(
      // The customer inbox lives in inbox_threads (WhatsApp, Messenger, Instagram); inbox_conversations is the retired table nothing writes to.
      `SELECT COUNT(*) total FROM inbox_threads
        WHERE tenant_id=? AND assigned_staff_id=? AND status='open'`,
      [tenantId, staffId]
    ),
    conn.query(
      `SELECT COUNT(*) total FROM courses
        WHERE tenant_id=? AND deleted_at IS NULL AND instructor_id=?`,
      [tenantId, staffId]
    ),
  ]);
  const [tasks, leads, subscribers, consultations, supportTickets, inbox, courses]
    = results.map(([rows]) => Number(rows[0]?.total || 0));
  return {
    tasks,
    leads,
    subscribers,
    consultations,
    supportTickets,
    inbox,
    courses,
    total: tasks + leads + subscribers + consultations + supportTickets + inbox + courses,
  };
}

// What still needs one named person (consultations, tickets, conversations, courses). Leads, clients and tasks do not: they go to the follow-up pool and round-robin (lib/followUpPool.js).
async function reassignWork(conn, tenantId, fromId, successor) {
  await Promise.all([
    conn.query(
      `UPDATE consultations SET assigned_staff_id=?
        WHERE tenant_id=? AND deleted_at IS NULL AND assigned_staff_id=?
          AND status IN ('PENDING','CONFIRMED')`,
      [successor.id, tenantId, fromId]
    ),
    conn.query(
      `UPDATE support_tickets SET assigned_to=?,updated_at=NOW()
        WHERE tenant_id=? AND deleted_at IS NULL AND assigned_to=?
          AND status IN ('open','in_progress')`,
      [successor.id, tenantId, fromId]
    ),
    conn.query(
      `UPDATE inbox_threads SET assigned_staff_id=?,assigned_at=NOW()
        WHERE tenant_id=? AND assigned_staff_id=? AND status='open'`,
      [successor.id, tenantId, fromId]
    ),
    conn.query(
      `UPDATE courses SET instructor_id=?,instructor=?
        WHERE tenant_id=? AND deleted_at IS NULL AND instructor_id=?`,
      [successor.id, successor.name, tenantId, fromId]
    ),
  ]);
}

// GET /api/admin/hr/offboarding/:id/settlement[?last_day=YYYY-MM-DD] — what the leaver is owed and owes (lib/finalSettlement.js)
router.get('/api/admin/hr/offboarding/:id/settlement', requireAuth, requireAdminOrStaff, requirePermission('view_salaries'), async (req, res) => {
  try {
    const [[row]] = await pool.query(
      `SELECT o.staff_id, DATE_FORMAT(COALESCE(s.termination_date, o.last_working_day), '%Y-%m-%d') AS day
         FROM staff_offboarding o JOIN staff s ON s.id=o.staff_id AND s.tenant_id=o.tenant_id WHERE o.id=? AND o.tenant_id=?`, [req.params.id, req.tenantId]);
    if (!row) return res.status(404).json({ error: 'Offboarding record not found' });
    const asked = String(req.query.last_day || '');
    res.json(await settlementOf(pool, { tenantId: req.tenantId, staffId: row.staff_id, lastDay: /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : row.day || cairoToday() }));
  } catch (error) { hrError(res, error); }
});

router.put('/api/admin/hr/offboarding/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_offboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction();
    transactionStarted = true;
    const [[row]] = await conn.query(
      `SELECT o.id,o.staff_id,o.status,o.checklist,DATE_FORMAT(o.last_working_day,'%Y-%m-%d') AS last_working_day,s.email,s.role
         FROM staff_offboarding o
         JOIN staff s ON s.id=o.staff_id AND s.tenant_id=o.tenant_id
        WHERE o.id=? AND o.tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.id, req.tenantId]
    );
    if (!row) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Offboarding record not found' });
    }
    if (row.status !== 'in_progress') {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يمكن تعديل إجراء إنهاء خدمة مغلق' });
    }
    const { status, checklist, notes, last_working_day, reassign_to } = req.body;
    const requestedStatus = status || row.status;
    if (!['in_progress', 'completed', 'cancelled'].includes(requestedStatus)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'Invalid status' });
    }
    if (requestedStatus !== 'completed') {
      const nextChecklist = checklist === undefined ? null : parseChecklist(checklist);
      await conn.query(
        `UPDATE staff_offboarding
            SET status=?,checklist=IF(?, ?, checklist),notes=IF(?, ?, notes),
                last_working_day=IF(?, ?, last_working_day)
          WHERE id=? AND tenant_id=?`,
        [requestedStatus, checklist !== undefined, nextChecklist ? JSON.stringify(nextChecklist) : null,
          notes !== undefined, notes || null, last_working_day !== undefined, last_working_day || null,
          row.id, req.tenantId]
      );
      await writeAuditEvent({
        action: requestedStatus === 'cancelled' ? 'hr.offboarding.cancelled' : 'hr.offboarding.updated',
        entityType: 'staff',
        entityId: row.staff_id,
        severity: requestedStatus === 'cancelled' ? 'warning' : 'info',
        metadata: { offboarding_id: row.id, status: requestedStatus },
        req,
        db: conn,
      });
      await conn.commit(); transactionStarted = false;
      return res.json({ ok: true });
    }
    if (req.staffRecord?.id === row.staff_id) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يمكن للموظف اعتماد إنهاء خدمته بنفسه' });
    }
    // The self-closing steps are done by this approval itself, so only the others are asked for.
    const finalChecklist = withAutoSteps(checklist === undefined ? parseChecklist(row.checklist) : parseChecklist(checklist), { completed: true });
    if (!finalChecklist.length || finalChecklist.some(item => item?.done !== true)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'يجب إكمال قائمة إنهاء الخدمة بالكامل أولاً' });
    }
    const work = await assignedWork(conn, req.tenantId, row.staff_id);
    let successor = null;
    const needsSuccessor = work.consultations + work.supportTickets + work.inbox + work.courses;
    if (needsSuccessor > 0 || reassign_to) {
      if (!reassign_to || reassign_to === row.staff_id) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({
          error: 'يجب اختيار موظف بديل لنقل الأعمال المفتوحة',
          code: 'SUCCESSOR_REQUIRED',
          assigned_work: work,
        });
      }
      [[successor]] = await conn.query(
        `SELECT id,name,role FROM staff
          WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
        [reassign_to, req.tenantId]
      );
      if (!successor) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'الموظف البديل غير صالح أو غير نشط' });
      }
      if (String(successor.role || '').toUpperCase() !== String(row.role || '').toUpperCase()) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({
          error: 'Successor must have the same operational role to preserve permissions and work ownership',
          code: 'SUCCESSOR_ROLE_MISMATCH',
          required_role: row.role,
        });
      }
      await reassignWork(conn, req.tenantId, row.staff_id, successor);
    }
    // Leads and clients back to sales (داتا متابعة), tasks to the colleagues left in the role and branch; each move is logged.
    const [[leaver]] = await conn.query('SELECT id,name,role,branch_id FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [row.staff_id, req.tenantId]);
    const handedBack = await handBackWork(conn, { tenantId: req.tenantId, staff: leaver, actor: req.staffRecord?.name || req.user?.email || 'HR' });
    const [users] = await conn.query(
      'SELECT id,email FROM users WHERE tenant_id=? AND LOWER(TRIM(email))=? FOR UPDATE',
      [req.tenantId, String(row.email || '').toLowerCase().trim()]
    );
    // The last working day is the day the employee stops being paid for (lib/payrollProration.js: the month's pay runs to that day), not the day HR closes the checklist.
    // Until 19 Dec 2026 the kept day was not read here, and the employee was recorded as having left on the day the file was closed.
    const lastDayText = String((last_working_day !== undefined ? last_working_day : row.last_working_day) || '');
    const lastDay = /^\d{4}-\d{2}-\d{2}/.test(lastDayText) ? lastDayText.slice(0, 10) : null;
    await conn.query(
      `UPDATE staff
          SET is_active=0,
              termination_date=COALESCE(termination_date,?,${sqlCairoToday()})
        WHERE id=? AND tenant_id=?`,
      [lastDay, row.staff_id, req.tenantId]
    );
    // The money of the leaving: the advances due, the leave days left (lib/finalSettlement.js).
    const [[ended]] = await conn.query("SELECT DATE_FORMAT(termination_date, '%Y-%m-%d') AS day FROM staff WHERE id=? AND tenant_id=?", [row.staff_id, req.tenantId]);
    const settlement = await settleLeaver(conn, { tenantId: req.tenantId, staffId: row.staff_id, lastDay: ended.day, actorId: req.staffRecord?.id || null });
    if (users.length) {
      // The staff side is closed by staff.is_active above. The sign-in itself stays open for a person who is also a client with a course of their own (one login
      // serves both): only its sessions end, so the staff session is gone and the student signs in again.
      const [[client]] = await conn.query(
        `SELECT s.id FROM subscribers s JOIN enrollments en ON en.subscriber_id=s.id AND en.tenant_id=s.tenant_id AND en.status='active'
          WHERE s.tenant_id=? AND s.deleted_at IS NULL AND LOWER(TRIM(s.email))=? LIMIT 1`,
        [req.tenantId, String(row.email || '').toLowerCase().trim()]
      );
      await conn.query(
        `UPDATE users
            SET is_active=IF(?,1,0),session_version=session_version+1,
                active_session_id=NULL,active_session_ip_hash=NULL,
                active_session_started_at=NULL,active_session_last_seen_at=NULL
          WHERE tenant_id=? AND LOWER(TRIM(email))=?`,
        [client ? 1 : 0, req.tenantId, String(row.email || '').toLowerCase().trim()]
      );
    }
    await conn.query(
      `UPDATE therapists
          SET is_active=0,is_consultation_enabled=0,featured=0,show_on_home=0,show_on_about=0
        WHERE tenant_id=? AND staff_id=?`,
      [req.tenantId, row.staff_id]
    );
    await conn.query(
      `UPDATE staff_offboarding
          SET status='completed',checklist=?,notes=IF(?, ?, notes),
              last_working_day=IF(?, ?, last_working_day),completed_at=NOW()
        WHERE id=? AND tenant_id=?`,
      [JSON.stringify(finalChecklist), notes !== undefined, notes || null,
        last_working_day !== undefined, last_working_day || null, row.id, req.tenantId]
    );
    await writeAuditEvent({
      action: 'hr.offboarding.completed',
      entityType: 'staff',
      entityId: row.staff_id,
      severity: 'critical',
      metadata: { successor_id: successor?.id || null, assigned_work: work, handed_back: handedBack, settlement: { total: settlement.total, leave_pay: settlement.leavePay, advances: settlement.advancesOwed, month_closed: settlement.monthClosed } },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    for (const user of users) invalidateIdentity(req.tenantId, user.id, user.email);
    res.json({ ok: true, reassigned: work, handedBack, settlement: { leaveDays: settlement.leaveDays, monthClosed: settlement.monthClosed, month: settlement.month, year: settlement.year } });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/offboarding]', error.message);
    hrError(res, error);
  } finally {
    conn.release();
  }
});

module.exports = router;
