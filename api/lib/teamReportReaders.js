'use strict';

/**
 * Who reads a team's report — one rule for every place that shows it (live test, 17 Dec 2026: «فريق وتقارير التجمع» told the owner
 * «تقرير الفريق مش متاح لحسابك» while «إحصائيات التجمع» showed him the same branch's team report, because each place kept its own list).
 *   GET /api/admin/team-hub/:dept        (routes/misc/teamHub.js)       the department's team page
 *   GET /api/admin/reports/teams/:team   (routes/management-reports.js) the team's daily report
 * The admin screens hold the same lists in admin/lib/teamReportAccess.ts.
 * The ones who manage a team read every team's report; the ones given a department's performance figures read that department's (the HR manager holds these).
 */

const { hasPermission } = require('../constants/permissions');
const { canTouchBranch } = require('./physicalBranches');

const TEAM_READERS = Object.freeze({
  sales: ['manage_sales_team', 'view_perf_sales'],
  online: ['manage_sales_team', 'view_perf_online'],
  support: ['manage_sales_team', 'view_perf_cx'],
  hr: ['view_hr', 'manage_hr'],
  // A physical branch's team: whoever reads Dokki's reads Tagamoa's, as the menu opens both screens to view_perf_daqqi; the branch's own staff only their branch.
  daqqi: ['manage_sales_team', 'view_perf_daqqi'],
  tagamoa: ['manage_sales_team', 'view_perf_daqqi'],
  // «مركز التسويق» (manage_channel_settings).
  marketing: ['manage_channel_settings'],
});

/** A branch team and the physical branch its reader must be allowed to touch. */
const BRANCH_OF_TEAM = Object.freeze({ daqqi: 'DAQQI', tagamoa: 'TAGAMOA' });

/** Every permission that reads at least one team's report: the routes' first gate (it also carries the MFA check). */
const ANY_TEAM_READER = Object.freeze([...new Set(Object.values(TEAM_READERS).flat())]);

/** 'unknown' (no such team), 'permission' (none of the team's permissions), 'branch' (a branch the viewer is confined away from) or null when the viewer reads it. */
function teamReportRefusal(req, team) {
  const readers = TEAM_READERS[team];
  if (!readers) return 'unknown';
  if (!req.isSuperAdmin && !readers.some(permission => hasPermission(req.staffRecord, permission))) return 'permission';
  if (BRANCH_OF_TEAM[team] && !canTouchBranch(req, BRANCH_OF_TEAM[team])) return 'branch';
  return null;
}

module.exports = { TEAM_READERS, BRANCH_OF_TEAM, ANY_TEAM_READER, teamReportRefusal };
