// The dashboard's state and wiring, composed from the hooks that each own one concern: the tab and its address (useDashboardRouting), what the account may
// open (useDashboardAccess), the administrators' landing (useAdminLanding), the toasts (useDashboardNotify), the screens' shared state (useDashboardPanelState),
// what an employee's frame keeps from the server (useDashboardStaffPanel), what a screen loads (useDashboardLoading) and the frame's actions (useDashboardActions).
// What is left here is the site data passed through. Dashboard.tsx draws the shell from it.
import { useSearchParams } from 'react-router-dom';
import { branchSlugToFilter } from '../branchWorkspaceFilters';
import { useSiteData } from '../../../context/SiteDataContext';
import { useDashboardDerived } from '../useDashboardDerived';
import { useDashboardRouting } from './useDashboardRouting';
import { useDashboardAccess } from './useDashboardAccess';
import { useAdminLanding } from './useAdminLanding';
import { useDashboardNotify } from './useDashboardNotify';
import { useDashboardPanelState } from './useDashboardPanelState';
import { useDashboardStaffPanel } from './useDashboardStaffPanel';
import { useDashboardLoading } from './useDashboardLoading';
import { useDashboardActions } from './useDashboardActions';

export function useDashboardModel() {
  const {
    courses,
    bundles,
    therapists,
    subscribers,
    leads,
    loadFullCrmData,
    loadFullLeads,
    loadFullSubscribers,
    ensureSiteLists, holdSiteLists,
    daqqiRounds: siteDaqqiRounds,
    bulkSetDaqqiRounds,
    staffMembers,
    orders,
    communityPosts,
    communityLibraryItems,
    communityVideos,
    communityEvents,
    content,
    notifications,
    isAdmin,
    addSubscriber,
    updateSubscriber,
    deleteSubscriber,
    addCommunityPost,
    updateCommunityPost,
    deleteCommunityPost,
    addCommunityLibraryItem,
    updateCommunityLibraryItem,
    deleteCommunityLibraryItem,
    addCommunityVideo,
    updateCommunityVideo,
    deleteCommunityVideo,
    addCommunityEvent,
    updateCommunityEvent,
    deleteCommunityEvent,
    updateOrderStatus,
    reloadOrders,
    reloadLeads,
    reloadSubscribers,
    recordSubscriberPayment,
    recordSubscriberReceipt,
    deleteOrder,
    setContentValue,
    setContentValues,
    mergeContent,
    addContentKey,
    removeContentKey,
    authUser,
    remoteReady,
    currentStaff,
    staffSelf,
    staffSelfLoading,
  } = useSiteData();

  // The tab on screen and the address it follows (useDashboardRouting.ts).
  const routing = useDashboardRouting({ isAdmin, currentStaff });
  const { navigate, onProfilePage, urlTab, activeTab, physicalBranch, ownBranchRole, setActiveTab } = routing;

  // What this account may open and do — one rule over the server's permission table (lib/access.ts), and whose lists the screens read (useDashboardAccess.ts).
  const accessState = useDashboardAccess({ currentStaff, isAdmin, staffSelf, activeTab, physicalBranch, ownBranchRole });
  const { access, branchesFromTable, isNonAdminStaff, usesStaffScopedData, readsOwnPayments, isSalesOnly, isDaqqiManager, isReceptionDaqqi, isOnlineManager, visibleMenuGroups, topLevelItems } = accessState;

  // The administrators' first screen at /dashboard (useAdminLanding.ts).
  useAdminLanding({ isAdmin, urlTab, onProfilePage, firstMenuTab: visibleMenuGroups[0]?.items[0]?.key ?? topLevelItems[0]?.key, setActiveTab });

  const [searchParams] = useSearchParams();
  const branchQueryFilter = branchSlugToFilter(searchParams.get('branch'));
  const { inboxUnreadCount, instituteBranches, branchLabelMap } = useDashboardDerived(content, notifications, branchesFromTable);

  const { notify, toastShow } = useDashboardNotify();

  const panel = useDashboardPanelState({ content });

  const staffPanel = useDashboardStaffPanel({
    isAdmin, isOnlineManager, authUser, currentStaff, staffSelf, activeTab, onProfilePage, mayViewLeads: access.can('view_leads'),
    bulkSetDaqqiRounds, mergeContent,
  });

  // What a screen loads when it opens, and how what an employee's panel holds is kept fresh (useDashboardLoading.ts).
  useDashboardLoading({
    activeTab, onProfilePage, isNonAdminStaff, usesStaffScopedData, readsOwnPayments,
    mayReadLeads: access.can('view_leads'), mayReadClients: access.can('view_subscribers'),
    loadFullCrmData, loadFullLeads, loadFullSubscribers, ensureSiteLists, holdSiteLists, fetchSalesData: staffPanel.fetchSalesData, fetchSalesDataIfStale: staffPanel.fetchSalesDataIfStale,
  });

  // «قاعدة العملاء»'s book button, the payment dialog's two saves and the orders export (useDashboardActions.ts).
  const actions = useDashboardActions({
    booking: { toastShow, setSubPayRow: panel.setSubPayRow, setSubPayDraft: panel.setSubPayDraft, setLeadPayRow: panel.setLeadPayRow, setLeadPayDraft: panel.setLeadPayDraft },
    payments: {
      notify,
      subPayRow: panel.subPayRow, leadPayRow: panel.leadPayRow, subscribers, bundles, courses, branchLabelMap, currentStaff,
      isAdmin, isSalesOnly, isDaqqiManager, isReceptionDaqqi,
      recordSubscriberPayment, recordSubscriberReceipt, reloadLeads, reloadSubscribers, fetchSalesData: staffPanel.fetchSalesData, setActiveTab,
    },
  });

  const { fetchSalesDataIfStale: _stale, ...staffShown } = staffPanel; // the polling helper stays inside the frame
  void _stale;

  return {
    courses, bundles, therapists, subscribers, leads, siteDaqqiRounds, staffMembers, communityPosts,
    communityLibraryItems, communityVideos, communityEvents, content, isAdmin, addSubscriber, updateSubscriber,
    deleteSubscriber, addCommunityPost, updateCommunityPost, deleteCommunityPost, addCommunityLibraryItem,
    updateCommunityLibraryItem, deleteCommunityLibraryItem, addCommunityVideo, updateCommunityVideo,
    deleteCommunityVideo, addCommunityEvent, updateCommunityEvent, deleteCommunityEvent, updateOrderStatus,
    reloadOrders, reloadLeads, reloadSubscribers, deleteOrder, setContentValue, setContentValues, addContentKey,
    removeContentKey, authUser, remoteReady, currentStaff, staffSelf, staffSelfLoading,
    ...panel, ...staffShown, ...actions,
    navigate, activeTabState: routing.activeTabState, setActiveTabState: routing.setActiveTabState, activeTab, physicalBranch, setActiveTab, navigateToTab: routing.navigateToTab,
    staffNavTab: routing.staffNavTab, contentHubSubTab: routing.contentHubSubTab, setContentHubSubTab: routing.setContentHubSubTab,
    isNonAdminStaff, readsOwnPayments, hasPermission: accessState.hasPermission, canOpenTab: accessState.canOpenTab, ownBranch: accessState.ownBranch, visibleMenuGroups, topLevelItems,
    isSalesOnly, isCollectionRole: accessState.isCollectionRole, isReceptionDaqqi, isSupport: accessState.isSupport, isDaqqiManager, isOnlineManager, isSalesCollectionManager: accessState.isSalesCollectionManager,
    branchQueryFilter, inboxUnreadCount, instituteBranches, notify,
  };
}
