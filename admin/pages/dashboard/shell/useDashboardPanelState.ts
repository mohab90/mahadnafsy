// The state the dashboard's screens share and the frame keeps for them: the content editor's drafts and search, the small filters and open/closed flags of the
// sales, online-manager, Dokki, orders and community screens, and the payment dialog's rows. Nothing here reads the server; each piece is a hook of its own.
import { useState } from 'react';
import { useContentEditorDrafts } from '../hooks/useContentEditorDrafts';
import { useLeadFilters } from '../useLeadFilters';
import { useSubscriberFilters } from '../useSubscriberFilters';
import { useSubscriberModals } from '../hooks/useSubscriberModals';
import { useOrdersFinanceState } from '../hooks/useOrdersFinanceState';
import { useLeadCrmTabState } from '../hooks/useLeadCrmTabState';

export function useDashboardPanelState({ content, mayViewLeads }: { content: Record<string, string>; mayViewLeads: boolean }) {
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
  } = useLeadCrmTabState(mayViewLeads);

  const {
    setLeadsFollowupFilter,
  } = useLeadFilters();
  const [onlineMgrAcademyOpen, setOnlineMgrAcademyOpen] = useState(false);
  // -- Horizontal dropdown nav state --
  const [activeDropdownGroup, setActiveDropdownGroup] = useState<string|null>(null);
  const [dropdownRect, setDropdownRect] = useState<DOMRect | null>(null);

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

  return {
    searchText, setSearchText, newContentKey, setNewContentKey, newContentValue, setNewContentValue, contentEdits, setContentEdits,
    policyDrafts, setPolicyDrafts, instituteGalleryUrlInput, setInstituteGalleryUrlInput, instituteGalleryUploadRef,
    lectureCourseId, setLectureCourseId, subscriberCourseFilter, setSubscriberCourseFilter,
    daqqiSubSearch, setDaqqiSubSearch, daqqiAccDateFrom, setDaqqiAccDateFrom, daqqiAccDateTo, setDaqqiAccDateTo,
    refundActionSaving, setRefundActionSaving, subPayRow, setSubPayRow, subPayDraft, setSubPayDraft,
    salesNotifOpen, setSalesNotifOpen, onlineMgrFollowupOpen, setOnlineMgrFollowupOpen, onlineMgrNewEventsOpen, setOnlineMgrNewEventsOpen,
    quickBookOpen, setQuickBookOpen, quickBookSearch, setQuickBookSearch, leadPayRow, setLeadPayRow, leadPayDraft, setLeadPayDraft, leadsSalesTargets,
    setLeadsFollowupFilter, onlineMgrAcademyOpen, setOnlineMgrAcademyOpen, activeDropdownGroup, setActiveDropdownGroup, dropdownRect, setDropdownRect,
    orderSearch, setOrderSearch, orderStatusFilter, setOrderStatusFilter, orderTypeFilter, setOrderTypeFilter, orderMethodFilter, setOrderMethodFilter,
    orderDateFrom, setOrderDateFrom, orderDateTo, setOrderDateTo, orderReviewTab, setOrderReviewTab, orderStaffFilter, setOrderStaffFilter,
    omOrdReviewTab, setOmOrdReviewTab, showAddTransfer, setShowAddTransfer, linkTransferModal, setLinkTransferModal, linkOrderModal, setLinkOrderModal,
    communityAdminTab, setCommunityAdminTab, filteredContent,
  };
}
