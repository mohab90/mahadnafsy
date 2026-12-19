'use strict';

// «فريق وتقارير X» — one answer for every department's team page (lib/teamHub.js).
//   GET /api/admin/team-hub/:dept?from=&to=                the page (sales, online, support, hr, daqqi, tagamoa, marketing): cards, columns, the people, the trend against the period before
//   GET /api/admin/team-hub/:dept/person/:id?from=&to=     the days or leads behind one person's row

const express = require('express');
const logger = require('../../lib/logger');
const { requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../../middleware/auth');
const { reportRange } = require('../../lib/teamDailyReport');
const { buildTeamHub, personDrill } = require('../../lib/teamHub');
const { isValidDateOnly } = require('../../lib/dates');
const { TEAM_READERS, ANY_TEAM_READER, teamReportRefusal } = require('../../lib/teamReportReaders');

const router = express.Router();
// Who reads each department's page: one rule with /api/admin/reports/teams (lib/teamReportReaders.js).
const guard = [requireAuth, requireAdminOrStaff, requireAnyPermission(...ANY_TEAM_READER)];
const allowed = (req, dept) => !teamReportRefusal(req, dept);

router.get('/api/admin/team-hub/:dept', ...guard, async (req, res) => {
  try {
    if (!TEAM_READERS[req.params.dept]) return res.status(404).json({ error: 'قسم غير معروف' });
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
    if (!TEAM_READERS[req.params.dept]) return res.status(404).json({ error: 'قسم غير معروف' });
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
