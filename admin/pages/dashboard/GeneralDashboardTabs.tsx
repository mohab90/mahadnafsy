import React, { Suspense } from 'react';
import IntegrationsTab from './tabs/IntegrationsTab';
import SecurityCenterTab from './tabs/SecurityCenterTab';
import StaffPerformanceHubTab from './tabs/StaffPerformanceHubTab';
import HrRequestsTab from './tabs/HrRequestsTab';
import CampaignsTab from './tabs/CampaignsTab';

import { TabErrorBoundary } from '../../../shared/ui/TabErrorBoundary';
import type { TabKey } from './navigation';
import type { NotifyFn } from '../../types';
import { TeamReportPanel } from './tabs/reports/TeamReportPanel';
import TeamHubPage from './tabs/management/TeamHubPage';
import { usePhysicalBranch } from '../../lib/physicalBranch';
import { useAccess } from '../../hooks/useAccess';
import { DokkiWeeklyPanel } from './tabs/daqqi/DokkiWeeklyPanel';
import { useSiteData } from '../../context/SiteDataContext';
import {
  AnalyticsTab,
  BranchesSettingsTab,
  BranchWorkspacesTab,
  ConsultationCalendarTab,
  CustomerInboxTab,
  RatingsTab,
  CsLivesTab,
  BranchHrTab,
  WhatsAppWebTab,
  TeamInboxTab,
  ServiceHubTab,
  DaqqiAttendanceTab,
  CxTeamTab,
  FinancialBranchTab,
  FinancialReportsHub,
  HrTab,
  InterviewsTab,
  JoinUsAdminTab,
  LeadSourcesSettingsTab,
  OffboardingTab,
  FaqManagerTab,
  NpsDashboardTab,
  NotifInboxMgmtTab,
  StaffAnnouncementsTab,
  RecurringExpensesTab,
  SalesDaqqiScheduleTab,
  FollowUpPoolTab,
  DokkiTeamAndReportsTab,
  RegistrationsTab,
  SalesTeamTab,
  SettingsHubTab,
  SubscriptionsTab,
  SystemSettingsTab,
  TasksBoardTab,
} from './lazyTabs';

// Imported, not redeclared: the local copy omitted 'warning', so every tab
// component that types its notify prop from types.ts was unassignable here.
// Some tabs in this table take an optional `initial` alongside notify (the
// financial reports hub opens on a named sub-report). The table only ever
// passes notify, but the type has to admit the wider prop shape or those
// components are not assignable to it at all.
type NotifyTab = React.ElementType<{ notify: NotifyFn; initial?: string }>;

type NotifyTabEntry = {
  key: TabKey;
  Component: NotifyTab;
  branchFilter?: string;
  spinner?: 'primary' | 'indigo' | 'emerald' | 'blue' | 'amber';
};

const spinnerClassByTone: Record<NonNullable<NotifyTabEntry['spinner']>, string> = {
  primary: 'border-primary-500',
  indigo: 'border-indigo-600',
  emerald: 'border-emerald-500',
  blue: 'border-blue-500',
  amber: 'border-amber-500',
};

// Each team's daily report opens its team's screen, as the sales team's does.
// The team report answers manage_sales_team and view_perf_cx only (api/routes/misc/teamHub.js); the figures below it answer manage_inbox too, so an
// account with that alone, the accountant's among them, sees the figures and not a refused report.
function CxTeamWithReport({ notify }: { notify: NotifyFn }) {
  const { can } = useAccess();
  const readsTeamReport = can('manage_sales_team') || can('view_perf_cx');
  return (
    <div className="space-y-6">
      {readsTeamReport && <TeamHubPage dept="support" />}
      <CxTeamTab notify={notify} />
    </div>
  );
}

// «فريق وتقارير الموارد البشرية» (18 Nov 2026): the same team page as every department, one switch away from the HR system, which stays what the page opens on.
function HrWithTeamPage({ notify }: { notify: NotifyFn }) {
  const [view, setView] = React.useState<'system' | 'team'>('system');
  return (
    <div className="space-y-4">
      <div className="flex gap-1">
        {([['system', 'نظام HR والموظفون'], ['team', 'فريق وتقارير الموارد البشرية']] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setView(key)} className={`rounded-xl px-3 py-1.5 text-xs font-bold ${view === key ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{label}</button>
        ))}
      </div>
      {view === 'team' ? <TeamHubPage dept="hr" /> : <HrTab notify={notify} />}
    </div>
  );
}

function DaqqiStatsWithAttendance({ notify }: { notify: NotifyFn }) {
  const physicalBranch = usePhysicalBranch();
  const { isAdmin, currentStaff } = useSiteData();
  return (
    <div className="space-y-6">
      <DokkiWeeklyPanel branch={physicalBranch.key} canSwitch={isAdmin || ['daqqi_manager', 'tagamoa_manager', 'manager'].includes(String(currentStaff?.role || '').toLowerCase())} notify={notify} />
      <TeamReportPanel team={physicalBranch.filter} notify={notify} />
      <AnalyticsTab notify={notify} />
      <DaqqiAttendanceTab notify={(message, type) => notify(type || 'info', message)} />
    </div>
  );
}

const notifyTabs: NotifyTabEntry[] = [
  { key: 'customer_inbox', Component: CustomerInboxTab, spinner: 'primary' },
  { key: 'ratings', Component: RatingsTab, spinner: 'primary' },
  { key: 'cs_lives', Component: CsLivesTab, spinner: 'primary' },
  { key: 'branch_hr', Component: BranchHrTab, spinner: 'primary' },
  { key: 'whatsapp_web', Component: WhatsAppWebTab, spinner: 'emerald' },
  { key: 'team_inbox', Component: TeamInboxTab, spinner: 'emerald' },
  { key: 'service_hub', Component: ServiceHubTab, spinner: 'primary' },
  { key: 'tasks_board', Component: TasksBoardTab, spinner: 'primary' },
  { key: 'interviews', Component: InterviewsTab, spinner: 'primary' },
  { key: 'registrations', Component: RegistrationsTab, spinner: 'primary' },
  // The old «تذاكر الدعم» screen is the problems page now (8 Oct 2026); its links land there.
  { key: 'tickets', Component: CustomerInboxTab, spinner: 'primary' },
  { key: 'faq_manager', Component: FaqManagerTab, spinner: 'primary' },
  { key: 'nps_dashboard', Component: NpsDashboardTab, spinner: 'primary' },
  // One page for the team and the reports (17 Nov 2026); «daqqi_reports» stays as an old address of the same page (notifications, bookmarks).
  { key: 'daqqi_team', Component: DokkiTeamAndReportsTab, spinner: 'primary' },
  { key: 'cx_team', Component: CxTeamWithReport, spinner: 'primary' },
  { key: 'daqqi_accounting', Component: FinancialBranchTab, branchFilter: 'daqqi', spinner: 'emerald' },
  { key: 'daqqi_stats', Component: DaqqiStatsWithAttendance, spinner: 'blue' },
  { key: 'daqqi_reports', Component: DokkiTeamAndReportsTab, spinner: 'blue' },
  { key: 'financial_reports', Component: FinancialReportsHub, spinner: 'amber' },
  { key: 'recurring_expenses', Component: RecurringExpensesTab, spinner: 'primary' },
  { key: 'hr', Component: HrWithTeamPage, spinner: 'primary' },
  { key: 'hr_requests', Component: HrRequestsTab, spinner: 'primary' },
  { key: 'staff_performance', Component: StaffPerformanceHubTab, spinner: 'indigo' },
  { key: 'sales_daqqi_schedule', Component: SalesDaqqiScheduleTab, spinner: 'amber' },
  { key: 'sales_follow_up_pool', Component: FollowUpPoolTab, spinner: 'indigo' },
  { key: 'sales_team', Component: SalesTeamTab, spinner: 'indigo' },
  { key: 'subscriptions', Component: SubscriptionsTab, spinner: 'indigo' },
  { key: 'consultation_calendar', Component: ConsultationCalendarTab, spinner: 'indigo' },
  { key: 'branches_settings', Component: BranchesSettingsTab, spinner: 'indigo' },
  { key: 'offboarding', Component: OffboardingTab, spinner: 'indigo' },
  { key: 'settings_hub', Component: SettingsHubTab, spinner: 'indigo' },
  { key: 'lead_sources_settings', Component: LeadSourcesSettingsTab, spinner: 'blue' },
  { key: 'branch_workspaces', Component: BranchWorkspacesTab, spinner: 'amber' },
  { key: 'notif_inbox', Component: NotifInboxMgmtTab, spinner: 'indigo' },
  { key: 'staff_announcements', Component: StaffAnnouncementsTab, spinner: 'indigo' },
  { key: 'system_settings', Component: SystemSettingsTab, spinner: 'indigo' },
  { key: 'integrations', Component: IntegrationsTab, spinner: 'indigo' },
  { key: 'security_center', Component: SecurityCenterTab, spinner: 'indigo' },
  { key: 'campaigns', Component: CampaignsTab, spinner: 'indigo' },
];

function LoadingSpinner({ tone = 'indigo' }: { tone?: NotifyTabEntry['spinner'] }) {
  return (
    <div className="flex items-center justify-center py-20">
      <div className={`h-8 w-8 animate-spin rounded-full border-b-2 ${spinnerClassByTone[tone || 'indigo']}`} />
    </div>
  );
}

export function GeneralDashboardTabs({ activeTab, notify }: { activeTab: TabKey; notify: NotifyFn }) {
  const match = notifyTabs.find(tab => tab.key === activeTab);
  // «محاسبة الدقي» shown in the Tagamoa section filters to Tagamoa.
  const physicalBranch = usePhysicalBranch();

  if (match) {
    const { Component, branchFilter, spinner } = match;
    return (
      <Suspense fallback={<LoadingSpinner tone={spinner} />}>
        <TabErrorBoundary>
          <Component notify={notify} {...(branchFilter ? { branchFilter: branchFilter === 'daqqi' ? physicalBranch.filter : branchFilter } : {})} />
        </TabErrorBoundary>
      </Suspense>
    );
  }

  // The lecturers' and consultants' applications are their own page; the
  // employees' are 'join_us' (DashboardCustomerServiceTabs).
  if (activeTab === 'lecturer_applications') {
    return (
      <Suspense fallback={<LoadingSpinner tone="indigo" />}>
        <TabErrorBoundary>
          <JoinUsAdminTab group="teaching" />
        </TabErrorBoundary>
      </Suspense>
    );
  }

  return null;
}
