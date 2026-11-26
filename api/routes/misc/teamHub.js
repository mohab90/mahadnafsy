'use strict';

// «فريق وتقارير X» — one answer for every department's team page (lib/teamHub.js).
//   GET /api/admin/team-hub/:dept?from=&to=                the page (sales, online, support, hr, daqqi, marketing): cards, columns, the people, the trend against the period before
//   GET /api/admin/team-hub/:dept/person/:id?from=&to=     the days or leads behind one person's row

const express = require('express');
const logger = require('../../lib/logger');
const { requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../../middleware/auth');
const { hasPermission } = require('../../constants/permissions');
const { reportRange } = require('../../lib/teamDailyReport');
const { buildTeamHub, personDrill } = require('../../lib/teamHub');
const { isValidDateOnly } = require('../../lib/dates');
const { canTouchBranch } = require('../../lib/physicalBranches');

const router = express.Router();
// Who reads each department's page: the ones who manage a team, and the ones given that department's performance figures (as /api/admin/reports/teams).
const READERS = {
  sales: ['manage_sales_team', 'view_perf_sales'],
  online: ['manage_sales_team', 'view_perf_online'],
  support: ['manage_sales_team', 'view_perf_cx'],
  hr: ['view_hr', 'manage_hr'],
  // Dokki as /api/admin/reports/teams/daqqi, only for whoever may touch that branch (the Tagamoa branch is stopped, 26 Nov 2026); marketing as «مركز التسويق» (manage_channel_settings).
  daqqi: ['manage_sales_team', 'view_perf_daqqi'],
  marketing: ['manage_channel_settings'],
};
const BRANCH_OF = { daqqi: 'DAQQI' };
const guard = [requireAuth, requireAdminOrStaff, requireAnyPermission('manage_sales_team', 'view_perf_sales', 'view_perf_online', 'view_perf_cx', 'view_hr', 'manage_hr', 'view_perf_daqqi', 'manage_channel_settings')];
const allowed = (req, dept) => (req.isSuperAdmin || (READERS[dept] || []).some(permission => hasPermission(req.staffRecord, permission)))
  && (!BRANCH_OF[dept] || canTouchBranch(req, BRANCH_OF[dept]));

router.get('/api/admin/team-hub/:dept', ...guard, async (req, res) => {
  try {
    if (!READERS[req.params.dept]) return res.status(404).json({ error: 'قسم غير معروف' });
    if (!allowed(req, req.params.dept)) return res.status(403).json({ error: 'الصفحة دي مش من صلاحياتك' });
    const range = reportRange(req.query);
    res.json(await buildTeamHub(req.params.dept, { tenantId: req.tenantId, ...range, viewer: { tenantId: req.tenantId, staffRecord: req.staffRecord, isSuperAdmin: req.isSuperAdmin } }));
  } catch (error) {
    logger.error('[team-hub]', error.message);
    res.status(500).json({ error: 'تعذر تجهيز التقرير' });
  }
});

router.get('/api/admin/team-hub/:dept/person/:id', ...guard, async (req, res) => {
  try {
    if (!READERS[req.params.dept]) return res.status(404).json({ error: 'قسم غير معروف' });
    if (!allowed(req, req.params.dept)) return res.status(403).json({ error: 'الصفحة دي مش من صلاحياتك' });
    const range = reportRange(req.query);
    if (!isValidDateOnly(range.from)) return res.status(400).json({ error: 'تاريخ غلط' });
    res.json({ rows: await personDrill(req.params.dept, { tenantId: req.tenantId, personId: req.params.id, from: range.from, to: range.to }) });
  } catch (error) {
    logger.error('[team-hub/person]', error.message);
    res.status(500).json({ error: 'تعذر تجهيز التفاصيل' });
  }
});

module.exports = router;
