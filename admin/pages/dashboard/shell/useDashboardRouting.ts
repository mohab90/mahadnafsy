// The tab on screen and the address it follows: the URL effect (dashboardRoutes.ts says where an address leads), the setters the menu and the panels call, the
// branch a Tagamoa address shows, the content hub's own sub-tab, and the role landing tabs.
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { isTabKey, type TabKey } from '../navigation';
import { tabForUrl, urlForTab } from '../tabUrlAliases';
import { CONTENT_HUB_TABS } from '../contentHubConfig';
import { useStaffRoleRedirects } from '../hooks/useStaffRoleRedirects';
import { branchOfRole, screenForTab, tabForScreen } from '../../../lib/physicalBranch';
import type { StaffMember } from '../../../types';
import { isBranchHrOnly, resolveUrlTab } from './dashboardRoutes';

/** What /dashboard draws for the frame before the menu is known and its first screen is opened: the account's own page, which loads nothing. */
const LANDING_PLACEHOLDER: TabKey = 'staff_home';

export function useDashboardRouting({ isAdmin, currentStaff }: { isAdmin: boolean; currentStaff: StaffMember | null | undefined }) {
  const navigate = useNavigate();
  // An employee's or a client's page is drawn UNDER the menu bar (App.tsx UnderTheMenu) with no tab of its own: the lists and the polling of the overview, the tab
  // the address defaults to, must not start for it.
  const onProfilePage = /^\/(client|staff)\//.test(useLocation().pathname);
  const { tab: urlTab, param: urlParam } = useParams<{ tab: string; param?: string }>();
  // Through tabForUrl, as the URL effect below does: /dashboard/my_clients is
  // online_clients. Taken raw, the first render after the panel mounts on that
  // address had no such screen — it drew nothing for a frame, and the lists a
  // screen loads (tabSiteLists.ts) were all fetched for a key that names none.
  const [activeTabState, setActiveTabState] = useState<TabKey>(urlTab ? tabForUrl(urlTab) : LANDING_PLACEHOLDER);

  useEffect(() => {
    if (!urlTab) return;
    const target = resolveUrlTab(urlTab);
    if ('redirect' in target) { navigate(target.redirect, { replace: true }); return; }
    if (target.tab !== activeTabState) setActiveTabState(target.tab as TabKey);
    // Keyed on the URL alone, deliberately. This effect exists to follow the
    // address bar; activeTabState is what it *sets*, and `navigate` is stable
    // for the life of the router. Listing either would re-run a URL handler on
    // a state change it just made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTab]);

  const setRouteTab = useCallback((tab: TabKey) => {
    setActiveTabState(tab);
    navigate(`/dashboard/${urlForTab(tab)}`);
  }, [navigate]);
  // «فرع التجمع زي بتاع الدقي بالظبط»: a tagamoa_* tab shows the daqqi_* screen
  // for the Tagamoa branch (lib/physicalBranch.tsx). The screens see the Dokki
  // name; a link they open stays in the branch being shown.
  const { screen: activeScreen, branch: physicalBranch } = screenForTab(activeTabState);
  const ownBranchRole = branchOfRole(currentStaff?.role);
  const setActiveTab = useCallback(
    (tab: TabKey) => setRouteTab(tabForScreen(tab, physicalBranch) as TabKey),
    [setRouteTab, physicalBranch],
  );

  // For the panels that type their navigation callback as `(tab: string)`
  // because they build the name from data. setActiveTab cannot be handed to them
  // directly — it takes only TabKey — and forcing it through with a cast would
  // let an unknown name blank the dashboard. Unknown names are refused loudly
  // here instead, so a wrong one is a console message rather than an empty page.
  const navigateToTab = useCallback((tab: string) => {
    if (isTabKey(tab)) { setActiveTab(tab); return; }
    console.warn(`[dashboard] refused navigation to unknown tab: ${tab}`);
  }, [setActiveTab]);
  // A branch manager's HR is their branch's: «الموارد البشرية» from any link or
  // address opens it, not the institute's HR they are refused.
  const branchHrOnly = isBranchHrOnly(currentStaff?.role);
  const activeTab = (branchHrOnly && activeScreen === 'hr' ? 'branch_hr' : activeScreen) as TabKey;

  useStaffRoleRedirects({ isAdmin, currentStaff: currentStaff ?? null, urlTab, setActiveTabState });

  // -- URL: when staff_settings tab is active, reflect username in URL ------
  useEffect(() => {
    if (activeTab === 'staff_settings' && currentStaff) {
      const username = (currentStaff.email || '').split('@')[0] || String(currentStaff.id);
      if (urlParam !== username) navigate(`/dashboard/staff_settings/${username}`, { replace: true });
    }
    // urlParam is read but not listed on purpose: this effect writes the URL, so
    // depending on it would re-enter on the navigation it just performed.
    // currentStaff is keyed by id for the usual reason — the object is replaced
    // on every context refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, currentStaff?.id]);

  // The Tagamoa section shows once the branch is on (الإعدادات ← الفروع), and a
  // branch's own staff see their branch's section only.
  // A Tagamoa employee's bar lists the Dokki screens' names; they open at Tagamoa.
  const staffNavTab = useCallback(
    (tab: TabKey) => setRouteTab((ownBranchRole === 'TAGAMOA' ? tabForScreen(tab, 'TAGAMOA') : tab) as TabKey),
    [setRouteTab, ownBranchRole],
  );

  // -- Content Hub sub-tab ---------------------------------------------------
  // 'content_hub' itself means no page is open: the hub shows its grid of pages.
  const [contentHubSubTab, setContentHubSubTabState] = useState<TabKey>('content_hub');
  // Same shape as navigateToTab: the content-hub panels choose their sub-tab
  // from data, so the name arrives as a string and is checked before it lands.
  // Checked against the hub's own pages, not the sidebar: isTabKey knows only
  // menu keys, and none of these is one — so every page but the default was
  // refused, and «الشروط والسياسات», «عن المعهد», the footer and the ten page
  // editors did nothing when clicked.
  const setContentHubSubTab = useCallback((tab: string) => {
    const page = CONTENT_HUB_TABS.find(t => t.key === tab);
    if (page) { setContentHubSubTabState(page.key); return; }
    if (isTabKey(tab)) { setContentHubSubTabState(tab); return; }
    console.warn(`[dashboard] refused content-hub sub-tab: ${tab}`);
  }, []);
  // /dashboard/content_hub/<page> opens that page's editor — the settings hub
  // links each part of the site straight to its editor — and /dashboard/content_hub
  // alone is the grid of pages, so the sidebar entry and «كل الصفحات» land there.
  useEffect(() => {
    if (urlTab === 'content_hub' && urlParam && CONTENT_HUB_TABS.some(t => t.key === urlParam)) setContentHubSubTab(urlParam);
    else if (urlTab === 'content_hub' && !urlParam) setContentHubSubTab('content_hub');
  }, [urlTab, urlParam, setContentHubSubTab]);

  return {
    navigate, onProfilePage, urlTab, urlParam,
    activeTabState, setActiveTabState, activeTab, activeScreen, physicalBranch, ownBranchRole,
    setActiveTab, navigateToTab, staffNavTab, contentHubSubTab, setContentHubSubTab,
  };
}
