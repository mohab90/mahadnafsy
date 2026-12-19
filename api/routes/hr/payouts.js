'use strict';
// «صرف» — paying an employee's salary or a lecturer's fees out of a cash box (lib/salaryPayout.js). The HR employees list and the accounts' payout dialog both call this.
const { Router } = require('express');
const router = Router();
const { hrError, requirePermission, requireAnyPermission, logger, pool, requireAuth, requireAdminOrStaff, logFinancialAudit, uuidv4 } = require('./_shared');
const { BOXES_BUSY, acquireBoxLock, mainBooksOnly, payScopeRefusal, releaseBoxLock } = require('../../lib/boxLock');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { dateOnlyInTimeZone } = require('../../lib/dates');
const { resolveFinancialScope } = require('../../lib/financialScope');
const { isSelfMutation } = require('../../lib/hrSelfMutation');
const { employeeDue, lecturerDue, paySalary, voidSalaryPayout } = require('../../lib/salaryPayout');
const { teachesSql } = require('../../lib/lecturerMonth');
const { seesHrPay } = require('../../lib/branchHr');
const { hasPermission } = require('../../constants/permissions');

// Who was paid what is pay (QA 16): the accounts (manage_financial) and whoever sees HR pay (lib/branchHr.js seesHrPay: the administration and
// the HR manager). view_hr alone, which a branch manager or an HR assistant holds, sees no one's pay here, as in the departments report.
const seesPay = (req, res, next) => (hasPermission(req.staffRecord, 'pay_salaries') || seesHrPay(req)
  ? next()
  : res.status(403).json({ error: 'المرتبات والصرف للحسابات ومدير الموارد البشرية بس', required: 'pay_salaries' }));
const readers = [requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'view_hr'), seesPay];
const payers = [requireAuth, requireAdminOrStaff, requirePermission('manage_financial')];
const period = query => ({ year: Number(query.year), month: Number(query.month) });
const validPeriod = ({ year, month }) => Number.isInteger(year) && year >= 2000 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12;

// The people to choose from, with what is owed to each for the month: «موظف» is every employee who has a slip, «محاضر» every lecturer who has fees.
router.get('/api/admin/hr/payouts/payees', requireAuth, requireAdminOrStaff, requireAnyPermission('pay_salaries', 'view_hr'), seesPay, async (req, res) => {
  try {
    // A branch's accountant sees the people of their own branch only (15 Nov 2026).
    const branchOnly = mainBooksOnly(req) ? null : resolveFinancialScope(req, { requestedBranch: null }).branchId;
    const { year, month } = period(req.query);
    if (!validPeriod({ year, month })) return res.status(400).json({ error: 'اختار الشهر' });
    const payee = req.query.payee === 'lecturer' ? 'lecturer' : 'employee';
    const tenantId = req.tenantId;
    if (payee === 'employee') {
      const [rows] = await pool.query(
        `SELECT s.id AS staff_id, s.name, s.role, s.is_active,
                pi.net_salary, pr.status AS run_status,
                (SELECT COALESCE(SUM(sp.amount), 0) FROM salary_payouts sp WHERE sp.tenant_id = pi.tenant_id AND sp.payroll_item_id = pi.id AND sp.voided_at IS NULL) AS paid
           FROM staff s
           LEFT JOIN payroll_items pi ON pi.staff_id = s.id AND pi.tenant_id = s.tenant_id
                AND pi.payroll_run_id IN (SELECT id FROM payroll_runs WHERE tenant_id = ? AND year = ? AND month = ? AND status IN ('APPROVED', 'PAID'))
           LEFT JOIN payroll_runs pr ON pr.id = pi.payroll_run_id AND pr.tenant_id = pi.tenant_id
          WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (s.is_active = 1 OR pi.id IS NOT NULL)${branchOnly ? ' AND s.branch_id = ?' : ''}
          ORDER BY s.name`, branchOnly ? [tenantId, year, month, tenantId, branchOnly] : [tenantId, year, month, tenantId]);
      return res.json(rows.map(row => {
        const net = Number(row.net_salary) || 0;
        const paid = Number(row.paid) || 0;
        return {
          staffId: row.staff_id, name: row.name, role: row.role, hasSlip: row.run_status != null, runStatus: row.run_status || null,
          net, paid, remaining: row.run_status === 'APPROVED' ? Math.max(0, Math.round((net - paid) * 100) / 100) : 0,
        };
      }));
    }
    const [rows] = await pool.query(
      `SELECT s.id AS staff_id, s.name, s.role, ir.pay_basis,
              COALESCE(SUM(CASE WHEN f.status = 'approved' THEN f.total_amount END), 0) AS remaining,
              COALESCE(SUM(CASE WHEN f.status = 'pending' THEN f.total_amount END), 0) AS waiting,
              COALESCE(SUM(CASE WHEN f.status = 'paid' THEN f.total_amount END), 0) AS paid,
              COUNT(f.id) AS fees
         FROM staff s
         LEFT JOIN instructor_rates ir ON ir.staff_id = s.id AND ir.tenant_id = s.tenant_id
         LEFT JOIN instructor_fees f ON f.staff_id = s.id AND f.tenant_id = s.tenant_id AND f.period_year = ? AND f.period_month = ?
        WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (s.is_active = 1 OR f.id IS NOT NULL)${branchOnly ? ' AND s.branch_id = ?' : ''}
          AND (f.id IS NOT NULL OR ${teachesSql('s')})
        GROUP BY s.id, s.name, s.role, ir.pay_basis ORDER BY s.name`, branchOnly ? [year, month, tenantId, branchOnly] : [year, month, tenantId]);
    res.json(rows.map(row => ({
      staffId: row.staff_id, name: row.name, role: row.role, payBasis: row.pay_basis || null, hasSlip: Number(row.fees) > 0,
      net: Math.round((Number(row.remaining) + Number(row.paid)) * 100) / 100, paid: Number(row.paid), remaining: Number(row.remaining), waiting: Number(row.waiting),
    })));
  } catch (e) { logger.error('[hr/payouts/payees]', e.message); hrError(res, e); }
});

// What is owed to one person for a month, what was already paid (each payout), and the box used last — for the dialog.
router.get('/api/admin/hr/payouts/due', requireAuth, requireAdminOrStaff, requireAnyPermission('pay_salaries', 'view_hr'), seesPay, async (req, res) => {
  try {
    const { year, month } = period(req.query);
    if (!validPeriod({ year, month })) return res.status(400).json({ error: 'اختار الشهر' });
    const staffId = String(req.query.staffId || '');
    if (!staffId) return res.status(400).json({ error: 'اختار الشخص' });
    const payee = req.query.payee === 'lecturer' ? 'lecturer' : 'employee';
    const [[who]] = await pool.query('SELECT branch_id FROM staff WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, staffId]);
    const refused = payScopeRefusal(req, { staffBranchId: who ? who.branch_id : '' });
    if (refused) return res.status(refused.status).json(refused.body);
    const due = await (payee === 'lecturer' ? lecturerDue : employeeDue)(pool, { tenantId: req.tenantId, staffId, year, month });
    const [payouts] = await pool.query(
      `SELECT id, amount, currency, box_method, note, paid_by, paid_at, voided_at FROM salary_payouts
        WHERE tenant_id = ? AND staff_id = ? AND payee_type = ? AND period_year = ? AND period_month = ? ORDER BY paid_at DESC`, [req.tenantId, staffId, payee, year, month]);
    const [[last]] = await pool.query(
      'SELECT box_method, currency FROM salary_payouts WHERE tenant_id = ? AND voided_at IS NULL ORDER BY paid_at DESC LIMIT 1', [req.tenantId]);
    res.json({
      due: { ...due, itemId: undefined, runId: undefined, approvedBy: undefined, feeIds: undefined },
      payouts: payouts.map(row => ({ id: row.id, amount: Number(row.amount), currency: row.currency, box: row.box_method, note: row.note, paidBy: row.paid_by, paidAt: row.paid_at, voided: Boolean(row.voided_at) })),
      lastBox: last ? { method: last.box_method, currency: last.currency } : null,
    });
  } catch (e) { logger.error('[hr/payouts/due]', e.message); hrError(res, e); }
});

// The month's payouts, newest first (the accounts' «صرف مرتبات» screen): who, how much, from which box, by whom; a voided one is listed and counts for nothing.
router.get('/api/admin/hr/payouts', requireAuth, requireAdminOrStaff, requireAnyPermission('pay_salaries', 'view_hr'), seesPay, async (req, res) => {
  try {
    const { year, month } = period(req.query);
    if (!validPeriod({ year, month })) return res.status(400).json({ error: 'اختار الشهر' });
    const [rows] = await pool.query(
      `SELECT p.id, p.payee_type, p.staff_id, s.name, p.amount, p.currency, p.box_method, p.note, p.paid_by, p.paid_at, p.voided_at
         FROM salary_payouts p LEFT JOIN staff s ON s.id = p.staff_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.period_year = ? AND p.period_month = ? ORDER BY p.paid_at DESC LIMIT 500`, [req.tenantId, year, month]);
    res.json(rows.map(row => ({
      id: row.id, payee: row.payee_type, staffId: row.staff_id, name: row.name, amount: Number(row.amount), currency: row.currency, box: row.box_method,
      note: row.note, paidBy: row.paid_by, paidAt: row.paid_at, voided: Boolean(row.voided_at),
    })));
  } catch (e) { logger.error('[hr/payouts/list]', e.message); hrError(res, e); }
});

router.post('/api/admin/hr/payouts', requireAuth, requireAdminOrStaff, requirePermission('pay_salaries'), async (req, res) => {
  const conn = await pool.getConnection();
  let lockName = null;
  try {
    const body = req.body || {};
    const [[payee]] = await conn.query('SELECT branch_id FROM staff WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, String(body.staffId || '')]);
    const refused = payScopeRefusal(req, { staffBranchId: payee ? payee.branch_id : '', box: String(body.method || '') });
    if (refused) return res.status(refused.status).json(refused.body);
    if (isSelfMutation(req, body.staffId)) return res.status(409).json({ error: 'لا يجوز صرف مرتبك بنفسك', code: 'HR_SELF_MUTATION' });
    // The same tenant-wide box lock every box change takes (lib/boxLock.js): a balance is read, checked and written, and two payouts must not read it together.
    lockName = await acquireBoxLock(conn, req.tenantId);
    if (!lockName) return res.status(409).json(BOXES_BUSY);
    await conn.beginTransaction();
    const actor = req.staffRecord?.name || req.user?.email || 'system';
    const result = await paySalary(conn, { tenantId: req.tenantId, actor, actorId: req.staffRecord?.id || req.user?.uid || null, today: dateOnlyInTimeZone(), input: body });
    if (!result.repeated) {
      const who = result.due?.name || body.staffId;
      const label = `صرف ${body.payee === 'lecturer' ? 'أتعاب المحاضر' : 'مرتب'} ${who} — ${body.month}/${body.year}: ${result.amount} ${result.due?.currency || 'EGP'} من خزنة ${body.method}`;
      await require('../../lib/activityIdentity').writeActivity(conn, { tenantId: req.tenantId, action: 'salary_payout', entity: 'salary_payout', entityId: result.id, label: label.slice(0, 500), actor });
      await writeAuditEvent({
        action: 'hr.salary.payout', entityType: 'salary_payout', entityId: result.id, severity: 'critical', req, db: conn,
        metadata: { payee: body.payee, staffId: body.staffId, month: Number(body.month), year: Number(body.year), amount: result.amount, box: body.method, journalEntryId: result.journalId },
      });
      await logFinancialAudit({
        entityType: 'salary_payout', entityId: result.id, action: 'paid', oldData: { box_balance: result.before }, newData: { box_balance: result.after, staff_id: body.staffId },
        amount: result.amount, actor: req.user?.email || actor, tenantId: req.tenantId, db: conn, strict: true,
      });
    }
    await conn.commit();
    res.json({ ok: true, id: result.id, amount: result.amount, repeated: Boolean(result.repeated), before: result.before ?? null, after: result.after ?? null });
  } catch (e) {
    await conn.rollback().catch(() => {});
    const status = e.statusCode || e.status || 500;
    if (status >= 500) { logger.error('[hr/payouts]', e.message); return hrError(res, e); }
    res.status(status).json({ error: e.message, code: e.code });
  } finally {
    await releaseBoxLock(conn, lockName);
    conn.release();
  }
});

router.post('/api/admin/hr/payouts/:id/void', requireAuth, requireAdminOrStaff, requirePermission('pay_salaries'), async (req, res) => {
  const conn = await pool.getConnection();
  let lockName = null;
  try {
    const [[taken]] = await conn.query('SELECT s.branch_id, p.box_method FROM salary_payouts p LEFT JOIN staff s ON s.id=p.staff_id AND s.tenant_id=p.tenant_id WHERE p.tenant_id=? AND p.id=? LIMIT 1', [req.tenantId, req.params.id]);
    const refused = payScopeRefusal(req, { staffBranchId: taken ? taken.branch_id : '', box: taken ? taken.box_method : '' });
    if (refused) return res.status(refused.status).json(refused.body);
    lockName = await acquireBoxLock(conn, req.tenantId);
    if (!lockName) return res.status(409).json(BOXES_BUSY);
    await conn.beginTransaction();
    const actor = req.staffRecord?.name || req.user?.email || 'system';
    const result = await voidSalaryPayout(conn, { tenantId: req.tenantId, id: req.params.id, actor, today: dateOnlyInTimeZone() });
    await writeAuditEvent({ action: 'hr.salary.payout_voided', entityType: 'salary_payout', entityId: req.params.id, severity: 'critical', req, db: conn, metadata: {} });
    await conn.commit();
    res.json({ ok: true, ...result });
  } catch (e) {
    await conn.rollback().catch(() => {});
    const status = e.statusCode || e.status || 500;
    if (status >= 500) { logger.error('[hr/payouts/void]', e.message); return hrError(res, e); }
    res.status(status).json({ error: e.message, code: e.code });
  } finally {
    await releaseBoxLock(conn, lockName);
    conn.release();
  }
});

module.exports = router;
