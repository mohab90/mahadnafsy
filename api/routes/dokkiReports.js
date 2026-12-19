'use strict';

// The Dokki manager's week (9 Oct 2026): the weekly report (lib/dokkiWeeklyReport.js)
// and the switches for what the branch sends on its own (lib/dokkiAbsenceFollowUp.js).

const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const { hideRevenueFromSupport } = require('../lib/supportRevenue');
const { pool, cached } = require('../lib/db');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { requireDaqqiAccess, requireDaqqiManager } = require('../lib/daqqiAccess');
const { requestedBranch } = require('../lib/physicalBranches');
const { setTenantSetting } = require('../lib/tenantSettings');
const { buildDokkiWeeklyReport, composeDokkiWeeklyReport } = require('../lib/dokkiWeeklyReport');
const { SECTION, dokkiAutomationSettings } = require('../lib/dokkiAbsenceFollowUp');
const { buildDokkiDailyBrief, composeDokkiDailyBrief } = require('../lib/dokkiDailyBrief');
const { buildDokkiReport } = require('../lib/dokkiReports');
const { lateClients } = require('../lib/dokkiLateCollection');
const { lateCount } = require('../lib/dokkiLateAlert');

const fail = (res, error, where) => {
  const statusCode = error.statusCode || 500;
  if (statusCode >= 500) logger.error(`[dokki-reports/${where}]`, error.message);
  res.status(statusCode).json({ error: statusCode < 500 ? error.message : 'Internal server error' });
};

router.get('/api/admin/daqqi/weekly-report', requireAuth, requireAdminOrStaff, requirePermission('view_branch_reports'), requireDaqqiAccess, async (req, res) => {
  try {
    const report = await buildDokkiWeeklyReport(pool, { tenantId: req.tenantId, branch: requestedBranch(req) });
    res.json({ ...report, message: composeDokkiWeeklyReport(report) });
  } catch (error) { fail(res, error, 'weekly'); }
});

// Today's rounds as the morning WhatsApp has them (lib/dokkiDailyBrief.js).
router.get('/api/admin/daqqi/daily-brief', requireAuth, requireAdminOrStaff, requirePermission('view_branch_reports'), requireDaqqiAccess, async (req, res) => {
  try {
    const brief = await buildDokkiDailyBrief(pool, { tenantId: req.tenantId, branch: requestedBranch(req) });
    res.json({ ...brief, message: brief.rounds.length ? composeDokkiDailyBrief(brief) : '' });
  } catch (error) { fail(res, error, 'daily'); }
});

// «تقارير الدقي»: the figures of a period (lib/dokkiReports.js), the late clients behind «التحصيل المتأخر», and the count the badge shows.
const dokkiGuard = [requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess];
// Customer service works the Dokki schedule, not its takings: the money of the period answers at 0 for it (the counts stay) — lib/supportRevenue.js.
router.get('/api/admin/dokki/reports', requireAuth, requireAdminOrStaff, requirePermission('view_branch_reports'), requireDaqqiAccess, hideRevenueFromSupport(['expectedCollection.amount', 'actualCollection.amount', 'certificates.amount', 'lateCollection.amountDue', 'lateCollection.overdueInstalmentsAmount']), async (req, res) => {
  try {
    // The expected and actual collection, the rotation and the late clients of a period: 0.7 s at production size, held 30 s per branch and period and dropped by the next write.
    const options = { tenantId: req.tenantId, branch: requestedBranch(req), period: String(req.query.period || 'week'), from: req.query.from, to: req.query.to };
    res.json(await cached(`figures:dokki-report:${JSON.stringify(options)}`, 30 * 1000, () => buildDokkiReport(pool, options)));
  } catch (error) { fail(res, error, 'report'); }
});
router.get('/api/admin/dokki/late-collection', requireAuth, requireAdminOrStaff, requirePermission('view_branch_reports'), requireDaqqiAccess, async (req, res) => {
  try {
    // Held 30 s like the branch report beside it (dropped by the next write): every seat's money is read for it, the page's slowest answer (6 Dec 2026, P11).
    const branch = requestedBranch(req);
    res.json(await cached(`figures:dokki-late:${req.tenantId}:${branch}`, 30 * 1000, async () => {
      const clients = await lateClients(pool, { tenantId: req.tenantId, branch });
      return { count: clients.length, amountDue: clients.reduce((sum, row) => sum + row.amountDue, 0), clients };
    }));
  } catch (error) { fail(res, error, 'late'); }
});
router.get('/api/admin/dokki/late-count', ...dokkiGuard, async (req, res) => {
  try { res.json({ count: await lateCount(pool, { tenantId: req.tenantId, branch: requestedBranch(req) }) }); } catch (error) { fail(res, error, 'late-count'); }
});

router.get('/api/admin/daqqi/automation', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess, async (req, res) => {
  try { res.json(await dokkiAutomationSettings(req.tenantId)); } catch (error) { fail(res, error, 'automation-read'); }
});

// The branch manager's (or the administration's) switches.
router.put('/api/admin/daqqi/automation', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiManager, async (req, res) => {
  try {
    const current = await dokkiAutomationSettings(req.tenantId);
    const next = {
      absenceFollowUp: typeof req.body?.absenceFollowUp === 'boolean' ? req.body.absenceFollowUp : current.absenceFollowUp,
      weeklyReport: typeof req.body?.weeklyReport === 'boolean' ? req.body.weeklyReport : current.weeklyReport,
      dailyBrief: typeof req.body?.dailyBrief === 'boolean' ? req.body.dailyBrief : current.dailyBrief,
    };
    await setTenantSetting(SECTION, next, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    res.json({ ok: true, ...next });
  } catch (error) { fail(res, error, 'automation-save'); }
});

module.exports = router;
