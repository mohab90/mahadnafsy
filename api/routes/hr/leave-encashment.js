'use strict';
// «بدل رصيد الإجازات» (lib/leaveEncashment.js): the year's unused leave days turned into money at each employee's salary. The list is read with manage_hr (pay); writing the pending
// bonuses is manage_hr, audited, and never for the signed-in person's own record (the owner excepted, lib/hrSelfMutation.js) — someone else runs it for him.
const { Router } = require('express');
const router = Router();
const { hrError, requirePermission, logger, pool, requireAuth, requireAdminOrStaff, uuidv4 } = require('./_shared');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { isSelfMutation } = require('../../lib/hrSelfMutation');
const { periodOf, encashmentList, saveEncashment } = require('../../lib/leaveEncashment');

const fail = (res, error, label) => {
  if (error.statusCode === 400) return res.status(400).json({ error: error.message });
  logger.error(`[hr/leave-encashment/${label}]`, error.message);
  return hrError(res, error);
};

// GET /api/admin/hr/leave-encashment?year=2026[&month=12][&pay_year=2026] — every active employee with the year's entitlement, used, remaining, day's pay and amount. Writes nothing.
router.get('/api/admin/hr/leave-encashment', requireAuth, requireAdminOrStaff, requirePermission('view_salaries'), async (req, res) => {
  try {
    const period = periodOf({ year: req.query.year, month: req.query.month, payYear: req.query.pay_year });
    res.set('Cache-Control', 'no-store');
    res.json(await encashmentList(pool, { tenantId: req.tenantId, ...period }));
  } catch (error) { fail(res, error, 'get'); }
});

// POST /api/admin/hr/leave-encashment {year, month?, pay_year?} — one PENDING bonus per employee (source LEAVE_ENCASHMENT) for the month chosen (January of the next year by default).
router.post('/api/admin/hr/leave-encashment', requireAuth, requireAdminOrStaff, requirePermission('manage_leave_balances'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const period = periodOf({ year: req.body?.year, month: req.body?.month, payYear: req.body?.pay_year });
    const mine = req.staffRecord?.id && isSelfMutation(req, req.staffRecord.id) ? [req.staffRecord.id] : [];
    await conn.beginTransaction();
    transactionStarted = true;
    const result = await saveEncashment(conn, { tenantId: req.tenantId, ...period, actorId: req.staffRecord?.id || null, skipStaffIds: mine });
    await writeAuditEvent({
      action: 'hr.leave_encashment.saved', entityType: 'leave_encashment', entityId: `${period.year}`, severity: 'warning',
      metadata: { year: period.year, month: period.month, pay_year: period.payYear, written: result.written.length, updated: result.updated.length, kept: result.kept.length, cleared: result.cleared.length, skipped_self: result.skipped.length, total: result.total },
      req, db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, ...result });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    fail(res, error, 'save');
  } finally { conn.release(); }
});

// PUT /api/admin/hr/leave-days-entered {staffId, year, days, note?} — the leave days an employee took in the year that the system has no record of (14 Dec 2026, the owner:
// «اعملي مكان أدخلك فيه كل واحد من الموظفين خد كام يوم اجازه طول السنه»). One figure per employee and year, replaced when entered again, cleared by zero; it spends the
// year's 21 days (lib/leaveBalance.js) and so lowers January's encashment. manage_hr, audited, never one's own record.
router.put('/api/admin/hr/leave-days-entered', requireAuth, requireAdminOrStaff, requirePermission('manage_leave_balances'), async (req, res) => {
  try {
    const staffId = String(req.body?.staffId || '').trim();
    const year = Number(req.body?.year);
    const raw = req.body?.days;
    const days = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
    const note = String(req.body?.note || '').trim().slice(0, 255) || null;
    if (!staffId) return res.status(400).json({ error: 'اختار الموظف' });
    if (!(Number.isInteger(year) && year >= 2020 && year <= 2100)) return res.status(400).json({ error: 'اختار السنة' });
    if (!(Number.isFinite(days) && days >= 0 && days <= 366 && Math.round(days * 2) === days * 2)) return res.status(400).json({ error: 'عدد الأيام لازم يكون رقم من 0 لـ 366 (نص يوم مسموح)' });
    const [[person]] = await pool.query('SELECT id FROM staff WHERE tenant_id=? AND id=? AND deleted_at IS NULL', [req.tenantId, staffId]);
    if (!person) return res.status(404).json({ error: 'الموظف مش موجود' });
    if (isSelfMutation(req, staffId)) return res.status(409).json({ error: 'مينفعش تسجل إجازاتك بنفسك — حد تاني يسجلها', code: 'HR_SELF_MUTATION' });
    const actor = req.staffRecord?.id || req.user?.uid || null;
    if (days === 0) {
      await pool.query('DELETE FROM staff_leave_days_entered WHERE tenant_id=? AND staff_id=? AND year=?', [req.tenantId, staffId, year]);
    } else {
      await pool.query(
        `INSERT INTO staff_leave_days_entered (id, tenant_id, staff_id, year, days, note, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE days=VALUES(days), note=VALUES(note), updated_by=VALUES(updated_by)`,
        [uuidv4(), req.tenantId, staffId, year, days, note, actor]);
    }
    await writeAuditEvent({
      action: 'hr.leave_days_entered.saved', entityType: 'staff', entityId: staffId, severity: 'info',
      metadata: { staff_id: staffId, year, days, note }, req,
    });
    res.json({ ok: true, staffId, year, days, note });
  } catch (error) { fail(res, error, 'leave-days'); }
});

module.exports = router;
