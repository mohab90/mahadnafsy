// Where an address under /dashboard/<tab> leads: a retired key, a key that is no screen, an alias, or the screen itself. Pure, so the rules are read as data
// and tested; useDashboardRouting.ts is the only caller.
import { tabForUrl, urlForTab, urlToTabAlias } from '../tabUrlAliases';
import { TAB_PERMISSION_MAP } from '../tabPermissionMap';
import { RETIRED_INTEGRATION_TABS } from '../tabs/IntegrationsTab';
import { RETIRED_SECURITY_TABS } from '../tabs/SecurityCenterTab';
import { RETIRED_CAMPAIGN_TABS } from '../tabs/CampaignsTab';
import { RETIRED_STAFF_PERFORMANCE_TABS } from '../tabs/StaffPerformanceHubTab';

/** Every merged tab's base path and the keys that now redirect into it. */
export const RETIRED_SECTION_TABS: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ['integrations', RETIRED_INTEGRATION_TABS],
  ['security_center', RETIRED_SECURITY_TABS],
  ['campaigns', RETIRED_CAMPAIGN_TABS],
  ['staff_performance', RETIRED_STAFF_PERFORMANCE_TABS],
  ['marketing_hub', { automation: 'automation' }],
];

/** The financial hub already contained these; the menu was repeating it. */
export const FINANCIAL_HUB_TABS = ['balance_sheet', 'cash_flow', 'budget_tracker', 'recurring_expenses'];

/**
 * «داتا متابعة» was a page of the sales menu (sales_follow_up_pool) and is the last tab of «العملاء المحتملين» now (23 Nov 2026): the old address, a bookmark or a notification
 * link opens that tab.
 */
export const RETIRED_LEADS_TABS: Readonly<Record<string, string>> = { sales_follow_up_pool: 'followUp' };

export type UrlTarget = { redirect: string } | { tab: string };

/**
 * Retired routes keep working: "subscribers" was renamed to "online_clients"; the seven integration screens became sections of one, so each of their keys
 * now opens that screen with its own section selected. Anyone holding a bookmark, or a link written into a handover document, still lands where they meant to.
 *
 * A key that is no screen lands on the overview instead of nothing at all: /dashboard/staff — a name the panel has never had, the staff list lives under
 * الموارد البشرية — drew the chrome and an empty page. The permission map is the registry of real screens (permission-matrix-scan keeps it complete), so
 * anything outside it is not a screen.
 */
export function resolveUrlTab(urlTab: string): UrlTarget {
  for (const [base, map] of RETIRED_SECTION_TABS) {
    // an own key only: `/dashboard/constructor` must not read Object.prototype
    const section = Object.prototype.hasOwnProperty.call(map, urlTab) ? map[urlTab] : undefined;
    if (section) return { redirect: `/dashboard/${base}/${section}` };
  }
  if (Object.prototype.hasOwnProperty.call(RETIRED_LEADS_TABS, urlTab)) return { redirect: `/dashboard/leads?tab=${RETIRED_LEADS_TABS[urlTab]}` };
  // The old analytics address names no screen and drew an empty page (30 Nov 2026): the visitors' report is the marketing hub's.
  if (urlTab === 'analytics') return { redirect: '/dashboard/marketing_hub/analytics' };
  if (FINANCIAL_HUB_TABS.includes(urlTab)) return { redirect: `/dashboard/financial_reports/${urlTab}` };
  const resolved = tabForUrl(urlTab);
  // A key that is no screen opens the first screen of the account's own menu — the four pages deleted on 18 Nov 2026 (overview, management_reports,
  // kpi_dashboard, presence_now), every old link and bookmark to them, end here.
  if (!Object.prototype.hasOwnProperty.call(TAB_PERMISSION_MAP, resolved)) return { redirect: '/dashboard' };
  if (urlToTabAlias(urlTab) !== urlTab) return { redirect: `/dashboard/${urlForTab(resolved)}` };
  return { tab: resolved };
}

/** A branch manager's HR is their branch's: «الموارد البشرية» from any link or address opens it, not the institute's HR they are refused. */
export const isBranchHrOnly = (role: unknown): boolean => ['daqqi_manager', 'tagamoa_manager'].includes(String(role || '').toLowerCase());
