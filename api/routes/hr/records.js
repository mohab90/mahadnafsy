'use strict';
const { Router } = require('express');
const router = Router();
const { hrError, requirePermission, requireAnyPermission, logger, pool, getStaffIdByEmail, tryJson, requireAuth, requireAdmin, requireAdminOrStaff, createNotification, uuidv4, postJournalEntry, toEgp, getFxToEgp, logFinancialAudit, _resolveStaffByUser } = require('./_shared');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { holdsOwnerPowers } = require('../../middleware/auth');
const { actorIdOf, advanceLimits, advanceCapRefusal } = require('../../lib/hrLimits');
const { nextDisbursementNo } = require('../../lib/receiptNumbers');
const { parseLimit, parseOffset } = require('../../lib/helpers');
const { financialRecordMatches, resolveFinancialScope } = require('../../lib/financialScope');
const { dateOnlyInTimeZone } = require('../../lib/dates');
const { requireHr, staffInReach, staffReachSql, outOfReach, notifyBranchManagers } = require('../../lib/branchHr');
const { withdraw } = require('../../lib/boxWithdrawals');
const { DISCIPLINARY_SOURCE, cancelDisciplinaryDeduction, createDeduction } = require('../../lib/hrDeductions');
const { hasPermission } = require('../../constants/permissions');
const { isSelfMutation } = require('../../lib/hrSelfMutation');
const { BOXES_BUSY, acquireBoxLock, payScopeRefusal, releaseBoxLock } = require('../../lib/boxLock');

/** The months an advance is split over (8 Dec 2026): undefined when not sent, null when not a whole number from 1 to 24. */
function installmentsOf(value) {
  if (value == null || value === '') return undefined;
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 && count <= 24 ? count : null;
}

const CURRENCIES = new Set(['EGP', 'SAR', 'USD']);
const DISCIPLINARY_TYPES = new Set(['warning', 'verbal_warning', 'written_warning', 'suspension', 'termination', 'other']);
const DISCIPLINARY_SEVERITIES = new Set(['low', 'medium', 'high']);
const DOCUMENT_CATEGORIES = new Set(['contract', 'id', 'certificate', 'medical', 'other']);
const validMoney = value => Number.isFinite(Number(value)) && Number(value) > 0 && Number(value) <= 100000000;
const validPeriod = (month, year) => Number.isInteger(Number(month))
  && Number(month) >= 1 && Number(month) <= 12
  && Number.isInteger(Number(year)) && Number(year) >= 2020 && Number(year) <= 2100;
const validDate = value => !value || /^\d{4}-\d{2}-\d{2}$/.test(String(value));
const cleanCurrency = value => String(value || 'EGP').trim().toUpperCase();
const cleanText = (value, max) => value == null || value === '' ? null : String(value).trim().slice(0, max);
const safeDocumentUrl = value => {
  if (!value) return null;
  const url = String(value).trim();
  return (/^https:\/\//i.test(url) || /^\/uploads\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/.test(url)) ? url : false;
};

// The deduction of a disciplinary record (lib/hrDeductions.js: same id as the record). The money of a deduction given in days tells the salary, so its amount is for
// whoever sees salaries; everyone who reads the record sees the days, the month and where the approval stands.
const DEDUCTION_COLUMNS = `b.amount AS deduction_amount, b.status AS deduction_status, b.for_month AS deduction_month, b.for_year AS deduction_year,
        JSON_VALUE(b.calc_json, '$.days') AS deduction_days`;
const DEDUCTION_JOIN = `LEFT JOIN employee_bonuses b ON b.id=d.id AND b.tenant_id=d.tenant_id AND b.source='${DISCIPLINARY_SOURCE}'`;
const shownDeduction = (req, row) => ({
  ...row,
  deduction_days: row.deduction_days == null ? null : Number(row.deduction_days),
  deduction_amount: row.deduction_amount == null || (row.deduction_days != null && !holdsOwnerPowers(req) && !hasPermission(req.staffRecord, 'view_salaries')) ? null : Number(row.deduction_amount),
});

// A branch manager reaches the advances of their branch's staff, as they reach its leaves (lib/branchHr.js).
// 18 Dec 2026, the owner: «تاب للسلفة اجمالى السلفة و المبلغ الى اندفع منها و المتبقى منها دا مهم جدا في الحسابات وضروي لما تكون سلفه طويله او قرض».
// Money paid out only (DISBURSED, DEDUCTED), over everything the list's filter holds — never the page on screen: by currency, and what each employee still
// owes. `fromSql` is the list's own FROM … WHERE (salary_advances a, staff s), so the figures and the rows are one reading. HR and the accounts read the same.
async function advanceFigures(fromSql, params) {
  const paid = 'SUM(LEAST(a.amount, COALESCE(a.recovered_amount,0)))';
  const [[sums], [byStaff]] = await Promise.all([
    pool.query(`SELECT a.currency, COUNT(*) AS n, SUM(a.amount) AS amount, ${paid} AS paid ${fromSql} AND a.status IN ('DISBURSED','DEDUCTED') GROUP BY a.currency`, params),
    pool.query(`SELECT a.staff_id, s.name AS staff_name, a.currency, COUNT(*) AS n, SUM(a.amount) AS amount, ${paid} AS paid
                ${fromSql} AND a.status IN ('DISBURSED','DEDUCTED') GROUP BY a.staff_id, s.name, a.currency
                HAVING SUM(a.amount) - ${paid} > 0.005 ORDER BY SUM(a.amount) - ${paid} DESC LIMIT 200`, params),
  ]);
  const figure = row => ({ currency: row.currency || 'EGP', count: Number(row.n) || 0, amount: Number(row.amount) || 0, paid: Number(row.paid) || 0,
    remaining: Math.max(0, Math.round(((Number(row.amount) || 0) - (Number(row.paid) || 0)) * 100) / 100) });
  return { summary: sums.map(figure), owedByStaff: byStaff.map(row => ({ staffId: row.staff_id, staffName: row.staff_name, ...figure(row) })) };
}

router.get('/api/admin/hr/advances', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_advances', 'branch_hr'), requireHr('manage', 'manage_advances'), async (req, res) => {
  try {
    const { staff_id, status } = req.query;
    let sql = `SELECT a.*, s.name AS staff_name, s.role, s.image,
        ap.name AS approved_by_name
      FROM salary_advances a
      JOIN staff s ON s.id=a.staff_id AND s.tenant_id=a.tenant_id
      LEFT JOIN staff ap ON ap.id=a.approved_by AND ap.tenant_id=a.tenant_id
      WHERE a.tenant_id=?`;
    const params = [req.tenantId];
    const reach = staffReachSql(req.hrReach, 's');
    sql += reach.sql; params.push(...reach.params);
    // The counts by status over everyone in reach, before the filters narrow the list.
    const reachSql = sql; const reachParams = [...params];
    if (staff_id) { sql += ' AND a.staff_id=?'; params.push(staff_id); }
    if (status)   { sql += ' AND a.status=?';   params.push(status); }
    // ?paged=1 answers { rows, total, counts } a page at a time (?limit= default 50, most 200, ?offset=): the lists held the newest 500 and the screens counted those.
    const paged = req.query.paged === '1';
    const limit = paged ? parseLimit(req.query.limit, 50, 200) : 500;
    const offset = paged ? parseOffset(req.query.offset) : 0;
    // The newest first: the inbox asks for ?status=PENDING, so what is waiting is never behind a page of history.
    const [rows] = await pool.query(`${sql} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
    if (!paged) return res.json(rows);
    const from = s => s.slice(s.indexOf('FROM salary_advances a'));
    const [[[total]], [byStatus], figures] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS n ${from(sql)}`, params),
      pool.query(`SELECT a.status AS status, COUNT(*) AS n ${from(reachSql)} GROUP BY a.status`, reachParams),
      // Over the employee asked for, whatever status the list is filtered to: the totals are the advances' money, not the inbox's.
      advanceFigures(from(reachSql) + (staff_id ? ' AND a.staff_id=?' : ''), staff_id ? [...reachParams, staff_id] : reachParams),
    ]);
    res.json({
      rows, total: Number(total.n) || 0, counts: Object.fromEntries(byStatus.map(row => [row.status, Number(row.n) || 0])),
      ...figures,
    });
  } catch (e) { hrError(res, e); }
});

// Request an advance (any staff for themselves, admin for anyone)
router.post('/api/admin/hr/advances', requireAuth, requireAdminOrStaff, requirePermission('manage_advances'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { staff_id, amount, currency, reason, deduct_month, deduct_year } = req.body;
    const normalizedCurrency = cleanCurrency(currency);
    const installments = installmentsOf(req.body.installments);
    if (installments === null) return res.status(400).json({ error: 'عدد شهور التقسيط من 1 لـ 24', code: 'ADVANCE_INSTALLMENTS' });
    if (!staff_id || !validMoney(amount)) {
      return res.status(400).json({ error: 'staff_id and positive valid amount required' });
    }
    if (!CURRENCIES.has(normalizedCurrency)) return res.status(400).json({ error: 'Unsupported currency' });
    if ((deduct_month != null || deduct_year != null) && !validPeriod(deduct_month, deduct_year)) {
      return res.status(400).json({ error: 'Valid deduction month and year are required together' });
    }
    // At most a month's salary (lib/hrLimits.js; live 2 Dec 2026: 900,000, 150 times the salary).
    const capRefusal = advanceCapRefusal(amount, await advanceLimits(pool, { tenantId: req.tenantId, staffId: staff_id }));
    if (capRefusal) return res.status(400).json(capRefusal);
    const id = uuidv4();
    await conn.beginTransaction();
    transactionStarted = true;
    const [created] = await conn.query(
      `INSERT INTO salary_advances
        (id, tenant_id, staff_id, amount, currency, reason, requested_by, deduct_month, deduct_year, installments)
       SELECT ?,?,?,?,?,?,?,?,?,?
        WHERE EXISTS (
          SELECT 1 FROM staff WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL
        )`,
      [id, req.tenantId, staff_id, Number(amount), normalizedCurrency, cleanText(reason, 2000),
        actorIdOf(req), deduct_month || null, deduct_year || null, installments ?? 1, staff_id, req.tenantId]
    );
    if (!created.affectedRows) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Active employee not found' });
    }
    await writeAuditEvent({
      action: 'hr.advance.requested',
      entityType: 'salary_advance',
      entityId: id,
      metadata: { staff_id, amount: Number(amount), currency: normalizedCurrency, installments: installments ?? 1 },
      req,
      db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, staff_id, amount, recovered_amount, installments, currency, reason, status, deduct_month, deduct_year,
              approved_by, approved_at, created_at FROM salary_advances WHERE id=? AND tenant_id=?`, [id, req.tenantId]
    );
    await conn.commit();
    transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/advances/create]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// Finance-facing queue: exposes only approved/disbursed advance records and
// applies the accountant's forced branch scope. HR-only pending/rejected
// workflow remains on the HR endpoint above.
router.get('/api/admin/finance/salary-advances', requireAuth, requireAdminOrStaff, requirePermission('view_team_dues'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const branchSql = scope.branchId ? ' AND s.branch_id=?' : '';
    // ?paged=1: { rows, total, counts } a page at a time (?limit= default 50, most 200, ?offset=); the counts are by status over everything in reach.
    const paged = req.query.paged === '1';
    const reach = scope.branchId ? [req.tenantId, scope.branchId] : [req.tenantId];
    const [rows] = await pool.query(
      `SELECT a.id,a.staff_id,a.amount,a.recovered_amount,a.currency,a.reason,a.status,
              a.deduct_month,a.deduct_year,a.approved_at,a.disbursed_at,
              a.journal_entry_id,a.created_at,s.name AS staff_name,
              -- staff carries branch_id, not a branch name column; selecting
              -- one made the salary-advances list answer 500.
              s.branch_id,ap.name AS approved_by_name
         FROM salary_advances a
         JOIN staff s ON s.id=a.staff_id AND s.tenant_id=a.tenant_id
         LEFT JOIN staff ap ON ap.id=a.approved_by AND ap.tenant_id=a.tenant_id
        WHERE a.tenant_id=? AND a.status IN ('APPROVED','DISBURSED','DEDUCTED')${branchSql}
        ORDER BY FIELD(a.status,'APPROVED','DISBURSED','DEDUCTED'),a.created_at DESC,a.id DESC
        LIMIT ? OFFSET ?`,
      [...reach, paged ? parseLimit(req.query.limit, 50, 200) : 500, paged ? parseOffset(req.query.offset) : 0],
    );
    if (!paged) return res.json(rows);
    const [byStatus] = await pool.query(
      `SELECT a.status AS status, COUNT(*) AS n FROM salary_advances a JOIN staff s ON s.id=a.staff_id AND s.tenant_id=a.tenant_id
        WHERE a.tenant_id=? AND a.status IN ('APPROVED','DISBURSED','DEDUCTED')${branchSql} GROUP BY a.status`, reach);
    const counts = Object.fromEntries(byStatus.map(row => [row.status, Number(row.n) || 0]));
    const figures = await advanceFigures(`FROM salary_advances a JOIN staff s ON s.id=a.staff_id AND s.tenant_id=a.tenant_id WHERE a.tenant_id=?${branchSql}`, reach);
    res.json({ rows, total: Object.values(counts).reduce((sum, n) => sum + n, 0), counts, ...figures });
  } catch (e) {
    logger.error('[finance/salary-advances]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// Approve / reject advance
router.put('/api/admin/hr/advances/:advId/status', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_advances', 'branch_hr'), requireHr('manage', 'manage_advances'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { status, deduct_month, deduct_year } = req.body;
    const installments = installmentsOf(req.body.installments);
    if (installments === null) return res.status(400).json({ error: 'عدد شهور التقسيط من 1 لـ 24', code: 'ADVANCE_INSTALLMENTS' });
    if (status === 'DEDUCTED') {
      return res.status(409).json({
        error: 'Only a paid payroll run can deduct an advance',
        code: 'PAYROLL_SETTLEMENT_REQUIRED',
      });
    }
    if (!['APPROVED', 'REJECTED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'invalid status' });
    await conn.beginTransaction();
    transactionStarted = true;
    const [[advance]] = await conn.query(
      `SELECT id,staff_id,requested_by,status,amount,deduct_month,deduct_year
         FROM salary_advances WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.advId, req.tenantId]
    );
    if (!advance) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Advance not found' });
    }
    if (!(await staffInReach(conn, req, advance.staff_id))) {
      await conn.rollback(); transactionStarted = false;
      return outOfReach(res);
    }
    // An approved advance not paid out yet can be called off (2 Dec 2026: it could never be).
    const transitions = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['CANCELLED'] };
    if (!transitions[advance.status]?.includes(status)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: `Invalid advance transition: ${advance.status} → ${status}` });
    }
    const actorStaffId = String(actorIdOf(req) || '');
    const limits = status === 'APPROVED' ? await advanceLimits(conn, { tenantId: req.tenantId, staffId: advance.staff_id }) : null;
    const capRefusal = limits ? advanceCapRefusal(advance.amount, limits) : null;
    if (capRefusal) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json(capRefusal);
    }
    // Nobody approves an advance that is theirs. An advance one only raised for another employee is approved by someone else — except by the account that holds the owner's
    // powers (the ADMIN role, Walid, 28 Nov 2026: he records an advance for an employee and could not confirm it, and the answer said «لنفسك» about an advance that was not his).
    // 10 Dec 2026, the owner: «انا الادمن او وليد لازم ميظهرش الخطا دا ابدا» — the owner's powers approve any advance, whatever its size or whoever recorded it.
    if (status === 'APPROVED' && actorStaffId && !holdsOwnerPowers(req)) {
      const mine = String(advance.staff_id || '') === actorStaffId;
      const raisedByMe = String(advance.requested_by || '') === actorStaffId;
      if (mine || raisedByMe) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({ error: mine ? 'لا يجوز اعتماد سلفة لنفسك' : 'السلفة دي إنت اللي سجّلتها — لازم حد تاني يعتمدها', code: 'HR_SELF_APPROVAL' });
      }
    }
    const nextMonth = deduct_month ?? advance.deduct_month;
    const nextYear = deduct_year ?? advance.deduct_year;
    if (status === 'APPROVED' && !validPeriod(nextMonth, nextYear)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'Deduction month and year are required before approval' });
    }
    const [updated] = await conn.query(
      `UPDATE salary_advances SET status=?,
        approved_by=IF(?='APPROVED',?,IF(?='CANCELLED',approved_by,NULL)),approved_at=IF(?='APPROVED',NOW(),IF(?='CANCELLED',approved_at,NULL)),
        deduct_month=COALESCE(?,deduct_month), deduct_year=COALESCE(?,deduct_year), installments=COALESCE(?,installments)
       WHERE id=? AND tenant_id=?`,
      [status, status, actorIdOf(req), status, status, status, deduct_month || null, deduct_year || null, installments ?? null,
        req.params.advId, req.tenantId]
    );
    if (!updated.affectedRows) return res.status(404).json({ error: 'Advance not found' });
    const [[row]] = await conn.query(
      `SELECT id, staff_id, amount, recovered_amount, installments, currency, reason, status, deduct_month, deduct_year,
              approved_by, approved_at, created_at FROM salary_advances WHERE id=? AND tenant_id=?`,
      [req.params.advId, req.tenantId]
    );
    await writeAuditEvent({
      action: `hr.advance.${status.toLowerCase()}`,
      entityType: 'salary_advance',
      entityId: req.params.advId,
      severity: status === 'APPROVED' ? 'warning' : 'info',
      metadata: { staff_id: advance.staff_id, deduct_month: nextMonth || null, deduct_year: nextYear || null },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    createNotification('hr', status === 'APPROVED' ? 'اتوافق على طلب السلفة' : status === 'CANCELLED' ? 'اتلغت السلفة قبل صرفها' : 'اترفض طلب السلفة',
      `${Number(row.amount).toLocaleString('en-US')} ${row.currency}${status === 'APPROVED' && nextMonth ? ` — تتخصم من مرتب ${nextMonth}/${nextYear}` : ''}`,
      { advance_id: row.id, tab: 'staff_home' }, req.tenantId, advance.staff_id).catch(() => {});
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/advances/status]', e.message);
    hrError(res, e);
  } finally { conn.release(); }
});

router.put('/api/admin/hr/advances/:advId/disburse', requireAuth, requireAdminOrStaff, requirePermission('pay_salaries'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  let boxLock = null;
  try {
    const scope = resolveFinancialScope(req);
    // The money leaves a cash box (15 Nov 2026): it used to be booked as «cash» and leave every box as it was. Boxes are the main books', and a box change takes their lock.
    const boxName = String(req.body?.box || req.body?.method || '').trim();
    if (!boxName) return res.status(409).json({ error: 'اختار الخزنة اللي السلفة هتتصرف منها', code: 'ADVANCE_BOX_REQUIRED' });
    boxLock = await acquireBoxLock(conn, req.tenantId);
    if (!boxLock) return res.status(409).json(BOXES_BUSY);
    await conn.beginTransaction();
    transactionStarted = true;
    const [[advance]] = await conn.query(
      `SELECT a.id,a.staff_id,a.amount,a.currency,a.status,a.approved_by,s.name AS staff_name,
              s.branch_id
         FROM salary_advances a
         JOIN staff s ON s.id=a.staff_id AND s.tenant_id=a.tenant_id
        WHERE a.id=? AND a.tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.advId, req.tenantId]
    );
    if (!advance) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Advance not found' });
    }
    if (!financialRecordMatches(scope, advance)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Advance not found' });
    }
    const wrongBranch = payScopeRefusal(req, { staffBranchId: advance.branch_id, box: boxName });
    if (wrongBranch) { await conn.rollback(); transactionStarted = false; return res.status(wrongBranch.status).json(wrongBranch.body); }
    if (advance.status !== 'APPROVED') {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Only approved advances can be disbursed' });
    }
    const actorId = req.staffRecord?.id || req.user?.uid || null;
    // One person approves, another pays out (the owner's powers — the owner, the ADMIN role — may do both); and nobody pays out an advance that is theirs.
    if (!actorId || (String(actorId) === String(advance.approved_by || '') && !holdsOwnerPowers(req))) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'اللي اعتمد السلفة مش هو اللي يصرفها — لازم حد تاني يصرفها (فصل المهام)', code: 'ADVANCE_SOD' });
    }
    if (String(actorId) === String(advance.staff_id || '')) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يجوز صرف سلفة لنفسك', code: 'ADVANCE_SOD' });
    }
    const amountEgp = await toEgp(Number(advance.amount), advance.currency, req.tenantId);
    if (!Number.isFinite(amountEgp) || amountEgp <= 0) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Valid FX rate is required before disbursement', code: 'FX_RATE_REQUIRED' });
    }
    // The box's withdrawal posts the entry (receivable 1300 against cash 1100) and takes the amount out of the box, refusing an empty one.
    await conn.query(
      "INSERT IGNORE INTO tenant_chart_of_accounts (tenant_id, code, name, type) VALUES (?, '1300', 'سلف موظفين مدينة', 'asset')", [req.tenantId]);
    const taken = await withdraw(conn, {
      tenantId: req.tenantId, actor: req.staffRecord?.name || req.user?.email || 'system', today: dateOnlyInTimeZone(),
      input: {
        kind: 'other', accountCode: '1300', method: boxName, currency: advance.currency, amount: Number(advance.amount),
        note: `سلفة ${advance.staff_name}`, force: req.body?.force === true, forceReason: req.body?.forceReason, idempotencyKey: `advance-${advance.id}`.slice(0, 64),
      },
    });
    const journalId = taken.journalId;
    if (!journalId) throw new Error('Advance journal posting failed');
    await conn.query(
      `UPDATE salary_advances
          SET status='DISBURSED',disbursed_by=?,disbursed_at=NOW(),journal_entry_id=?,disbursement_no=?
        WHERE id=? AND tenant_id=?`,
      [actorId, journalId, await nextDisbursementNo(conn, { tenantId: req.tenantId }), advance.id, req.tenantId]
    );
    await writeAuditEvent({
      action: 'hr.advance.disbursed',
      entityType: 'salary_advance',
      entityId: advance.id,
      severity: 'critical',
      metadata: { staff_id: advance.staff_id, amount_egp: amountEgp, journal_entry_id: journalId },
      req,
      db: conn,
    });
    await logFinancialAudit({
      entityType: 'salary_advance',
      entityId: advance.id,
      action: 'disbursed',
      oldData: { status: 'APPROVED' },
      newData: { status: 'DISBURSED', journal_entry_id: journalId },
      amount: amountEgp,
      actor: req.user?.email || 'system',
      tenantId: req.tenantId,
      db: conn,
      strict: true,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, status: 'DISBURSED', journal_entry_id: journalId, amount_egp: amountEgp });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    // A refusal of the box (an empty one, a period closed) is the box's own answer, not a crash.
    if (e.statusCode && e.statusCode < 500 && e.code) return res.status(e.statusCode).json({ error: e.message, code: e.code });
    logger.error('[hr/advances/disburse]', e.message);
    hrError(res, e);
  } finally {
    await releaseBoxLock(conn, boxLock);
    conn.release();
  }
});

// Delete advance (admin, pending only)
router.delete('/api/admin/hr/advances/:advId', requireAuth, requireAdminOrStaff, requirePermission('manage_advances'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction();
    transactionStarted = true;
    const [[advance]] = await conn.query(
      `SELECT id,staff_id,status FROM salary_advances
        WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.advId, req.tenantId]
    );
    if (!advance || advance.status !== 'PENDING') {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Pending advance not found' });
    }
    await writeAuditEvent({
      action: 'hr.advance.deleted',
      entityType: 'salary_advance',
      entityId: advance.id,
      severity: 'warning',
      metadata: { staff_id: advance.staff_id },
      req,
      db: conn,
    });
    await conn.query('DELETE FROM salary_advances WHERE id=? AND tenant_id=?', [advance.id, req.tenantId]);
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/advances/delete]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// ══════════════════════════════════════════════════════════════
// HR v15 — Disciplinary Records
// ══════════════════════════════════════════════════════════════

router.get('/api/admin/hr/disciplinary', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const { staff_id } = req.query;
    let sql = `SELECT d.*, s.name AS staff_name, s.role, s.image,
        i.name AS issued_by_name, ${DEDUCTION_COLUMNS}
      -- disciplinary_records has no deleted_at column, so the WHERE below used
      -- to reference one and the whole list answered 500. Withdrawing a record
      -- deletes the row outright (see the DELETE route), so there is nothing to
      -- filter out here.
      FROM disciplinary_records d
      JOIN staff s ON s.id=d.staff_id AND s.tenant_id=d.tenant_id
      LEFT JOIN staff i ON i.id=d.issued_by AND i.tenant_id=d.tenant_id
      ${DEDUCTION_JOIN}
      WHERE d.tenant_id=?`;
    const params = [req.tenantId];
    if (staff_id) { sql += ' AND d.staff_id=?'; params.push(staff_id); }
    // ?paged=1 answers { rows, total, counts } a page at a time (?limit= default 50, most 200, ?offset=): the lists held the newest 500 and the screens counted those.
    const paged = req.query.paged === '1';
    const [rows] = await pool.query(`${sql} ORDER BY d.created_at DESC, d.id DESC LIMIT ? OFFSET ?`, [...params, paged ? parseLimit(req.query.limit, 50, 200) : 500, paged ? parseOffset(req.query.offset) : 0]);
    const shown = rows.map(row => shownDeduction(req, row));
    if (!paged) return res.json(shown);
    const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${sql.slice(sql.search(/FROM (disciplinary_records|employee_documents) d/))}`, params);
    // How many are open, over every record (not the staff filter, not the page).
    const [[open]] = await pool.query("SELECT COUNT(*) AS n FROM disciplinary_records WHERE tenant_id=? AND status='open'", [req.tenantId]);
    res.json({ rows: shown, total: Number(total.n) || 0, counts: { open: Number(open.n) || 0 } });
  } catch (e) { hrError(res, e); }
});

router.post('/api/admin/hr/disciplinary', requireAuth, requireAdminOrStaff, requirePermission('manage_disciplinary'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { staff_id, type, severity, title, description, incident_date, action_taken } = req.body;
    const normalizedType = type || 'warning';
    const normalizedSeverity = severity || 'medium';
    if (!staff_id || !cleanText(title, 300)) return res.status(400).json({ error: 'staff_id and title required' });
    if (!DISCIPLINARY_TYPES.has(normalizedType)
        || !DISCIPLINARY_SEVERITIES.has(normalizedSeverity)
        || !validDate(incident_date)) {
      return res.status(400).json({ error: 'Invalid disciplinary type, severity, or incident date' });
    }
    const asked = value => value != null && value !== '';
    const withDeduction = asked(req.body.deduction_amount) || asked(req.body.deduction_days);
    if (withDeduction && isSelfMutation(req, staff_id)) return res.status(409).json({ error: 'لا يجوز إضافة مكافأة أو خصم لنفسك', code: 'HR_SELF_MUTATION' });
    const id = uuidv4();
    await conn.beginTransaction();
    transactionStarted = true;
    const [created] = await conn.query(
      `INSERT INTO disciplinary_records (id, tenant_id, staff_id, type, severity, title, description, incident_date, action_taken, issued_by)
       SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL)`,
      [id, req.tenantId, staff_id, normalizedType, normalizedSeverity, cleanText(title, 300),
        cleanText(description, 5000), incident_date || null, cleanText(action_taken, 5000),
        req.staffRecord?.id || null, staff_id, req.tenantId]
    );
    if (!created.affectedRows) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Employee not found' });
    }
    let deduction = null;
    if (withDeduction) {
      // Dated in the month of what happened (the first open month from there); priced, checked and approved as the manager's penalty is.
      const month = /^\d{4}-\d{2}/.test(String(incident_date || '')) ? String(incident_date) : dateOnlyInTimeZone();
      deduction = await createDeduction(conn, {
        tenantId: req.tenantId, staffId: staff_id, month: Number(month.slice(5, 7)), year: Number(month.slice(0, 4)),
        amount: req.body.deduction_amount, days: req.body.deduction_days, reason: `جزاء: ${cleanText(title, 300)}`, source: DISCIPLINARY_SOURCE, id,
        createdBy: req.staffRecord?.id || null, actor: actorIdOf(req), approved: holdsOwnerPowers(req), notAdvance: req.body.notAdvance === true,
      });
      if (deduction.refusal) { await conn.rollback(); transactionStarted = false; return res.status(deduction.refusal.statusCode).json(deduction.refusal.body); }
    }
    await writeAuditEvent({
      action: 'hr.disciplinary.issued',
      entityType: 'disciplinary_record',
      entityId: id,
      severity: normalizedSeverity === 'high' ? 'critical' : 'warning',
      metadata: { staff_id, type: normalizedType, severity: normalizedSeverity, ...(deduction ? { deduction: deduction.amount, deduction_status: deduction.status, month: deduction.month, year: deduction.year } : {}) },
      req,
      db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT d.id, d.staff_id, d.type, d.severity, d.title, d.description, d.incident_date, d.action_taken,
              d.issued_by, d.acknowledged_at, d.acknowledged_by, d.status, d.created_at, ${DEDUCTION_COLUMNS}
       FROM disciplinary_records d ${DEDUCTION_JOIN} WHERE d.id=? AND d.tenant_id=?`, [id, req.tenantId]
    );
    await conn.commit();
    transactionStarted = false;
    res.json(shownDeduction(req, row));
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/disciplinary/create]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

router.put('/api/admin/hr/disciplinary/:recId', requireAuth, requireAdminOrStaff, requirePermission('manage_disciplinary'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction();
    transactionStarted = true;
    const [[record]] = await conn.query(
      `SELECT id,staff_id,type,severity,status,acknowledged_at
         FROM disciplinary_records
        WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.recId, req.tenantId]
    );
    if (!record) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Record not found' });
    }
    const contentFields = ['type','severity','title','description','incident_date','action_taken'];
    if ((record.acknowledged_at || record.status !== 'open')
        && contentFields.some(field => req.body[field] !== undefined)) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({
        error: 'Acknowledged or progressed records are immutable',
        code: 'DISCIPLINARY_IMMUTABLE',
      });
    }
    if ((req.body.type !== undefined && !DISCIPLINARY_TYPES.has(req.body.type))
        || (req.body.severity !== undefined && !DISCIPLINARY_SEVERITIES.has(req.body.severity))
        || (req.body.incident_date !== undefined && !validDate(req.body.incident_date))) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: 'Invalid disciplinary fields' });
    }
    if (req.body.status !== undefined && !(record.status === 'appealed' && req.body.status === 'resolved')) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({ error: 'Invalid status transition' });
    }
    const fields = [...contentFields, 'status'];
    const sets = []; const vals = [];
    for (const field of fields) {
      if (req.body[field] === undefined) continue;
      sets.push(`${field}=?`);
      vals.push(field === 'title' ? cleanText(req.body[field], 300)
        : ['description', 'action_taken'].includes(field) ? cleanText(req.body[field], 5000)
          : req.body[field]);
    }
    // The record stays as it was issued; its money can be taken back while its month is open — by whoever may decide on deductions once it was approved.
    const cancelDeduction = req.body.cancel_deduction === true;
    if (cancelDeduction) {
      const [[current]] = await conn.query('SELECT status FROM employee_bonuses WHERE id=? AND tenant_id=? AND source=?', [record.id, req.tenantId, DISCIPLINARY_SOURCE]);
      const refused = isSelfMutation(req, record.staff_id) ? { statusCode: 409, body: { error: 'لا يجوز إلغاء خصم عليك بنفسك', code: 'HR_SELF_MUTATION' } }
        : current?.status === 'APPROVED' && !holdsOwnerPowers(req) && !hasPermission(req.staffRecord, 'manage_bonuses')
          ? { statusCode: 403, body: { error: 'الخصم اتعتمد — إلغاؤه محتاج صلاحية المكافآت والخصومات', required: 'manage_bonuses' } }
          : (await cancelDisciplinaryDeduction(conn, { tenantId: req.tenantId, recordId: record.id, actor: actorIdOf(req) })).refusal;
      if (refused) { await conn.rollback(); transactionStarted = false; return res.status(refused.statusCode).json(refused.body); }
    }
    if (!sets.length && !cancelDeduction) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: 'nothing to update' });
    }
    sets.push('updated_at=NOW()');
    vals.push(req.params.recId, req.tenantId);
    await conn.query(`UPDATE disciplinary_records SET ${sets.join(',')} WHERE id=? AND tenant_id=?`, vals);
    await writeAuditEvent({
      action: req.body.status === 'resolved' ? 'hr.disciplinary.resolved' : 'hr.disciplinary.updated',
      entityType: 'disciplinary_record',
      entityId: record.id,
      severity: 'warning',
      metadata: { staff_id: record.staff_id, changed_fields: fields.filter(field => req.body[field] !== undefined), ...(cancelDeduction ? { deduction_cancelled: true } : {}) },
      req,
      db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT d.id, d.staff_id, d.type, d.severity, d.title, d.description, d.incident_date, d.action_taken,
              d.issued_by, d.acknowledged_at, d.acknowledged_by, d.status, d.created_at, ${DEDUCTION_COLUMNS}
       FROM disciplinary_records d ${DEDUCTION_JOIN} WHERE d.id=? AND d.tenant_id=?`, [req.params.recId, req.tenantId]
    );
    await conn.commit();
    transactionStarted = false;
    res.json(shownDeduction(req, row));
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/disciplinary/update]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// Legacy admin endpoint intentionally fails closed; acknowledgement belongs to the employee.
router.put('/api/admin/hr/disciplinary/:recId/acknowledge', requireAuth, requireAdminOrStaff, requirePermission('manage_disciplinary'), async (req, res) => {
  res.status(409).json({
    error: 'Employee self-service acknowledgement required',
    code: 'EMPLOYEE_ACK_REQUIRED',
  });
});

router.delete('/api/admin/hr/disciplinary/:recId', requireAuth, requireAdminOrStaff, requirePermission('manage_disciplinary'), async (req, res) => {
  res.status(409).json({
    error: 'Disciplinary records are immutable audit records',
    code: 'DISCIPLINARY_IMMUTABLE',
  });
});

// ══════════════════════════════════════════════════════════════
// HR v15 — Employee Documents Vault
// ══════════════════════════════════════════════════════════════

router.get('/api/admin/hr/documents', requireAuth, requireAdminOrStaff, requirePermission('view_staff_documents'), async (req, res) => {
  try {
    const { staff_id } = req.query;
    // The DELETE route soft-deletes into deleted_at and both sibling readers
    // filter it; this one did not, so the two views disagreed permanently — the
    // employee's own list dropped the document and the admin's kept it.
    let sql = `SELECT d.*, u.name AS uploaded_by_name
      FROM employee_documents d LEFT JOIN staff u ON u.id=d.uploaded_by AND u.tenant_id=d.tenant_id
      WHERE d.tenant_id=? AND d.deleted_at IS NULL`;
    const params = [req.tenantId];
    if (staff_id) { sql += ' AND d.staff_id=?'; params.push(staff_id); }
    // ?paged=1 answers { rows, total, counts } a page at a time (?limit= default 50, most 200, ?offset=): the lists held the newest 500 and the screens counted those.
    const paged = req.query.paged === '1';
    const [rows] = await pool.query(`${sql} ORDER BY d.created_at DESC, d.id DESC LIMIT ? OFFSET ?`, [...params, paged ? parseLimit(req.query.limit, 50, 200) : 500, paged ? parseOffset(req.query.offset) : 0]);
    if (!paged) return res.json(rows);
    const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${sql.slice(sql.search(/FROM (disciplinary_records|employee_documents) d/))}`, params);
    res.json({ rows, total: Number(total.n) || 0 });
  } catch (e) { hrError(res, e); }
});

router.post('/api/admin/hr/documents', requireAuth, requireAdminOrStaff, requirePermission('manage_hr_documents'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { staff_id, title, category, file_url, file_name, expiry_date } = req.body;
    const normalizedCategory = category || 'other';
    const normalizedUrl = safeDocumentUrl(file_url);
    if (!staff_id || !cleanText(title, 300)) return res.status(400).json({ error: 'staff_id and title required' });
    if (!DOCUMENT_CATEGORIES.has(normalizedCategory) || normalizedUrl === false || !validDate(expiry_date)) {
      return res.status(400).json({ error: 'Invalid document category, URL, or expiry date' });
    }
    const id = uuidv4();
    await conn.beginTransaction();
    transactionStarted = true;
    const [created] = await conn.query(
      `INSERT INTO employee_documents (id, tenant_id, staff_id, title, category, file_url, file_name, expiry_date, uploaded_by)
       SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL)`,
      [id, req.tenantId, staff_id, cleanText(title, 300), normalizedCategory, normalizedUrl,
        cleanText(file_name, 300), expiry_date || null, req.staffRecord?.id || null, staff_id, req.tenantId]
    );
    if (!created.affectedRows) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Employee not found' });
    }
    await writeAuditEvent({
      action: 'hr.document.created',
      entityType: 'employee_document',
      entityId: id,
      metadata: { staff_id, category: normalizedCategory },
      req,
      db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, staff_id, title, category, file_url, file_name, expiry_date, uploaded_by, created_at
       FROM employee_documents WHERE id=? AND tenant_id=?`, [id, req.tenantId]
    );
    await conn.commit();
    transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/documents/create]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

router.delete('/api/admin/hr/documents/:docId', requireAuth, requireAdminOrStaff, requirePermission('manage_hr_documents'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction();
    transactionStarted = true;
    const [deleted] = await conn.query(
      `UPDATE employee_documents SET deleted_at=NOW(),deleted_by=?
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL`,
      [req.staffRecord?.id || null, req.params.docId, req.tenantId]
    );
    if (!deleted.affectedRows) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Document not found' });
    }
    await writeAuditEvent({
      action: 'hr.document.deleted',
      entityType: 'employee_document',
      entityId: req.params.docId,
      severity: 'warning',
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/documents/delete]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// Self-service: get own advances + disciplinary (read-only)
router.get('/api/staff/me/advances', requireAuth, async (req, res) => {
  try {
    const staff = await _resolveStaffByUser(req);
    if (!staff) return res.json([]);
    const [rows] = await pool.query(
      `SELECT a.*, ap.name AS approved_by_name
       FROM salary_advances a LEFT JOIN staff ap ON ap.id=a.approved_by AND ap.tenant_id=a.tenant_id
       WHERE a.staff_id=? AND a.tenant_id=? ORDER BY a.created_at DESC`,
      [staff.id, req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Self-service: submit own advance request
router.post('/api/staff/me/advances', requireAuth, async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const staff = await _resolveStaffByUser(req);
    if (!staff) return res.status(403).json({ error: 'Staff record not found' });
    const { amount, currency, reason } = req.body;
    const normalizedCurrency = cleanCurrency(currency);
    if (!validMoney(amount)) {
      return res.status(400).json({ error: 'Positive amount required' });
    }
    if (!CURRENCIES.has(normalizedCurrency)) return res.status(400).json({ error: 'Unsupported currency' });
    const id = uuidv4();
    await conn.beginTransaction();
    transactionStarted = true;
    await conn.query(
      `INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, reason, requested_by)
       VALUES (?,?,?,?,?,?,?)`,
      [id, req.tenantId, staff.id, Number(amount), normalizedCurrency, cleanText(reason, 2000), staff.id]
    );
    await writeAuditEvent({
      action: 'hr.advance.requested',
      entityType: 'salary_advance',
      entityId: id,
      metadata: { staff_id: staff.id, amount: Number(amount), currency: normalizedCurrency },
      req,
      db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, staff_id, amount, recovered_amount, installments, currency, reason, status, deduct_month, deduct_year,
              approved_by, approved_at, created_at FROM salary_advances WHERE id=? AND tenant_id=?`, [id, req.tenantId]
    );
    await conn.commit();
    transactionStarted = false;
    // HR heard about a leave request and nothing at all about an advance.
    createNotification('hr', 'طلب سلفة',
      `${staff.name || 'موظف'} — ${Number(amount).toLocaleString('en-US')} ${normalizedCurrency}`,
      { advance_id: id, staff_id: staff.id, tab: 'hr' }, req.tenantId).catch(() => {});
    void notifyBranchManagers(pool, {
      tenantId: req.tenantId, staffId: staff.id, title: 'طلب سلفة',
      message: `${staff.name || 'موظف'} — ${Number(amount).toLocaleString('en-US')} ${normalizedCurrency}`,
      data: { advance_id: id, staff_id: staff.id, tab: 'hr' },
    });
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/advances/self-create]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

router.get('/api/staff/me/disciplinary', requireAuth, async (req, res) => {
  try {
    const staff = await _resolveStaffByUser(req);
    if (!staff) return res.json([]);
    const [rows] = await pool.query(
      `SELECT d.id,d.type,d.severity,d.title,d.description,d.incident_date,d.action_taken,d.appeal_note,
              d.acknowledged_at,d.status,d.created_at,d.updated_at, ${DEDUCTION_COLUMNS}
         FROM disciplinary_records d ${DEDUCTION_JOIN}
        WHERE d.staff_id=? AND d.tenant_id=? ORDER BY d.created_at DESC`,
      [staff.id, req.tenantId]
    );
    res.json(rows);
  } catch (e) {
    logger.error('[hr/disciplinary/self-list]', e.message);
    hrError(res, e);
  }
});

router.put('/api/staff/me/disciplinary/:recId/acknowledge', requireAuth, async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const staff = await _resolveStaffByUser(req);
    if (!staff) return res.status(403).json({ error: 'Staff record not found' });
    await conn.beginTransaction();
    transactionStarted = true;
    const [[record]] = await conn.query(
      `SELECT id,status FROM disciplinary_records
        WHERE id=? AND tenant_id=? AND staff_id=? LIMIT 1 FOR UPDATE`,
      [req.params.recId, req.tenantId, staff.id]
    );
    if (!record) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Record not found' });
    }
    if (record.status !== 'open') {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({ error: 'Record cannot be acknowledged in its current status' });
    }
    await conn.query(
      `UPDATE disciplinary_records
          SET acknowledged_at=NOW(),acknowledged_by=?,status='acknowledged',updated_at=NOW()
        WHERE id=? AND tenant_id=?`,
      [staff.id, record.id, req.tenantId]
    );
    await writeAuditEvent({
      action: 'hr.disciplinary.acknowledged',
      entityType: 'disciplinary_record',
      entityId: record.id,
      metadata: { staff_id: staff.id },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/disciplinary/acknowledge]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

router.put('/api/staff/me/disciplinary/:recId/appeal', requireAuth, async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const staff = await _resolveStaffByUser(req);
    const appealNote = cleanText(req.body?.appeal_note, 5000);
    if (!staff) return res.status(403).json({ error: 'Staff record not found' });
    if (!appealNote) return res.status(400).json({ error: 'appeal_note required' });
    await conn.beginTransaction();
    transactionStarted = true;
    const [[record]] = await conn.query(
      `SELECT id,status FROM disciplinary_records
        WHERE id=? AND tenant_id=? AND staff_id=? LIMIT 1 FOR UPDATE`,
      [req.params.recId, req.tenantId, staff.id]
    );
    if (!record) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Record not found' });
    }
    if (!['open', 'acknowledged'].includes(record.status)) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({ error: 'Record cannot be appealed in its current status' });
    }
    await conn.query(
      `UPDATE disciplinary_records SET status='appealed',appeal_note=?,updated_at=NOW()
        WHERE id=? AND tenant_id=?`,
      [appealNote, record.id, req.tenantId]
    );
    await writeAuditEvent({
      action: 'hr.disciplinary.appealed',
      entityType: 'disciplinary_record',
      entityId: record.id,
      severity: 'warning',
      metadata: { staff_id: staff.id },
      req,
      db: conn,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/disciplinary/appeal]', e.message);
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// Self-service: get own documents
router.get('/api/staff/me/documents', requireAuth, async (req, res) => {
  try {
    const staff = await _resolveStaffByUser(req);
    if (!staff) return res.json([]);
    const [rows] = await pool.query(
      `SELECT id, staff_id, title, category, file_url, file_name, expiry_date, uploaded_by, created_at
       FROM employee_documents
       WHERE staff_id=? AND tenant_id=? AND deleted_at IS NULL ORDER BY created_at DESC`,
      [staff.id, req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// ══════════════════════════════════════════════════════════════
// HR v16 — Instructor Rates
// ══════════════════════════════════════════════════════════════

module.exports = router;
