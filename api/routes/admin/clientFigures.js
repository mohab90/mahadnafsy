'use strict';
const { hideRevenueFromSupport } = require('../../lib/supportRevenue');

// Figures about the clients that the courses and customer-care screens show, counted by the database (lib/clientFigures.js):
//   GET /api/admin/nps-summary?period=month|quarter|year&courseId=   «الدعم والجودة» ← NPS
//   GET /api/admin/course-enrollment-stats                          «الكورسات»: clients per course by access
//   GET /api/admin/finance/rep-commissions?from=YYYY-MM&to=YYYY-MM   «الحسابات» ← العمولات: each rep's clients' payments per month
//   GET /api/admin/subscriptions-summary?range=&status=             «الاشتراكات»: sign-ups, revenue and courses of every client
// All of them used to be counted in the browser over the first 500 clients the screen held.

const express = require('express');
const router = express.Router();

const { pool, cached } = require('../../lib/db');
const logger = require('../../lib/logger');
const { sendRouteError } = require('../../lib/helpers');
const { requireAuth, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../../middleware/auth');
const { cairoToday } = require('../../lib/dates');
const { npsSummary, courseEnrollmentStats, repRevenueByMonth, subscriptionsSummary } = require('../../lib/clientFigures');
const { staffClientTools } = require('./stafflists');

const who = req => req.staffRecord?.id || req.user?.uid || 'admin';

router.get('/api/admin/nps-summary', requireAuth, requireAdminOrStaff, requireAnyPermission('view_reports', 'manage_inbox'), async (req, res) => {
  try {
    const base = staffClientTools.activeClientsBase(req);
    const period = String(req.query.period || 'month');
    const courseId = String(req.query.courseId || '').slice(0, 80);
    if (!base) return res.json({ period, promoters: 0, passives: 0, detractors: 0, courses: [], trend: [] });
    const today = cairoToday();
    res.json(await cached(`figures:nps:${req.tenantId}:${who(req)}:${period}:${courseId}:${today}`, 30 * 1000, () => npsSummary(pool, req.tenantId, base, { period, courseId, today })));
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/nps-summary]', e.message); sendRouteError(res, e); }
});

router.get('/api/admin/course-enrollment-stats', requireAuth, requireAdminOrStaff, requirePermission('view_courses'), async (req, res) => {
  try {
    const base = staffClientTools.activeClientsBase(req);
    if (!base) return res.json({ byCourse: {}, totals: { full: 0, preview: 0, limited: 0 } });
    res.json(await cached(`figures:course-enrollments:${req.tenantId}:${who(req)}`, 30 * 1000, () => courseEnrollmentStats(pool, req.tenantId, base)));
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/course-enrollment-stats]', e.message); sendRouteError(res, e); }
});

router.get('/api/admin/finance/rep-commissions', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    const month = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
    const from = String(req.query.from || ''); const to = String(req.query.to || req.query.from || '');
    if (!month.test(from) || !month.test(to) || from > to) return res.status(400).json({ error: 'اختار شهرين صح (من ≤ إلى)' });
    const base = staffClientTools.activeClientsBase(req);
    res.json({ rows: base ? await cached(`figures:rep-revenue:${req.tenantId}:${who(req)}:${from}:${to}`, 30 * 1000, () => repRevenueByMonth(pool, req.tenantId, base, from, to)) : [] });
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/finance/rep-commissions]', e.message); sendRouteError(res, e); }
});

// Customer service is answered the sign-ups without their revenue (report-fixes-2 S7 + the logic sweep, 25–26 Nov 2026).
router.get('/api/admin/subscriptions-summary', requireAuth, requireAdminOrStaff, requireAnyPermission('view_subscribers', 'view_financial'), hideRevenueFromSupport(['filtered.revenue', 'months.*.revenue', 'courses.*.revenue']), async (req, res) => {
  try {
    const base = staffClientTools.activeClientsBase(req);
    const range = ['month', '3months', '6months', 'all'].includes(String(req.query.range)) ? String(req.query.range) : '6months';
    const status = String(req.query.status || 'all');
    const today = cairoToday();
    res.json(base
      ? await cached(`figures:subscriptions:${req.tenantId}:${who(req)}:${range}:${status}:${today}`, 30 * 1000, () => subscriptionsSummary(pool, req.tenantId, base, { range, status, today }))
      : { total: 0, byStatus: {}, filtered: { count: 0, active: 0, revenue: 0 }, months: [], courses: [] });
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/subscriptions-summary]', e.message); sendRouteError(res, e); }
});

module.exports = router;
