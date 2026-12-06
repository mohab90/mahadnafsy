// What the frame loads for the screen on show: the whole tables a screen needs (only for an account that may read them) and the context's on-demand lists
// (dashboardRules.ts loadPlanForTab says which), what an employee's panel holds (the Dokki rounds, the team, the content) and how it is kept fresh.
import { useEffect } from 'react';
import { setStaffListsWanted } from '../../../lib/crmChanged';
import { staffClientsArePaged, staffScreenPagesFromServer } from '../staffListTabs';
import { loadPlanForTab } from './dashboardRules';
import type { SiteList } from '../../../context/site-data-hooks/siteLists';

type Args = {
  activeTab: string;
  onProfilePage: boolean;
  isNonAdminStaff: boolean;
  usesStaffScopedData: boolean;
  readsOwnPayments: boolean;
  mayReadLeads: boolean;
  mayReadClients: boolean;
  loadFullCrmData: () => Promise<unknown> | void;
  loadFullLeads: () => Promise<unknown> | void;
  loadFullSubscribers: () => Promise<unknown> | void;
  ensureSiteLists: (lists: readonly SiteList[]) => Promise<unknown> | void;
  /** The open screen's lists are held while it is open, so the background refresh keeps them, and only them, fresh. */
  holdSiteLists: (lists: readonly SiteList[]) => () => void;
  fetchSalesData: () => Promise<unknown> | void;
  fetchSalesDataIfStale: (maxAgeMs: number) => Promise<unknown> | void;
};

export function useDashboardLoading({
  activeTab, onProfilePage, isNonAdminStaff, usesStaffScopedData, readsOwnPayments, mayReadLeads, mayReadClients,
  loadFullCrmData, loadFullLeads, loadFullSubscribers, ensureSiteLists, holdSiteLists, fetchSalesData, fetchSalesDataIfStale,
}: Args): void {
  // A write on a screen that pages from the server reloads no list (lib/crmChanged.ts).
  useEffect(() => {
    setStaffListsWanted(!isNonAdminStaff || !staffScreenPagesFromServer(activeTab));
    return () => setStaffListsWanted(true);
  }, [isNonAdminStaff, activeTab]);

  const clientsArePaged = staffClientsArePaged(activeTab);
  useEffect(() => {
    if (onProfilePage) return undefined;
    const plan = loadPlanForTab({ activeTab, clientsArePaged, mayReadLeads, mayReadClients, usesStaffScopedData, readsOwnPayments });
    if (plan.full === 'crm') void loadFullCrmData();
    else if (plan.full === 'leads') void loadFullLeads();
    else if (plan.full === 'subscribers') void loadFullSubscribers();
    // After the full loads above, so a list a full load is bringing waits for it.
    void ensureSiteLists(plan.lists);
    return holdSiteLists(plan.lists);
  }, [onProfilePage, activeTab, clientsArePaged, usesStaffScopedData, readsOwnPayments, mayReadLeads, mayReadClients, loadFullCrmData, loadFullLeads, loadFullSubscribers, ensureSiteLists, holdSiteLists]);

  useEffect(() => {
    void fetchSalesData();
  }, [fetchSalesData]);

  // Background refresh of what an employee's panel holds (the Dokki rounds, the team, the content) every two minutes
  // and on return to the tab; fetchSalesData no-ops for real admins.
  useEffect(() => {
    let cancelled = false;
    // Both are passive: they ask only when the last refresh is older than the timer.
    const pollId = setInterval(() => { if (document.visibilityState !== 'visible') return; if (!cancelled) void fetchSalesDataIfStale(110 * 1000); }, 2 * 60 * 1000);
    const onVisible = () => {
      if (!cancelled && document.visibilityState === 'visible') void fetchSalesDataIfStale(2 * 60 * 1000);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchSalesData, fetchSalesDataIfStale]);
}
