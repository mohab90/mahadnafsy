// Who reads a team's report — the server's one rule (api/lib/teamReportReaders.js) for every screen that draws one: the department's team page
// (GET /api/admin/team-hub/:dept) and the team's daily report (GET /api/admin/reports/teams/:team). Before 17 Dec 2026 each screen kept its own list,
// so «فريق وتقارير التجمع» told the owner «تقرير الفريق مش متاح لحسابك» while «إحصائيات التجمع» showed him the same branch's report.
// The server also confines a branch's own staff to their branch.

export const TEAM_REPORT_READERS = {
  sales: ['manage_sales_team', 'view_perf_sales'],
  online: ['manage_sales_team', 'view_perf_online'],
  support: ['manage_sales_team', 'view_perf_cx'],
  hr: ['view_hr', 'manage_hr'],
  daqqi: ['manage_sales_team', 'view_perf_daqqi'],
  tagamoa: ['manage_sales_team', 'view_perf_daqqi'],
  marketing: ['manage_channel_settings'],
} as const;

export type ReportTeam = keyof typeof TEAM_REPORT_READERS;

/** Whether the account `can` read `team`'s report. */
export function readsTeamReport(team: ReportTeam, can: (permission: string) => boolean): boolean {
  return TEAM_REPORT_READERS[team].some(permission => can(permission));
}
