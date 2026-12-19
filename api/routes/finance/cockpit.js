'use strict';
// The finance cockpit's live figures.
// One part of routes/finance.js, which puts the parts back together in order.
const { Router } = require('express');
const { loadExpenseCategories, mergeByCategoryLabel, expenseCategoryLabel } = require('../../lib/expenseCategories');
const { paymentEgpSql } = require('../../lib/paymentEgp');
const { WAITING_PAYMENT_SQL } = require('../../lib/waitingReview');
const { collectedMoney } = require('../../lib/collectedMoney');
const { sqlCairoWall } = require('../../lib/dates');
const { leadBranchFor } = require('../../lib/branches');
const {
  pool,
  requireAuth,
  requireAdminOrStaff,
  requirePermission,
  resolveFinancialScope,
  addDaysToDateOnly,
  dateOnlyInTimeZone,
  cairoDayStartUtc,
  monthRange,
  sqlCairoToday,
  logger,
} = require('./_shared');

const router = Router();

// IP-whitelist enforcement moved to a global, opt-in guard in server.js
// (adminIpWhitelistGuard) — it reads the ip_whitelist table the UI writes to,
// scopes to /api/admin/*, exempts the management route, and is env-gated. The old
// middleware here read a different store (site_config.admin_ip_whitelist) and only
// guarded the management route itself — a self-lockout footgun — so it was removed.


// ═══════════════════════════════════════════════════════════════════════════
// ── FINANCIAL COCKPIT — live dashboard data from DB (not SiteDataContext) ──
// ═══════════════════════════════════════════════════════════════════════════
router.get('/api/admin/finance/cockpit', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const journalScopeSql = scope.branchId ? ' AND je.branch_id=?' : '';
    const paymentScopeSql = scope.branchId ? ' AND branch_id=?' : '';
    const paymentAliasScopeSql = scope.branchId ? ' AND p.branch_id=?' : '';
    const expenseScopeSql = scope.branchId ? ' AND branch_id=?' : '';
    const now = new Date();
    const today = dateOnlyInTimeZone(now);
    const todayUtc = new Date(`${today}T00:00:00.000Z`);
    const weekStart = addDaysToDateOnly(today, -todayUtc.getUTCDay());
    const currentMonth = monthRange(today);
    const monthStart = currentMonth.startDate;
    // The payments, expenses and leads below are UTC instants; the month is Cairo days (same bounds as the dashboard's revenue).
    // The journal's entry_date is a plain date and keeps the date-only bounds.
    const monthStartUtc = cairoDayStartUtc(monthStart);
    const monthEndUtc = cairoDayStartUtc(currentMonth.endDate);
    const prevMonth = monthRange(addDaysToDateOnly(monthStart, -1));
    const prevMonthStart = prevMonth.startDate;
    const prevMonthEnd = prevMonth.endDate;

    // ── Revenue snapshots ──────────────────────────────────────────────
    // The money in less the money back, from the payments register — the reading the boxes and the period statement use (lib/collectedMoney.js), so the same
    // day shows the same figure everywhere. It was the journal's revenue accounts (2 Dec 2026 live test: the cockpit disagreed with the boxes and went negative
    // where postings were missing); the journal's own figure is still given, under books, beside it.
    const moneyBetween = (startDay, endDay) => collectedMoney(pool, {
      tenantId: req.tenantId, start: cairoDayStartUtc(startDay), end: cairoDayStartUtc(endDay), branchId: scope.branchId || null,
    });
    const tomorrow = addDaysToDateOnly(today, 1);
    const [todayMoney, weekMoney, monthMoney, prevMoney] = await Promise.all([
      moneyBetween(today, tomorrow), moneyBetween(weekStart, tomorrow), moneyBetween(monthStart, currentMonth.endDate), moneyBetween(prevMonthStart, prevMonthEnd),
    ]);
    const todayRev = { v: todayMoney.net }; const weekRev = { v: weekMoney.net }; const monthRev = { v: monthMoney.net }; const prevRev = { v: prevMoney.net };
    const [[journalMonth]] = await pool.query(
      `SELECT COALESCE(SUM(jel.credit-jel.debit),0) AS v
         FROM journal_entries je
         JOIN journal_entry_lines jel ON jel.entry_id=je.id
        WHERE je.tenant_id=? AND je.entry_date>=? AND je.entry_date<?${journalScopeSql} AND jel.account_code LIKE '4%'`,
      scope.branchId ? [req.tenantId, monthStart, currentMonth.endDate, scope.branchId] : [req.tenantId, monthStart, currentMonth.endDate]);

    // ── Expense this month — the expenses register, as the statement reads it ──
    const [[monthExp]] = await pool.query(
      `SELECT COALESCE(SUM(amount_egp),0) AS v FROM expenses
        WHERE tenant_id=? AND deleted_at IS NULL AND date>=? AND date<?${expenseScopeSql}`,
      scope.branchId ? [req.tenantId, monthStartUtc, monthEndUtc, scope.branchId] : [req.tenantId, monthStartUtc, monthEndUtc]
    );

    // ── Revenue forecast: project month based on days elapsed ──────────
    const dayOfMonth = Number(today.slice(8, 10));
    const daysInMonth = Number(addDaysToDateOnly(currentMonth.endDate, -1).slice(8, 10));
    const forecast = dayOfMonth > 0 ? Math.round((parseFloat(monthRev.v) / dayOfMonth) * daysInMonth) : 0;

    // ── 12-month trend — the same register, month by month (Cairo months) ──
    const trendStartUtc = cairoDayStartUtc(`${addDaysToDateOnly(monthStart, -330).slice(0, 7)}-01`);
    const [trend12] = await pool.query(`
      SELECT DATE_FORMAT(${sqlCairoWall('p.date')},'%Y-%m') AS month,
             COALESCE(SUM(${paymentEgpSql('p')}),0) AS revenue,
             COUNT(*) AS txn_count
      FROM payments p
      WHERE p.tenant_id=? AND p.status='paid' AND p.deleted_at IS NULL
        AND p.date>=? ${paymentAliasScopeSql}
      GROUP BY month ORDER BY month ASC
    `, scope.branchId ? [req.tenantId, trendStartUtc, scope.branchId] : [req.tenantId, trendStartUtc]);

    // ── Top 5 courses by revenue this month ───────────────────────────
    const [topCourses] = await pool.query(`
      SELECT COALESCE(c.title_ar, c.title, p.item_title, p.payment_type, 'غير محدد') AS name,
             SUM(${paymentEgpSql('p')}) AS revenue, COUNT(*) AS cnt
      FROM payments p
      LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
      WHERE p.tenant_id=? AND p.date >= ? AND p.status='paid' AND p.deleted_at IS NULL${paymentAliasScopeSql}
      GROUP BY p.course_id ORDER BY revenue DESC LIMIT 5
    `, scope.branchId ? [req.tenantId, monthStartUtc, scope.branchId] : [req.tenantId, monthStartUtc]);

    // ── Top 5 staff by revenue collected this month ────────────────────
    const [topStaff] = await pool.query(`
      SELECT COALESCE(s.name, p.staff_name, 'غير محدد') AS name,
             SUM(${paymentEgpSql('p')}) AS collected, COUNT(*) AS deals
      FROM payments p
      LEFT JOIN staff s ON s.id = p.staff_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id=? AND p.date >= ? AND p.status='paid' AND p.deleted_at IS NULL AND p.staff_id IS NOT NULL${paymentAliasScopeSql}
      GROUP BY p.staff_id ORDER BY collected DESC LIMIT 5
    `, scope.branchId ? [req.tenantId, monthStartUtc, scope.branchId] : [req.tenantId, monthStartUtc]);

    // ── Revenue by payment method this month ───────────────────────────
    const [byMethod] = await pool.query(`
      SELECT COALESCE(payment_method,'غير محدد') AS method,
             SUM(${paymentEgpSql('payments')}) AS revenue
      FROM payments
      WHERE tenant_id=? AND date >= ? AND status='paid' AND deleted_at IS NULL${paymentScopeSql}
      GROUP BY payment_method ORDER BY revenue DESC
    `, scope.branchId ? [req.tenantId, monthStartUtc, scope.branchId] : [req.tenantId, monthStartUtc]);

    // ── Paid this month and not in the books ───────────────────────────
    // The revenue, expense and trend figures above are read from the journal; the top lists and the methods from
    // payments. A payment that never reached the journal (a failed posting, one from before postings existed) is in
    // the second and not the first, and the screen contradicted itself with nothing saying why. This counts them.
    const [[unposted]] = await pool.query(`
      SELECT COUNT(*) AS n, COALESCE(SUM(${paymentEgpSql('p')}),0) AS v
      FROM payments p
      WHERE p.tenant_id=? AND p.status='paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?
        AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id=p.tenant_id AND je.ref_type='payment' AND je.ref_id=p.id)${paymentAliasScopeSql}
    `, scope.branchId ? [req.tenantId, monthStartUtc, monthEndUtc, scope.branchId] : [req.tenantId, monthStartUtc, monthEndUtc]);

    // ── Expense by category this month ────────────────────────────────
    const [byCategory] = await pool.query(`
      SELECT category, SUM(amount_egp) AS total
      FROM expenses
      WHERE tenant_id=? AND deleted_at IS NULL AND date >= ?${expenseScopeSql}
      GROUP BY category ORDER BY total DESC
    `, scope.branchId ? [req.tenantId, monthStartUtc, scope.branchId] : [req.tenantId, monthStartUtc]);

    // ── Budget utilization ─────────────────────────────────────────────
    const curMonthLabel = today.slice(0, 7);
    const budgetBranchId = scope.branchId || 'branch-all';
    const [budgets] = await pool.query(`
      SELECT category, budgeted_amount AS limit_amount
      FROM budgets WHERE tenant_id=? AND branch_id=? AND month = ?
    `, [req.tenantId, budgetBranchId, curMonthLabel]);
    const categoryList = await loadExpenseCategories(req.tenantId);

    // ── Cross-section: Leads ───────────────────────────────────────────
    // A lead's branch is its own `branch` (lib/branches.js leadBranchFor), the one the lead lists show it under.
    const leadBranch = scope.branchId ? leadBranchFor(scope.branchId) : null;
    const [[leadsConverted]] = await pool.query(`
      SELECT COUNT(*) AS n FROM leads
      WHERE tenant_id=? AND status='converted' AND created_at>=? AND created_at<?
        ${scope.branchId ? 'AND branch=?' : ''}
    `, scope.branchId
      ? [req.tenantId, monthStartUtc, monthEndUtc, leadBranch]
      : [req.tenantId, monthStartUtc, monthEndUtc]);
    const [[leadsTotal]] = await pool.query(`
      SELECT COUNT(*) AS n FROM leads
      WHERE tenant_id=? AND created_at>=? AND created_at<?
        ${scope.branchId ? 'AND branch=?' : ''}
    `, scope.branchId
      ? [req.tenantId, monthStartUtc, monthEndUtc, leadBranch]
      : [req.tenantId, monthStartUtc, monthEndUtc]);

    // ── Cross-section: posted payroll expense this month ───────────────
    // The ledger is authoritative here. Summing payroll_items.net_salary
    // included unapproved/cancelled runs and omitted employer/statutory cost.
    // Every line on the salaries account counts, whatever posted it (13 Dec 2026, the owner: «المفروض تتحسب المرتبات»): a salary
    // paid out of a box, a payroll run paid from a box and a salaries expense post as box withdrawals or expenses, not as 'payroll',
    // so only advances and deductions were counted; a cancelled withdrawal credits the same account and takes itself back out.
    const [[payrollCost]] = await pool.query(`
      SELECT COALESCE(SUM(jel.debit-jel.credit), 0) AS v
      FROM journal_entries je
      JOIN journal_entry_lines jel ON jel.entry_id=je.id
      WHERE je.tenant_id=?
        AND je.entry_date>=? AND je.entry_date<?
        AND jel.account_code='5100'
        ${scope.branchId ? 'AND je.branch_id=?' : ''}
    `, scope.branchId
      ? [req.tenantId, monthStart, currentMonth.endDate, scope.branchId]
      : [req.tenantId, monthStart, currentMonth.endDate]);

    // ── Cross-section: Daqqi revenue this month ────────────────────────
    // By the branch the money was taken at — what the branch P&L and the team report read.
    // It read `source='daqqi'`, which only the schedule's own payment dialog sets, so a Dokki
    // client who paid through their page, a booking or a lead's «حجز ودفع» was not counted.
    const [[daqqiRev]] = await pool.query(`
      SELECT COALESCE(SUM(${paymentEgpSql('p')}),0) AS v
      FROM payments p
      WHERE p.tenant_id=? AND p.date >= ? AND p.status='paid' AND p.deleted_at IS NULL AND p.branch='DAQQI'${paymentAliasScopeSql}
    `, scope.branchId ? [req.tenantId, monthStartUtc, scope.branchId] : [req.tenantId, monthStartUtc]);
    // And the Tagamoa branch beside it, read the same way.
    const [[tagamoaRev]] = await pool.query(`
      SELECT COALESCE(SUM(${paymentEgpSql('p')}),0) AS v
      FROM payments p
      WHERE p.tenant_id=? AND p.date >= ? AND p.status='paid' AND p.deleted_at IS NULL AND p.branch='TAGAMOA'${paymentAliasScopeSql}
    `, scope.branchId ? [req.tenantId, monthStartUtc, scope.branchId] : [req.tenantId, monthStartUtc]);

    // ── Alerts ─────────────────────────────────────────────────────────
    const [[pendingProofs]] = await pool.query(
      `SELECT COUNT(*) AS n FROM payment_proofs WHERE tenant_id=? AND status='pending'${paymentScopeSql}`,
      scope.branchId ? [req.tenantId, scope.branchId] : [req.tenantId]
    );
    const [[pendingReviews]] = await pool.query(
      // A waiting payment of no amount (a reconciliation stub) cannot be confirmed and is in no review list: it is not counted as waiting (14 Nov 2026).
      `SELECT COUNT(*) AS n FROM payments p WHERE p.tenant_id=? AND ${WAITING_PAYMENT_SQL('p')}${paymentScopeSql}`,
      scope.branchId ? [req.tenantId, scope.branchId] : [req.tenantId]
    );
    // The whole company's count is the orders page's review tab's (lib/waitingReview.js): the new clients' requests and the site's orders waiting too (6 Dec 2026, R4).
    // A branch's view keeps its own payments: a request carries no branch until it is approved.
    if (!scope.branchId) pendingReviews.n = (await require('../../lib/waitingReview').waitingReview(pool, { tenantId: req.tenantId })).total;
    // Any unpaid instalment whose date has passed — not the one at index
    // paid_count.
    //
    // paid_count is a count, and the pay route accepts any index, so
    // instalments can be settled out of order. A plan due 1 July and 1 December
    // whose customer prepaid December read due_dates[1] — December, not yet due
    // — and the July entry, months overdue, was never counted. The AR-aging
    // screen walks every entry and did list it, so the cockpit alert and that
    // screen disagreed. This is that same walk: an entry counts as unpaid when
    // neither its paid date nor its payment id is set.
    // Read from the entries (lib/installmentEntries.js): the plans' arrays come parsed from the driver, and parsing them a second time failed on every
    // plan — the alert was always 0 and 90,000 plans took ten seconds (1 Dec 2026).
    const [[overdueInst]] = await pool.query(`
      SELECT COUNT(*) AS n
        FROM installment_plans ip STRAIGHT_JOIN subscribers s ON s.id=ip.subscriber_id AND s.tenant_id=ip.tenant_id
       WHERE ip.tenant_id=? AND ip.status IN ('active','overdue') AND s.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM installment_entries e WHERE e.tenant_id=ip.tenant_id AND e.plan_id=ip.id AND e.paid=0 AND e.payment_id IS NULL AND e.due_date < ? LIMIT 1)
         ${scope.branchId ? 'AND s.branch_id=?' : ''}
    `, scope.branchId ? [req.tenantId, dateOnlyInTimeZone(), scope.branchId] : [req.tenantId, dateOnlyInTimeZone()]);
    const [[openTickets]] = await pool.query(
      `SELECT COUNT(*) AS n FROM support_tickets WHERE tenant_id=? AND status='open'${paymentScopeSql}`,
      scope.branchId ? [req.tenantId, scope.branchId] : [req.tenantId]
    );

    // ── Financial health score (0-100) ─────────────────────────────────
    const mRev = parseFloat(monthRev.v) || 0;
    const mExp = parseFloat(monthExp.v) || 0;
    const profitMargin = mRev > 0 ? (mRev - mExp) / mRev : 0;
    const revenueGrowth = parseFloat(prevRev.v) > 0 ? (mRev - parseFloat(prevRev.v)) / parseFloat(prevRev.v) : 0;
    // Up to the ten points it was given: past five alerts it ate the margin's and the growth's points too.
    const alertPenalty = Math.min(10, (Number(pendingProofs.n) + Number(pendingReviews.n) + Number(overdueInst.n)) * 2);
    const healthScore = Math.max(0, Math.min(100, Math.round(
      40 * Math.min(1, Math.max(0, profitMargin)) +   // profit margin contributes up to 40
      30 * Math.min(1, Math.max(0, 0.5 + revenueGrowth)) + // growth contributes up to 30
      20 * (mRev > 0 ? 1 : 0) +                          // has revenue → 20
      10 - alertPenalty                                    // penalty for alerts
    )));

    res.json({
      revenue: {
        today: parseFloat(todayRev.v) || 0,
        week:  parseFloat(weekRev.v)  || 0,
        month: mRev,
        prevMonth: parseFloat(prevRev.v) || 0,
        monthChangePercent: parseFloat(prevRev.v) > 0 ? Math.round(((mRev - parseFloat(prevRev.v)) / parseFloat(prevRev.v)) * 100) : null,
        forecast,
        dayOfMonth,
        daysInMonth,
      },
      expenses: {
        month: mExp,
        byCategory: mergeByCategoryLabel(byCategory, categoryList).sort((a, b) => b.total - a.total),
      },
      netProfit: { month: mRev - mExp, margin: mRev > 0 ? Math.round(((mRev - mExp) / mRev) * 100) : 0 },
      trend12: trend12.map(r => ({ month: r.month, revenue: parseFloat(r.revenue) || 0, txnCount: r.txn_count })),
      topCourses: topCourses.map(r => ({ name: r.name, revenue: parseFloat(r.revenue) || 0, cnt: r.cnt })),
      topStaff: topStaff.map(r => ({ name: r.name, collected: parseFloat(r.collected) || 0, deals: r.deals })),
      byMethod: byMethod.map(r => ({ method: r.method, revenue: parseFloat(r.revenue) || 0 })),
      budgets: budgets.map(r => ({ category: expenseCategoryLabel(r.category, categoryList), limit: parseFloat(r.limit_amount) || 0 })),
      books: {
        journalMonth: parseFloat(journalMonth.v) || 0,
        paymentsMonth: byMethod.reduce((sum, r) => sum + (parseFloat(r.revenue) || 0), 0),
        unpostedCount: Number(unposted.n) || 0,
        unpostedAmount: parseFloat(unposted.v) || 0,
      },
      crossSection: {
        leadsConverted: leadsConverted.n,
        leadsTotal: leadsTotal.n,
        conversionRate: leadsTotal.n > 0 ? Math.round((leadsConverted.n / leadsTotal.n) * 100) : 0,
        payrollCost: parseFloat(payrollCost.v) || 0,
        daqqiRevenue: parseFloat(daqqiRev.v) || 0,
        tagamoaRevenue: parseFloat(tagamoaRev.v) || 0,
      },
      alerts: {
        pendingProofs: pendingProofs.n,
        pendingReviews: pendingReviews.n,
        overdueInstallments: overdueInst.n,
        openTickets: openTickets.n,
        total: pendingProofs.n + pendingReviews.n + overdueInst.n,
      },
      healthScore,
      scope: { branch: scope.branch, branchId: scope.branchId },
      generatedAt: new Date().toISOString(),
    });
  } catch (e) {
    logger.error('[finance/cockpit]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

module.exports = router;
