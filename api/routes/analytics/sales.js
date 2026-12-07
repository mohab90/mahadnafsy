'use strict';
const { isConvertedLeadStatus, CONVERTED_SQL } = require('../../lib/leadStatuses');
const logger = require('../../lib/logger');
const express = require('express');
const { paymentEgpSql } = require('../../lib/paymentEgp');
const router  = express.Router();

const { pool } = require('../../lib/db');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../../middleware/auth');
const { hasPermission, PERMISSIONS } = require('../../constants/permissions');
const { cairoToday, cairoDayBoundsUtc, cairoDayStartUtc, cairoMonthStart, monthRange } = require('../../lib/dates');
const { salesPaymentSql } = require('../../lib/salesMoney');

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Sales Team Performance + Lead Conversion Funnel ──────────────
// ═══════════════════════════════════════════════════════════════════════════
// GET /api/admin/reports/sales-performance?from=&to=
// «أداء فريق المبيعات» computed its figures in the browser out of the leads and
// orders arrays, so the smallest way to show somebody the team's numbers was to
// hand them the pipeline. This endpoint already computed them in SQL and was
// admin-only; it now also answers whoever runs the team or holds the
// performance key, and it tells a performance-only caller less: a rep's pay is
// not part of how the team is doing.
router.get('/api/admin/reports/sales-performance', requireAuth, requireAdminOrStaff,
  requireAnyPermission(PERMISSIONS.MANAGE_SALES_TEAM, PERMISSIONS.VIEW_PERF_SALES), async (req, res) => {
  try {
    const from = req.query.from || cairoMonthStart(0);
    const to   = req.query.to   || cairoToday();
    // from/to are Cairo days; leads.created_at is a UTC instant.
    const [fromUtc, toUtc] = cairoDayBoundsUtc(from, to);

    // The team is «sales» and «sales_collection_manager» (admin SalesTeamTab SALES_ROLES) plus the manager. The list named
    // 'SALES_MANAGER', which is no role, so the sales-and-collection managers the screen draws never had a row here: their
    // revenue read 0 and their lead counts came from whatever page of leads the browser held.
    const [staff] = await pool.query(`
      SELECT st.id, st.name, st.email, st.role, st.commission_rate,
        COALESCE(ld.total_leads, 0) AS total_leads, COALESCE(ld.converted, 0) AS converted_leads,
        COALESCE(rd.revenue_egp, 0) AS revenue_egp, COALESCE(rd.payment_count, 0) AS payment_count,
        COALESCE(rd.commission_base, 0) AS commission_base
      FROM staff st
      LEFT JOIN (
        SELECT assigned_sales_id, COUNT(*) AS total_leads,
          SUM(CASE WHEN status IN ${CONVERTED_SQL} THEN 1 ELSE 0 END) AS converted
        FROM leads WHERE tenant_id=? AND created_at >= ? AND created_at < ? AND assigned_sales_id IS NOT NULL GROUP BY assigned_sales_id
      ) ld ON ld.assigned_sales_id = st.id
      LEFT JOIN (
        SELECT p.staff_id,
          SUM(${paymentEgpSql('p')}) AS revenue_egp,
          SUM(p.amount_egp) AS commission_base, -- what a commission is worked out from is the frozen figure, as it is paid (lib/commissionCalc.js)
          COUNT(*) AS payment_count
        FROM payments p WHERE p.tenant_id=? AND p.status IN ('paid','confirmed') AND DATE(p.\`date\`) BETWEEN ? AND ? AND p.staff_id IS NOT NULL AND p.deleted_at IS NULL AND ${salesPaymentSql('p')} GROUP BY p.staff_id
      ) rd ON rd.staff_id = st.id
      WHERE st.tenant_id=? AND UPPER(st.role) IN ('SALES','SALES_COLLECTION','SALES_COLLECTION_MANAGER','MANAGER') AND st.is_active=1
      ORDER BY revenue_egp DESC`, [req.tenantId, fromUtc, toUtc, req.tenantId, from, to, req.tenantId]);

    // Pay is a different question from performance. A caller who holds the
    // performance key and nothing else gets the work, not the commission or the
    // address it would be paid to.
    const seesPay = Boolean(req.isSuperAdmin) || hasPermission(req.staffRecord, PERMISSIONS.MANAGE_SALES_TEAM);
    res.json({
      from, to,
      canSeePay: seesPay,
      staff: staff.map(({ commission_base: commissionBase, ...s }) => {
        const conversion_rate = s.total_leads > 0 ? parseFloat((s.converted_leads / s.total_leads * 100).toFixed(1)) : null;
        if (!seesPay) {
          const { email: _email, commission_rate: _rate, ...rest } = s;
          return { ...rest, conversion_rate };
        }
        return {
          ...s,
          commission_due: s.commission_rate ? Math.round(Number(commissionBase) * Number(s.commission_rate) / 100) : null,
          conversion_rate,
        };
      }),
    });
  } catch (e) { logger.error('[route]', e.message); res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Internal server error' }); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Sales Goals / Targets ─────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════

// GET /api/admin/sales-goals?period=YYYY-MM (or list all)
router.get('/api/admin/sales-goals', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { period } = req.query;
    let sql = 'SELECT id, period, revenue_target, leads_target, conversions_target, new_clients_target, created_at, updated_at FROM sales_goals WHERE tenant_id=?';
    const params = [req.tenantId];
    if (period) { sql += ' AND period = ?'; params.push(period); }
    else sql += ' ORDER BY period DESC LIMIT 24';
    const [rows] = await pool.query(sql, params);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/sales-goals/:period  (upsert)
router.put('/api/admin/sales-goals/:period', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { period } = req.params;
    if (!/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: 'period must be YYYY-MM' });
    const { revenue_target = 0, leads_target = 0, conversions_target = 0, new_clients_target = 0 } = req.body;
    await pool.query(`INSERT INTO sales_goals (tenant_id, period, revenue_target, leads_target, conversions_target, new_clients_target)
                      VALUES (?, ?, ?, ?, ?, ?)
                      ON DUPLICATE KEY UPDATE
                        revenue_target=VALUES(revenue_target),
                        leads_target=VALUES(leads_target),
                        conversions_target=VALUES(conversions_target),
                        new_clients_target=VALUES(new_clients_target)`,
      [req.tenantId, period, revenue_target, leads_target, conversions_target, new_clients_target]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── Per-staff sales targets (single source of truth across SalesGoalsTab,
//    LeadsPerformancePanel and the collection target — were localStorage before).
//    staff_id '__collection__' holds the org-wide collection monthly target. ──

// GET /api/admin/sales-targets?period=YYYY-MM (omit period → recent across staff)
// Read by the sales screens (view_leads) and by «فريق الأونلاين والتحصيل»
// (manage_subscribers) and the online performance view (view_perf_online),
// which asked view_leads alone: an online manager was refused and shown
// «تعذر تحميل أهداف فريق الأونلاين والتحصيل» — 113 refusals on 5–7 Oct.
router.get('/api/admin/sales-targets', requireAuth, requireAdminOrStaff,
  requireAnyPermission('view_leads', 'manage_subscribers', 'view_perf_online'), async (req, res) => {
  try {
    const { period } = req.query;
    let sql = 'SELECT staff_id AS staffId, period, revenue_target AS revenueTarget, leads_target AS leadsTarget, updated_at AS updatedAt FROM sales_targets WHERE tenant_id=?';
    const params = [req.tenantId];
    if (period) { sql += ' AND period = ?'; params.push(period); }
    else sql += ' ORDER BY period DESC LIMIT 500';
    const [rows] = await pool.query(sql, params);
    // One target per person and month (7 Dec 2026): without a row for the month, an employee's own money target (staff.monthly_target, written in HR) is
    // their target here too, as on the staff performance board (lib/staffTargetBoard.js). fromStaffFile says where it came from.
    if (period) {
      const [own] = await pool.query(
        `SELECT id AS staffId, monthly_target AS revenueTarget, monthly_leads_target AS leadsTarget FROM staff
          WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND monthly_target > 0 AND COALESCE(monthly_target_type, 'egp') = 'egp'`, [req.tenantId]);
      const set = new Set(rows.filter(row => Number(row.revenueTarget) > 0).map(row => row.staffId));
      for (const row of own) if (!set.has(row.staffId)) rows.push({ ...row, period, updatedAt: null, fromStaffFile: true });
    }
    res.json(rows);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/sales-targets  (upsert one {staffId, period, revenueTarget, leadsTarget})
// Deliberately gated on 'view_reports', NOT 'manage_leads': manage_leads is a
// default sales-rep permission, so a rep could set their own (or a colleague's)
// revenue target and thereby decide whether they "hit target" — the same target
// the scorecards and bonus views read. view_reports is exactly the manager set
// (manager / admin / sales_collection_manager / online_manager / hr) and
// excludes sales; super-admins bypass permission checks entirely. Reads stay
// open on view_leads so the team leaderboard keeps working for everyone.
router.post('/api/admin/sales-targets', requireAuth, requireAdminOrStaff, requirePermission('manage_sales_team'), async (req, res) => {
  try {
    const { staffId, period } = req.body || {};
    if (!staffId || !/^\d{4}-\d{2}$/.test(period || '')) return res.status(400).json({ error: 'staffId and period (YYYY-MM) required' });
    // Merge: only overwrite a field that was actually sent, so two tabs writing the
    // same (staff, month) row (one sets revenue, the other leads) don't clobber.
    const scopedStaffId = String(staffId).slice(0, 64);
    if (scopedStaffId !== '__collection__') {
      const [[staff]] = await pool.query('SELECT id FROM staff WHERE id=? AND tenant_id=? AND is_active=1 LIMIT 1', [scopedStaffId, req.tenantId]);
      if (!staff) return res.status(400).json({ error: 'Staff member not found in tenant' });
    }
    const [[existing]] = await pool.query('SELECT revenue_target, leads_target FROM sales_targets WHERE tenant_id=? AND staff_id=? AND period=? LIMIT 1', [req.tenantId, scopedStaffId, period]);
    const revenueTarget = req.body.revenueTarget !== undefined ? (Number(req.body.revenueTarget) || 0) : (existing ? Number(existing.revenue_target) : 0);
    const leadsTarget   = req.body.leadsTarget   !== undefined ? (Number(req.body.leadsTarget)   || 0) : (existing ? Number(existing.leads_target)   : 0);
    await pool.query(
      `INSERT INTO sales_targets (tenant_id, staff_id, period, revenue_target, leads_target, updated_by)
       VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE revenue_target=VALUES(revenue_target), leads_target=VALUES(leads_target), updated_by=VALUES(updated_by)`,
      [req.tenantId, scopedStaffId, period, revenueTarget, leadsTarget, (req.user?.id || req.user?.email || null)]
    );
    res.json({ ok: true });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/sales-goals/vs-actual?period=YYYY-MM
router.get('/api/admin/sales-goals/vs-actual', requireAuth, requireAdmin, async (req, res) => {
  try {
    const period = req.query.period || cairoToday().slice(0, 7);
    // The month as a half-open range of UTC instants. `to` was period + '-31',
    // which is no date in a 30-day month or February: MariaDB answers NULL for
    // DATE_ADD('2026-09-31', …), so every «الفعلي» of September read 0.
    const range = monthRange(period);
    if (!range) return res.status(400).json({ error: 'الشهر لازم يكون بالشكل YYYY-MM' });
    const from = cairoDayStartUtc(range.startDate);
    const to   = cairoDayStartUtc(range.endDate);

    const [goalRows] = await pool.query(
      'SELECT id, period, revenue_target, leads_target, conversions_target, new_clients_target, created_at, updated_at FROM sales_goals WHERE tenant_id=? AND period = ?',
      [req.tenantId, period]
    );
    const goal = goalRows[0] || {};

    const [[{ actual_revenue }]] = await pool.query(
      `SELECT COALESCE(SUM(p.amount_egp), 0) AS actual_revenue FROM payments p WHERE p.tenant_id=? AND p.status='paid' AND p.created_at >= ? AND p.created_at < ? AND p.deleted_at IS NULL AND ${salesPaymentSql('p')}`, [req.tenantId, from, to]);
    const [[{ actual_leads }]] = await pool.query(
      `SELECT COUNT(*) AS actual_leads FROM leads WHERE tenant_id=? AND created_at >= ? AND created_at < ?`, [req.tenantId, from, to]);
    const [[{ actual_conversions }]] = await pool.query(
      `SELECT COUNT(*) AS actual_conversions FROM leads WHERE tenant_id=? AND status IN ${CONVERTED_SQL} AND updated_at >= ? AND updated_at < ?`, [req.tenantId, from, to]);
    const [[{ actual_new_clients }]] = await pool.query(
      `SELECT COUNT(*) AS actual_new_clients FROM subscribers WHERE tenant_id=? AND created_at >= ? AND created_at < ?`, [req.tenantId, from, to]);

    res.json({
      period,
      goals: {
        revenue: parseFloat(goal.revenue_target || 0),
        leads: parseInt(goal.leads_target || 0),
        conversions: parseInt(goal.conversions_target || 0),
        new_clients: parseInt(goal.new_clients_target || 0),
      },
      actual: {
        revenue: parseFloat(actual_revenue),
        leads: parseInt(actual_leads),
        conversions: parseInt(actual_conversions),
        new_clients: parseInt(actual_new_clients),
      },
      achievement: {
        revenue_pct:      goal.revenue_target     > 0 ? Math.round(actual_revenue     / goal.revenue_target     * 100) : null,
        leads_pct:        goal.leads_target        > 0 ? Math.round(actual_leads        / goal.leads_target        * 100) : null,
        conversions_pct:  goal.conversions_target  > 0 ? Math.round(actual_conversions  / goal.conversions_target  * 100) : null,
        new_clients_pct:  goal.new_clients_target  > 0 ? Math.round(actual_new_clients  / goal.new_clients_target  * 100) : null,
      }
    });
  } catch (e) { logger.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
