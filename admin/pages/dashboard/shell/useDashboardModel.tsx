// The dashboard's state and wiring, gathered from the hooks that each own one concern: the tab and its address (useDashboardRouting), what the account may
// open (useDashboardAccess), the small figures (useDashboardFigures), what a screen loads (useDashboardLoading) and the payment handlers
// (useDashboardPayments). What is left here is the site data, the editor drafts and the pass-through state. Dashboard.tsx draws the shell from it.
import { useCallback, useEffect, useState } from 'react';
import { isTabKey } from '../navigation';
import { branchSlugToFilter } from '../branchWorkspaceFilters';
import { useSearchParams } from 'react-router-dom';
import type { OrderItem } from '../../../types';
import { useSiteData } from '../../../context/SiteDataContext';
import { useToast } from '../../../../shared/ui/Toast';
import { useScreenPresence } from './useScreenPresence';
import { useDueFollowups } from './useDueFollowups';
import { useContentEditorDrafts } from '../hooks/useContentEditorDrafts';
import { useLeadFilters } from '../useLeadFilters';
import { useSubscriberFilters } from '../useSubscriberFilters';
import { useSubscriberModals } from '../hooks/useSubscriberModals';
import { useOrdersFinanceState } from '../hooks/useOrdersFinanceState';
import { useLeadCrmTabState } from '../hooks/useLeadCrmTabState';
import { exportOrdersCsv } from '../dashboardExports';
import { useDashboardBadges } from '../useDashboardBadges';
import { useOnlineManagerSummary } from '../useOnlineManagerSummary';
import { useNotificationsBell } from '../useNotificationsBell';
import { useStaffOwnData } from '../useStaffOwnData';
import { useDashboardDerived } from '../useDashboardDerived';
import { useSaveFailureToasts } from './useSaveFailureToasts';
import { useDashboardRouting } from './useDashboardRouting';
import { useDashboardAccess } from './useDashboardAccess';
import { useDashboardFigures } from './useDashboardFigures';
import { useDashboardLoading } from './useDashboardLoading';
import { useDashboardPayments } from './useDashboardPayments';
import { useClientDbBooking } from './useClientDbBooking';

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
    ensureSiteLists,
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
  const {
    navigate, onProfilePage, urlTab,
    activeTabState, setActiveTabState, activeTab, physicalBranch, ownBranchRole,
    setActiveTab, navigateToTab, staffNavTab, contentHubSubTab, setContentHubSubTab,
  } = useDashboardRouting({ isAdmin, currentStaff });

  // What this account may open and do — one rule over the server's permission table (lib/access.ts), and whose lists the screens read (useDashboardAccess.ts).
  const {
    access, branchesFromTable, isNonAdminStaff, usesStaffScopedData, readsOwnPayments,
    hasPermission, canOpenTab, ownBranch, visibleMenuGroups,
    isSalesOnly, isCollectionRole, isReceptionDaqqi, isSupport, isDaqqiManager, isOnlineManager, isSalesCollectionManager,
  } = useDashboardAccess({ currentStaff, isAdmin, staffSelf, activeTab, physicalBranch, ownBranchRole });

  // /dashboard names no tab: for the owner and the administrators it opens the first screen of their menu («لوحة الإدارة»), not the deleted «نظرة عامة».
  // Staff keep their role's own landing (hooks/useStaffRoleRedirects.ts: the Dokki desk on its schedule, the online manager on its clients…): from 19 Nov
  // this effect ran for them too, raced that landing and opened another screen — the Dokki manager could not get past the sign-in.
  const firstMenuTab = visibleMenuGroups[0]?.items[0]?.key;
  useEffect(() => {
    if (!isAdmin || urlTab || onProfilePage || !firstMenuTab || !isTabKey(firstMenuTab)) return;
    setActiveTab(firstMenuTab);
  // When the menu is known, and whenever the address is /dashboard again: a later change of the menu cannot move a screen the person chose (the address then names it).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, firstMenuTab, urlTab]);

  const [searchParams] = useSearchParams();
  const branchQueryFilter = branchSlugToFilter(searchParams.get('branch'));
  const { inboxUnreadCount, instituteBranches, branchLabelMap } = useDashboardDerived(content, notifications, branchesFromTable);

  // notify must be a stable reference: it used to be recreated on every
  // Dashboard render, and every tab's `useEffect(..., [notify])` fetch-once
  // hook saw that as a changed dependency and re-fired. Normally invisible
  // (a successful fetch just calls setState, doesn't touch notify again),
  // but a tab whose initial fetch fails calls notify('error', ...) inside
  // the same effect — which re-renders Dashboard, mints a new notify, and
  // re-fires the effect. Confirmed live: OtpSettingsTab's OTP-config fetch
  // was failing, and the resulting tight loop hammered
  // /api/admin/sys-config?section=otp_provider dozens of times a second
  // until the rate limiter started 429-ing it too — staff could not reliably
  // open أو save واتساب/OTP channel settings. toast.show is already stable
  // (useCallback([]) in shared/ui/Toast.tsx); notify only needed to stop
  // being rebuilt on top of it.
  const { show: toastShow } = useToast();
  // 'warning' is included because the toast renders it (its own icon and colour
  // in shared/ui/Toast.tsx) and several tab components declare their notify prop
  // with it. Leaving it out here made this callback unassignable to those props:
  // a handler that accepts fewer kinds than the caller may pass is not a
  // substitute for one that accepts them all.
  const notify = useCallback(
    (type: 'success' | 'error' | 'info' | 'warning', text: string) => toastShow(text, type),
    [toastShow]
  );

  // A save the server refused is a toast, with its reason (useSaveFailureToasts.ts).
  useSaveFailureToasts(notify);

  const {
    searchText, setSearchText,
    newContentKey, setNewContentKey,
    newContentValue, setNewContentValue,
    contentEdits, setContentEdits,
    policyDrafts, setPolicyDrafts,
    instituteGalleryUrlInput, setInstituteGalleryUrlInput,
    instituteGalleryUploadRef,
  } = useContentEditorDrafts(content);

  const [lectureCourseId, setLectureCourseId] = useState('');

  const {
    subscriberCourseFilter, setSubscriberCourseFilter,
  } = useSubscriberFilters();
  // Reception Daqqi role — daqqi clients tab state
  const [daqqiSubSearch, setDaqqiSubSearch] = useState('');
  const [daqqiAccDateFrom, setDaqqiAccDateFrom] = useState('');
  const [daqqiAccDateTo, setDaqqiAccDateTo] = useState('');
  // Refund requests section state (shared with refund_requests tab)
  const {
    refundActionSaving, setRefundActionSaving,
    subPayRow, setSubPayRow,
    subPayDraft, setSubPayDraft,
  } = useSubscriberModals();

  const {
    salesNotifOpen, setSalesNotifOpen,
    onlineMgrFollowupOpen, setOnlineMgrFollowupOpen,
    onlineMgrNewEventsOpen, setOnlineMgrNewEventsOpen,
    quickBookOpen, setQuickBookOpen,
    quickBookSearch, setQuickBookSearch,
    leadPayRow, setLeadPayRow,
    leadPayDraft, setLeadPayDraft,
    leadsSalesTargets,
  } = useLeadCrmTabState(access.can('view_leads'));

  const {
    setLeadsFollowupFilter,
  } = useLeadFilters();
  const [onlineMgrAcademyOpen, setOnlineMgrAcademyOpen] = useState(false);
  // -- Horizontal dropdown nav state --
  const [activeDropdownGroup, setActiveDropdownGroup] = useState<string|null>(null);
  const [dropdownRect, setDropdownRect] = useState<DOMRect | null>(null);

  // -- In-app Notifications Bell --------------------------------------------
  const {
    notifRows, setNotifRows,
    notifUnread, setNotifUnread,
    notifOpen, setNotifOpen,
    notifRef, notifError, refreshNotifs,
  } = useNotificationsBell(Boolean(authUser));

  // The payment proofs waiting (useDashboardFigures.ts).
  const { pendingProofsCount } = useDashboardFigures({ isAdmin });

  // «مين فاتح السيستم دلوقتي»: the panel says it is open, with the screen on show, once a minute while the tab is in front (and when it comes back to the
  // front), and at once when the screen changes — which counts, on the server, as something the employee did. Nothing else is sent: no address, no device.
  useScreenPresence(activeTab, Boolean(authUser) && !onProfilePage);

  const {
    orderSearch, setOrderSearch,
    orderStatusFilter, setOrderStatusFilter,
    orderTypeFilter, setOrderTypeFilter,
    orderMethodFilter, setOrderMethodFilter,
    orderDateFrom, setOrderDateFrom,
    orderDateTo, setOrderDateTo,
    orderReviewTab, setOrderReviewTab,
    orderStaffFilter, setOrderStaffFilter,
    omOrdReviewTab, setOmOrdReviewTab,
    showAddTransfer, setShowAddTransfer,
    linkTransferModal, setLinkTransferModal,
    linkOrderModal, setLinkOrderModal,
  } = useOrdersFinanceState();

  // Community sub-tab
  const [communityAdminTab, setCommunityAdminTab] = useState<'pending' | 'posts' | 'library' | 'videos' | 'events' | 'comments'>('pending');

  const filteredContent = Object.entries(content).filter(([key, value]) => `${key} ${value}`.toLowerCase().includes(searchText.toLowerCase()));

  // -- Own-data for non-admin staff: the Dokki rounds, the team and the content (no lists of clients or leads) ----
  const {
    salesOwnDaqqiRounds, setSalesOwnDaqqiRounds,
    onlineTeamMembers,
    salesDataLoading,
    fetchSalesData, fetchSalesDataIfStale,
  } = useStaffOwnData({
    isAdmin,
    isOnlineManager,
    staffSelf,
    currentStaff,
    setStaffScopedRounds: bulkSetDaqqiRounds,
    mergeContent,
  });
  // The bell's count, for every employee: one COUNT from the server, in the session's own scope, where it used
  // to be the leads loaded on every screen (the 500 newest for an admin, all of them for an employee) to count
  // their follow-ups. Refreshed every two minutes and after a write anywhere (crmChanged).
  // Only for a role that may see leads: the count is refused (403) to the others.
  const countsOwnFollowups = !!currentStaff && access.can('view_leads');
  const dueFollowups = useDueFollowups(countsOwnFollowups);
  // The online manager's badges and panels: the server counts and lists them (useOnlineManagerSummary).
  const onlineManagerSummary = useOnlineManagerSummary(isOnlineManager);
  const {
    staffNotifBadge,
    onlineMgrFollowupBadge,
    onlineMgrNewEventsBadge,
  } = useDashboardBadges({
    currentStaff,
    isOnlineManager,
    dueFollowups,
    onlineManagerSummary,
  });

  // What a screen loads when it opens, and how what an employee's panel holds is kept fresh (useDashboardLoading.ts).
  useDashboardLoading({
    activeTab, onProfilePage, isNonAdminStaff, usesStaffScopedData, readsOwnPayments,
    mayReadLeads: access.can('view_leads'), mayReadClients: access.can('view_subscribers'),
    loadFullCrmData, loadFullLeads, loadFullSubscribers, ensureSiteLists, fetchSalesData, fetchSalesDataIfStale,
  });

  // «الطلبات والمدفوعات» is a page of the server's list, counted by the database (tabs/orders/useOrdersDesk.ts): the institute's for the administration, the person's own clients'
  // (GET /staff/payments) for an employee who keeps the accounts; the online manager has his own desk (usePaymentsDesk).


  const exportFilteredOrdersCsv = (rows: OrderItem[]) => exportOrdersCsv(rows);

  // «قاعدة العملاء»'s book button (useClientDbBooking.ts) and the payment dialog's two saves (useDashboardPayments.ts).
  const { handleClientDbBook } = useClientDbBooking({ toastShow, setSubPayRow, setSubPayDraft, setLeadPayRow, setLeadPayDraft });
  const { handleSubPayment, handleLeadPayment } = useDashboardPayments({
    notify,
    subPayRow, leadPayRow, subscribers, bundles, courses, branchLabelMap, currentStaff,
    isAdmin, isSalesOnly, isDaqqiManager, isReceptionDaqqi,
    recordSubscriberPayment, reloadLeads, reloadSubscribers, fetchSalesData, setActiveTab,
  });

  return {
    courses, bundles, therapists, subscribers, leads, siteDaqqiRounds, staffMembers, communityPosts,
    communityLibraryItems, communityVideos, communityEvents, content, isAdmin, addSubscriber, updateSubscriber,
    deleteSubscriber, addCommunityPost, updateCommunityPost, deleteCommunityPost, addCommunityLibraryItem,
    updateCommunityLibraryItem, deleteCommunityLibraryItem, addCommunityVideo, updateCommunityVideo,
    deleteCommunityVideo, addCommunityEvent, updateCommunityEvent, deleteCommunityEvent, updateOrderStatus,
    reloadOrders, reloadLeads, reloadSubscribers, deleteOrder, setContentValue, setContentValues, addContentKey,
    removeContentKey, authUser, remoteReady, currentStaff, staffSelf, staffSelfLoading, searchText, setSearchText,
    newContentKey, setNewContentKey, newContentValue, setNewContentValue, contentEdits, setContentEdits,
    policyDrafts, setPolicyDrafts, instituteGalleryUrlInput, setInstituteGalleryUrlInput, instituteGalleryUploadRef,
    subscriberCourseFilter, setSubscriberCourseFilter, refundActionSaving, setRefundActionSaving, subPayRow,
    setSubPayRow, subPayDraft, setSubPayDraft, salesNotifOpen, setSalesNotifOpen, onlineMgrFollowupOpen,
    setOnlineMgrFollowupOpen, onlineMgrNewEventsOpen, setOnlineMgrNewEventsOpen, quickBookOpen, setQuickBookOpen,
    quickBookSearch, setQuickBookSearch, leadPayRow, setLeadPayRow, leadPayDraft, setLeadPayDraft, leadsSalesTargets,
    setLeadsFollowupFilter, notifRows, setNotifRows, notifUnread, setNotifUnread, notifOpen, setNotifOpen, notifRef,
    notifError, refreshNotifs, orderSearch, setOrderSearch, orderStatusFilter, setOrderStatusFilter, orderTypeFilter,
    setOrderTypeFilter, orderMethodFilter, setOrderMethodFilter, orderDateFrom, setOrderDateFrom, orderDateTo,
    setOrderDateTo, orderReviewTab, setOrderReviewTab, orderStaffFilter, setOrderStaffFilter, omOrdReviewTab,
    setOmOrdReviewTab, showAddTransfer, setShowAddTransfer, linkTransferModal, setLinkTransferModal, linkOrderModal,
    setLinkOrderModal, isSalesOnly, isCollectionRole, isReceptionDaqqi, isSupport, isDaqqiManager, isOnlineManager,
    isSalesCollectionManager, salesOwnDaqqiRounds, setSalesOwnDaqqiRounds, onlineTeamMembers, salesDataLoading,
    fetchSalesData, staffNotifBadge, onlineMgrFollowupBadge, onlineMgrNewEventsBadge, branchQueryFilter,
    inboxUnreadCount, instituteBranches, notify, lectureCourseId, setLectureCourseId, daqqiSubSearch,
    setDaqqiSubSearch, daqqiAccDateFrom, setDaqqiAccDateFrom, daqqiAccDateTo, setDaqqiAccDateTo,
    navigate, activeTabState, setActiveTabState, pendingProofsCount, onlineMgrAcademyOpen, setOnlineMgrAcademyOpen,
    activeDropdownGroup, setActiveDropdownGroup, dropdownRect, setDropdownRect,
    physicalBranch, setActiveTab, navigateToTab, activeTab, communityAdminTab, setCommunityAdminTab, filteredContent,
    isNonAdminStaff, onlineManagerSummary, handleClientDbBook, readsOwnPayments,
    hasPermission, canOpenTab, staffNavTab, ownBranch, visibleMenuGroups,
    exportFilteredOrdersCsv, contentHubSubTab, setContentHubSubTab, handleSubPayment, handleLeadPayment,
  };
}
