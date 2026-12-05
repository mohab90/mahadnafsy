'use strict';

// «تقارير الإدارة» and the three teams' daily reports (lib/managementReport.js,
// lib/teamReports.js), over Cairo days: today, yesterday, 7, 15 or 30 days.

const express = require('express');
const logger = require('../lib/logger').child({ module: 'management-reports-route' });
const { requireAuth, requireAdmin, requireAdminOrStaff, requireAnyPermission } = require('../middleware/auth');
const { hasPermission } = require('../constants/permissions');
const { reportRange } = require('../lib/teamDailyReport');
const { TEAM_REPORTS } = require('../lib/teamReports');
const { buildManagementReport } = require('../lib/managementReport');
const { NOTE_MAX, REPORT_PARTS, SECTION, composeOwnerReport, extrasOf, ownerReportSettings, sendOwnerDailyReport } = require('../lib/ownerDailyReport');
const { buildDailyIncomeReport, DAY_ENDS_AT_HOUR } = require('../lib/dailyIncomeReport');
const { setTenantSetting } = require('../lib/tenantSettings');
const { toDialable } = require('../lib/phoneNumber');
const { cairoToday } = require('../lib/dates');
const { canTouchBranch } = require('../lib/physicalBranches');
const weekly = require('../lib/weeklyBranchReport');
const { catalog, runReport } = require('../lib/reportRunner');

const router = express.Router();

// Who reads a team's report: whoever manages a team, and whoever was given
// that team's performance figures (the HR manager holds these).
const TEAM_READERS = {
  online: ['manage_sales_team', 'view_perf_online'],
  support: ['manage_sales_team', 'view_perf_cx'],
  daqqi: ['manage_sales_team', 'view_perf_daqqi'],
  tagamoa: ['manage_sales_team', 'view_perf_daqqi'],
};
// A branch's own staff read their branch's team report, not the other's.
const BRANCH_TEAMS = { daqqi: 'DAQQI', tagamoa: 'TAGAMOA' };

const failed = (res, error, label) => {
  logger.error(`[${label}]`, error.message);
  res.status(500).json({ error: 'تعذر تجهيز التقرير' });
};

// requireAnyPermission carries the MFA check; the team's own list narrows it.
router.get('/api/admin/reports/teams/:team', requireAuth, requireAdminOrStaff,
  requireAnyPermission('manage_sales_team', 'view_perf_online', 'view_perf_cx', 'view_perf_daqqi'), async (req, res) => {
  const build = TEAM_REPORTS[req.params.team];
  if (!build) return res.status(404).json({ error: 'Unknown team' });
  const readers = TEAM_READERS[req.params.team];
  if (!req.isSuperAdmin && !readers.some(permission => hasPermission(req.staffRecord, permission))) {
    return res.status(403).json({ error: `Permission denied: one of ${readers.join(', ')}` });
  }
  if (BRANCH_TEAMS[req.params.team] && !canTouchBranch(req, BRANCH_TEAMS[req.params.team])) {
    return res.status(403).json({ error: 'الفرع ده مش من صلاحياتك' });
  }
  try {
    res.json(await build({ tenantId: req.tenantId, ...reportRange(req.query) }));
  } catch (error) { failed(res, error, 'team-report'); }
});

// The institute's money and every team at once: the owner and the managers.
router.get('/api/admin/reports/management', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await buildManagementReport({ tenantId: req.tenantId, ...reportRange(req.query) }));
  } catch (error) { failed(res, error, 'management-report'); }
});

// «التقرير اليومي على واتساب»: its numbers and hour, and what today's reads.
// The report catalogue (group, title, one-line description) and one report over a range, as columns and rows (lib/reportRunner.js): what the page lists, exports and prints.
router.get('/api/admin/reports/catalog', requireAuth, requireAdmin, (_req, res) => res.json(catalog()));
router.get('/api/admin/reports/run/:key', requireAuth, requireAdmin, async (req, res) => {
  try {
    const report = await runReport(req.params.key, req.tenantId, reportRange(req.query, { maxDays: 366 }));
    if (!report) return res.status(404).json({ error: 'Unknown report' });
    res.json(report);
  } catch (error) { failed(res, error, 'report-run'); }
});

// Today's message as it would go now, with the parts and the note given.
async function previewOf(tenantId, settings) {
  const report = await buildDailyIncomeReport({ tenantId, date: cairoToday() });
  return composeOwnerReport(report, settings.parts, await extrasOf({ tenantId, report, parts: settings.parts }), settings.note);
}

// «شوف شكل الرسالة» before saving: the parts and note ticked on the screen, not yet stored.
router.post('/api/admin/reports/whatsapp/preview', requireAuth, requireAdmin, async (req, res) => {
  try {
    const parts = Array.isArray(req.body?.parts) ? req.body.parts.map(String).filter(part => REPORT_PARTS.some(([key]) => key === part)) : REPORT_PARTS.map(([key]) => key);
    res.json({ preview: await previewOf(req.tenantId, { parts, note: String(req.body?.note || '').trim().slice(0, NOTE_MAX) }) });
  } catch (error) { failed(res, error, 'owner-report-preview'); }
});

router.get('/api/admin/reports/whatsapp', requireAuth, requireAdmin, async (req, res) => {
  try {
    const settings = await ownerReportSettings(req.tenantId);
    res.json({ ...settings, preview: await previewOf(req.tenantId, settings), allParts: REPORT_PARTS.map(([key, label]) => ({ key, label })), noteMax: NOTE_MAX });
  } catch (error) { failed(res, error, 'owner-report-settings'); }
});

router.put('/api/admin/reports/whatsapp', requireAuth, requireAdmin, async (req, res) => {
  try {
    const phones = (Array.isArray(req.body?.phones) ? req.body.phones : String(req.body?.phones || '').split(/[,،\s]+/))
      .map(phone => String(phone).trim()).filter(Boolean);
    const invalid = phones.filter(phone => !toDialable(phone));
    if (invalid.length) return res.status(400).json({ error: `رقم مش صحيح: ${invalid.join('، ')}` });
    const hour = Number(req.body?.hour);
    await setTenantSetting(SECTION, {
      enabled: req.body?.enabled === true,
      phones: phones.slice(0, 5),
      hour: Number.isInteger(hour) && hour >= DAY_ENDS_AT_HOUR && hour <= 23 ? hour : DAY_ENDS_AT_HOUR + 2,
      parts: Array.isArray(req.body?.parts) ? req.body.parts.map(String).filter(part => REPORT_PARTS.some(([key]) => key === part)) : REPORT_PARTS.map(([key]) => key),
      note: String(req.body?.note || '').trim().slice(0, NOTE_MAX),
    }, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    const saved = await ownerReportSettings(req.tenantId);
    res.json({ ok: true, ...saved, preview: await previewOf(req.tenantId, saved) });
  } catch (error) { failed(res, error, 'owner-report-save'); }
});

// «ابعت دلوقتي»: today's report, now, to the saved numbers. Sent directly, not
// queued: the owner is waiting on this screen to see whether it arrived.
router.post('/api/admin/reports/whatsapp/send-now', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await sendOwnerDailyReport({ tenantId: req.tenantId, force: true });
    if (result.reason === 'no_numbers') return res.status(400).json({ error: 'احفظ رقم واتساب الأول' });
    res.json(result);
  } catch (error) { failed(res, error, 'owner-report-send'); }
});

// «التقرير الأسبوعي للفروع»: a week's money, debts by age and each rep's
// conversion, per branch (lib/weeklyBranchReport.js). ?week= any day of it;
// the last week that has ended when none.
router.get('/api/admin/reports/weekly-branches', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await weekly.buildWeeklyBranchReport({ tenantId: req.tenantId, week: req.query.week || null }));
  } catch (error) { failed(res, error, 'weekly-branch-report'); }
});

// Its Saturday-morning WhatsApp: the switch, the numbers it goes to (the daily
// report's), and the message the last week would send.
router.get('/api/admin/reports/weekly-branches/whatsapp', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [settings, owner] = await Promise.all([weekly.weeklyReportSettings(req.tenantId), ownerReportSettings(req.tenantId)]);
    const report = await weekly.buildWeeklyBranchReport({ tenantId: req.tenantId });
    res.json({ ...settings, phones: owner.phones, preview: weekly.composeWeeklyBranchReport(report) });
  } catch (error) { failed(res, error, 'weekly-branch-whatsapp'); }
});

router.put('/api/admin/reports/weekly-branches/whatsapp', requireAuth, requireAdmin, async (req, res) => {
  try {
    await setTenantSetting(weekly.SECTION, { enabled: req.body?.enabled === true },
      { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    const [settings, owner] = await Promise.all([weekly.weeklyReportSettings(req.tenantId), ownerReportSettings(req.tenantId)]);
    res.json({ ok: true, ...settings, phones: owner.phones });
  } catch (error) { failed(res, error, 'weekly-branch-whatsapp-save'); }
});

module.exports = router;
