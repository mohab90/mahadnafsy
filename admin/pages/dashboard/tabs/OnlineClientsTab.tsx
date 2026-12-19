import { isCollectionJob } from '../../../constants/permissions';
import React from 'react';
import { housingNeedOf, type HousingNeed } from './daqqi/daqqiHousingNeeds';
import { usePaymentBoxes } from '../../../lib/paymentMethods';
import type {
  Bundle, Course,
  DaqqiRound,
  StaffMember, SubscriberItem,
} from '../../../types';
import { normBranchId } from '../dashboardShared';
import type { PaymentDraft } from '../../../components/PaymentModal';
import SectionCustomTabs from './SectionCustomTabs';
import { OnlineClientConvertModal } from './OnlineClientConvertModal';
import { DaqqiHousingModal } from './DaqqiHousingModal';
import { NewSubscriberModal } from './NewSubscriberModal';
import { useNewClientForm } from './online-clients-sections/useNewClientForm';
import { OnlineClientsKpiStrip } from './OnlineClientsKpiStrip';
import { OldDataImportSection } from './online-clients-sections/OldDataImportSection';
import { BulkActionBar } from './online-clients-sections/BulkActionBar';
import { ClientsPagination } from './online-clients-sections/ClientsPagination';
import { ViewTabsBar } from './online-clients-sections/ViewTabsBar';
import { FiltersToolbar, NO_COLLECTOR } from './online-clients-sections/FiltersToolbar';
import { ClientsTable } from './online-clients-sections/ClientsTable';
import { InstallmentPlansModal } from './online-clients-sections/InstallmentPlansModal';
import { CollectionSettingsModal } from './online-clients-sections/CollectionSettingsModal';
import { OnlineImportModal } from './online-clients-sections/OnlineImportModal';
import { OldDataDistributionPanel } from './online-clients-sections/OldDataDistributionPanel';
import { LayoutToggle } from './online-clients-sections/LayoutToggle';
import { useClientsFilters } from './online-clients-sections/useClientsFilters';
import { useClientColumns } from './online-clients-sections/useClientColumns';
import { useClientsDialogs, useBulkSelection } from './online-clients-sections/useClientsDialogs';
import { useServerClients } from './online-clients-sections/useServerClients';
import { useConvertDialog } from './online-clients-sections/useConvertDialog';
import { buildHousingMap, pageSizeFor } from './online-clients-sections/clientsScreenRules';
import { usePhysicalBranch } from '../../../lib/physicalBranch';
import { itemShowsIn, type BranchTest } from '../../../lib/coursePlacement';
import {
  formatCompactNumber,
  isInternationalSubscriber,
  isOnlineClient,
  subscriberMarket,
  clientCurrency,
} from './onlineClientsUtils';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

interface Props {
  activeTab: string;
  courses: Course[];
  bundles: Bundle[];
  staffMembers: StaffMember[];
  content: Record<string, string>;
  salesOwnDaqqiRounds: DaqqiRound[];
  setSalesOwnDaqqiRounds: React.Dispatch<React.SetStateAction<DaqqiRound[] | null>>;
  updateSubscriber: (s: SubscriberItem, only?: string[]) => Promise<boolean>;
  addSubscriber: (s: SubscriberItem) => Promise<boolean>;
  reloadSubscribers: () => Promise<void>;
  reloadLeads: () => Promise<void>;
  deleteSubscriber: (id: string) => Promise<boolean>;
  notify: NotifyFn;
  isDaqqiManager: boolean;
  canDeleteSubscriber: boolean;
  isReceptionDaqqi: boolean;
  isAdmin: boolean;
  isOnlineManager: boolean;
  isNonAdminStaff: boolean;
  currentStaff: StaffMember | null;
  staffSelf: StaffMember | null;
  onlineTeamMembers: StaffMember[];
  setSubPayRow: (row: SubscriberItem | null) => void;
  setSubPayDraft: React.Dispatch<React.SetStateAction<PaymentDraft>>;
  branchFilter?: string;
}

const NO_ROWS: SubscriberItem[] = [];
const marketOf = (s: SubscriberItem) => (isOnlineClient(s) ? subscriberMarket(s) : null);

export default function OnlineClientsTab({
  activeTab,
  courses, bundles, staffMembers, content, salesOwnDaqqiRounds,
  updateSubscriber: updateSubscriberProp, reloadSubscribers: reloadSubscribersProp, reloadLeads, deleteSubscriber: deleteSubscriberProp, notify,
  isDaqqiManager, canDeleteSubscriber, isAdmin, isOnlineManager, currentStaff,
  onlineTeamMembers,
  setSubPayRow, setSubPayDraft,
  branchFilter,
}: Props) {
  // One list for every box dropdown: what الإعدادات lists, plus every box the
  // institute has collected into. A hook, so it is read once at the top —
  // the dropdowns below sit inside conditional blocks and callbacks.
  const paymentBoxes = usePaymentBoxes(content['finance.payment_methods']);

  // Dokki's clients, or Tagamoa's when shown in its section (lib/physicalBranch.tsx).
  const physicalBranch = usePhysicalBranch();
  const isDaqqiClientsTab = activeTab === 'daqqi_clients';
  // «مشترك جديد» is one form for the management, the collection accounts and the Dokki desk
  // (NewSubscriberModal). A collection officer's new customer is a booking the manager reviews, and
  // nothing is added until the transfer is confirmed. Their customers are online ones, so the booking
  // starts there, not at Daqqi.
  const isCollectionStaff = isCollectionJob(currentStaff?.role);
  const newClientBranch = isCollectionStaff ? 'ONLINE_EGYPT' : physicalBranch.key;

  const filters = useClientsFilters(activeTab);
  const columns = useClientColumns();
  const dialogs = useClientsDialogs();
  const bulk = useBulkSelection();

  const pageSize = pageSizeFor(filters.layout);
  const clientsFilters = {
    view: filters.viewTab, q: filters.search, from: filters.dateFrom, to: filters.dateTo, course: filters.course,
    collector: filters.collector, status: filters.status, cert: filters.cert, remaining: filters.remaining,
    // The Dokki screen asks for its own physical branch (the schedule's), not a workspace link's.
    follow: filters.follow, branch: isDaqqiClientsTab ? physicalBranch.key : (branchFilter || ''),
    housing: filters.housing, round: filters.round, reception: filters.reception,
  };
  const server = useServerClients({
    activeTab, filters: clientsFilters, source: isDaqqiClientsTab ? 'dokki' : 'staff', page: filters.page, setPage: filters.setPage, pageSize,
    updateSubscriber: updateSubscriberProp, deleteSubscriber: deleteSubscriberProp, reloadSubscribers: reloadSubscribersProp,
  });
  const { paged, serverPage, serverData, patchRows, reloadSubscribers, updateSubscriber, deleteSubscriber } = server;
  const newClient = useNewClientForm({
    notify, physicalBranchKey: physicalBranch.key, newClientBranch, isCollectionStaff, isDaqqiClientsTab, courses, bundles, reloadSubscribers,
    reloadPage: () => { if (paged) void serverPage.reload(); },
  });
  const convert = useConvertDialog({ notify, updateSubscriber, patchRows, reloadSubscribers, reloadLeads, physicalBranch });

  // Housing is per COURSE (daqqi/daqqiHousingNeeds.ts): a client seated in one course's round still needs the others they hold. The map keeps the one
  // round the client follows (the reception); this says which of their courses are seated. For the rows on screen: which clients the housing and round
  // filters keep, the booking-year tabs and their counts are the server's (api/lib/staffClientsView.js, buildView with `dokki`).
  const housingMap = buildHousingMap(isDaqqiClientsTab ? salesOwnDaqqiRounds : []);
  const housingNeeds = new Map<string, HousingNeed>();
  if (isDaqqiClientsTab) {
    for (const subscriber of serverData?.rows ?? []) housingNeeds.set(subscriber.id, housingNeedOf(salesOwnDaqqiRounds ?? [], bundles, subscriber));
  }

  // عملاء الدقي is the Daqqi desk and stays Daqqi-only; the online screen holds online clients only — محلي، سعودي، دولي. A client split between
  // branches (a course placed in another — lib/coursePlacement.ts) belongs to both: a branch lists the clients it owns and the ones with a course placed in it.
  const isDokkiHere: BranchTest = branch => normBranchId(branch) === physicalBranch.key;
  const isOnlineHere: BranchTest = branch => !['DAQQI', 'TAGAMOA'].includes(normBranchId(branch) || '');
  const hereTest = isDaqqiClientsTab ? isDokkiHere : isOnlineHere;

  // The numbers above the table are the server's: no list of clients is held here, both screens page from the server (useStaffClientsPage).
  const figures = serverData?.figures;
  const unassignedMatching = serverData?.unassignedMatching ?? 0;
  const followCounts = serverData?.followCounts ?? { overdue: 0, today: 0, tomorrow: 0 };
  const matchingCount = serverData?.total ?? 0;
  const totalPages = server.serverPages;
  const safePage = Math.min(filters.page, totalPages);
  const pageRows = serverData?.rows ?? [];

  return (
    <article className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm" dir="rtl">
      {/* One element serves both halves of this screen: the same
          component is mounted under 'daqqi' when the الدقي clients
          tab is open and 'online' otherwise, so each keeps its own
          set of staff-built tabs without a second implementation. */}
      <OnlineClientsKpiStrip
        isDaqqiClientsTab={isDaqqiClientsTab}
        allCombined={NO_ROWS}
        collTodayRev={figures?.today ?? 0}
        collWeekRev={figures?.week ?? 0}
        collMonthRev={figures?.month ?? 0}
        collTotalRem={figures?.remaining ?? 0}
        fmtK={formatCompactNumber}
        marketOf={marketOf}
        counts={paged ? figures : undefined}
      />

      {/* === Tabs row === */}
      <ViewTabsBar
        onOpenSectionTabs={isAdmin ? () => dialogs.setShowSectionTabs(true) : undefined}
        onOpenCollectionSettings={(isAdmin || isOnlineManager) ? () => dialogs.setCollectionSettingsOpen(true) : undefined}
        onOpenImport={(isAdmin || isOnlineManager) ? () => dialogs.setImportOpen(true) : undefined}
        customTabsSlot={filters.setCustomTabsSlot}
        customTabOpen={!!filters.customTabId}
        staffMembers={staffMembers}
        isDaqqiClientsTab={isDaqqiClientsTab}
        allCombined={NO_ROWS}
        isIntlSub={isInternationalSubscriber}
        marketOf={marketOf}
        collOnlineViewTab={filters.viewTab}
        setCollOnlineViewTab={filters.setViewTab}
        setCollOnlinePage={filters.setPage}
        filtered={NO_ROWS}
        tabCounts={paged ? serverData?.tabCounts ?? {} : undefined}
        countsLoading={paged && !serverData}
        matchingCount={paged ? matchingCount : undefined}
        unassignedTotal={paged ? figures?.unassigned ?? 0 : undefined}
        loadForExport={paged ? () => server.loadMatching() : undefined}
        isOnlineManager={isOnlineManager}
        isCollection={isCollectionStaff}
        isDaqqiManager={isDaqqiManager}
        isAdmin={isAdmin}
        setOmNewSubOpen={newClient.setOmNewSubOpen}
        daqqiSettingsOpen={dialogs.daqqiSettingsOpen}
        setDaqqiSettingsOpen={dialogs.setDaqqiSettingsOpen}
        collOnlineSelected={bulk.selected}
        courses={courses}
        bundles={bundles}
        housingMap={housingMap}
        subCsDistributing={dialogs.subCsDistributing}
        setSubCsDistributing={dialogs.setSubCsDistributing}
        actionSubscribers={server.actionSubscribers}
        reloadSubscribers={reloadSubscribers}
        notify={notify}
      />

      <SectionCustomTabs
        section={isDaqqiClientsTab ? 'daqqi' : 'online'}
        notify={notify}
        settingsOpen={dialogs.showSectionTabs}
        onSettingsOpenChange={dialogs.setShowSectionTabs}
        stripSlot={filters.customTabsSlot}
        openTabId={filters.customTabId}
        onOpenTabIdChange={filters.setCustomTabId}
      />
      {/* The built-in view, unless a staff-built tab is open in its place. */}
      {!filters.customTabId && (<>
        {/* Filters row + column visibility toggles */}
        <FiltersToolbar
          isDaqqiClientsTab={isDaqqiClientsTab}
          collOnlineSearch={filters.search}
          setCollOnlineSearch={filters.setSearch}
          setCollOnlinePage={filters.setPage}
          daqqiHousingFilter={filters.housing}
          setDaqqiHousingFilter={filters.setHousing}
          daqqiRoundFilter={filters.round}
          setDaqqiRoundFilter={filters.setRound}
          salesOwnDaqqiRounds={salesOwnDaqqiRounds}
          housingMap={housingMap}
          daqqiReceptionFilter={filters.reception}
          setDaqqiReceptionFilter={filters.setReception}
          collOnlineRemainingFilter={filters.remaining}
          setCollOnlineRemainingFilter={filters.setRemaining}
          collOnlineCollectionFilter={filters.collector}
          setCollOnlineCollectionFilter={filters.setCollector}
          isOnlineManager={isOnlineManager}
          isAdmin={isAdmin}
          onlineTeamMembers={onlineTeamMembers}
          staffMembers={staffMembers}
          collOnlineCertFilter={filters.cert}
          setCollOnlineCertFilter={filters.setCert}
          collOnlineStatusFilter={filters.status}
          setCollOnlineStatusFilter={filters.setStatus}
          collOnlineFollowFilter={filters.follow}
          setCollOnlineFollowFilter={filters.setFollow}
          followCounts={followCounts}
          collOnlineCourseFilter={filters.course}
          setCollOnlineCourseFilter={filters.setCourse}
          courses={courses}
          bundles={bundles}
          collOnlineDateFrom={filters.dateFrom}
          setCollOnlineDateFrom={filters.setDateFrom}
          collOnlineDateTo={filters.dateTo}
          setCollOnlineDateTo={filters.setDateTo}
          vc={columns.visible}
          toggleCol={columns.toggleCol}
          viewToggle={<LayoutToggle layout={filters.layout} onChange={filters.setLayout} />}
        />
        {/* Bulk action bar + confirm dialog */}
        <BulkActionBar
          collOnlineSelected={bulk.selected}
          setCollOnlineSelected={bulk.setSelected}
          collOnlineBulkConfirm={bulk.confirm}
          setCollOnlineBulkConfirm={bulk.setConfirm}
          collOnlineBulkAssignTo={bulk.assignTo}
          setCollOnlineBulkAssignTo={bulk.setAssignTo}
          isAdmin={isAdmin}
          staffMembers={staffMembers}
          actionSubscribers={server.actionSubscribers}
          shouldUseScopedSubscribers={paged}
          setSalesOwnSubscribers={patchRows}
          deleteSubscriber={deleteSubscriber}
          updateSubscriber={updateSubscriber}
          notify={notify}
        />
        {/* ── Distribution panel for محلي قديم ── */}
        {((filters.viewTab === 'old_local') || (filters.viewTab === 'old_data' && isDaqqiClientsTab)) && (isAdmin || isDaqqiManager) && (isAdmin || isDaqqiClientsTab) && (
          <OldDataDistributionPanel
            isDaqqiClientsTab={isDaqqiClientsTab}
            branchLabel={physicalBranch.label}
            branchKey={physicalBranch.key}
            staffMembers={staffMembers}
            unassignedMatching={unassignedMatching}
            matchingCount={matchingCount}
            assignedCounts={serverData?.assignedCounts}
            loadUnassigned={async () => (paged ? await server.loadMatching({ collector: NO_COLLECTOR }) : [])}
            patchRows={patchRows}
            reloadSubscribers={reloadSubscribers}
            notify={notify}
          />
        )}
        <OldDataImportSection
          collOnlineViewTab={filters.viewTab}
          isDaqqiClientsTab={isDaqqiClientsTab}
          notify={notify}
        />
        {paged && !serverData ? (
          <p className="py-10 text-center text-sm text-gray-500" role="status">
            {serverPage.failed ? <>تعذر تحميل العملاء. <button type="button" onClick={() => { void serverPage.reload(); }} className="font-bold text-teal-700 underline">إعادة المحاولة</button></> : 'جاري تحميل العملاء…'}
          </p>
        ) : (
          <div className={paged && serverPage.loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <ClientsTable
              layout={filters.layout}
              itemVisible={(client, item) => itemShowsIn(client, item, hereTest)}
              canDeleteSubscriber={canDeleteSubscriber}
              pageRows={pageRows}
              vc={columns.visible}
              cw={columns.widths}
              startColResize={columns.startColResize}
              isDaqqiClientsTab={isDaqqiClientsTab}
              collOnlineSelected={bulk.selected}
              setCollOnlineSelected={bulk.setSelected}
              housingMap={housingMap}
              housingNeeds={housingNeeds}
              courses={courses}
              bundles={bundles}
              staffMembers={staffMembers}
              onlineTeamMembers={onlineTeamMembers}
              isAdmin={isAdmin}
              isOnlineManager={isOnlineManager}
              isCollection={isCollectionStaff}
              shouldUseScopedSubscribers={paged}
              updateSubscriber={updateSubscriber}
              reloadSubscribers={reloadSubscribers}
              setSalesOwnSubscribers={patchRows}
              deleteSubscriber={deleteSubscriber}
              setSubPayRow={setSubPayRow}
              setSubPayDraft={setSubPayDraft}
              onOpenHousing={dialogs.openHousing}
              onOpenConvert={convert.open}
              setInstallmentsRow={dialogs.setInstallmentsRow}
              filteredLength={matchingCount}
              notify={notify}
            />
          </div>
        )}
        {/* Pagination */}
        <ClientsPagination totalPages={totalPages} safePage={safePage} setCollOnlinePage={filters.setPage} />
      </>)}

      {/* ===== تسكين في روند (daqqi) ===== */}
      {isDaqqiClientsTab && (
        <DaqqiHousingModal
          subscriber={dialogs.housingRow}
          roundId={dialogs.housingRoundId}
          rounds={salesOwnDaqqiRounds ?? []}
          housingMap={housingMap}
          setRoundId={dialogs.setHousingRoundId}
          notify={notify}
          onClose={dialogs.closeHousing}
        />
      )}

      {/* ===== مشترك جديد popup ===== */}
      {newClient.omNewSubOpen && (
        <NewSubscriberModal
          variant={isCollectionStaff || isDaqqiClientsTab ? 'booking' : 'account'}
          branchLabel={isDaqqiClientsTab ? physicalBranch.label : 'أونلاين'}
          poundsOnly={isDaqqiClientsTab && physicalBranch.key === 'DAQQI'}
          draft={newClient.omNewSubDraft}
          setDraft={newClient.setOmNewSubDraft}
          courses={courses}
          bundles={bundles}
          paymentBoxes={paymentBoxes}
          saving={newClient.omNewSubSaving}
          lockPrice={isCollectionStaff && !isDaqqiClientsTab}
          onSubmit={() => { void (isCollectionStaff || isDaqqiClientsTab ? newClient.submitNewBooking() : newClient.submitNewAccount()); }}
          onClose={() => { newClient.setOmNewSubOpen(false); newClient.omNewSubReset(); }}
        />
      )}

      {/* ===== تحويل popup ===== */}
      {convert.row && (
        <OnlineClientConvertModal
          row={convert.row}
          convertType={convert.form.type}
          setConvertType={convert.set('type')}
          attendedLive={convert.form.attendedLive}
          setAttendedLive={convert.set('attendedLive')}
          gotCert={convert.form.gotCert}
          setGotCert={convert.set('gotCert')}
          pauseReason={convert.form.pauseReason}
          setPauseReason={convert.set('pauseReason')}
          refundReason={convert.form.refundReason}
          setRefundReason={convert.set('refundReason')}
          refundAmount={convert.form.refundAmount}
          setRefundAmount={convert.set('refundAmount')}
          refundMethod={convert.form.refundMethod}
          setRefundMethod={convert.set('refundMethod')}
          refundPaymentId={convert.form.refundPaymentId}
          setRefundPaymentId={convert.set('refundPaymentId')}
          saving={convert.saving}
          isDaqqiClientsTab={isDaqqiClientsTab}
          currentMarket={isOnlineClient(convert.row) ? subscriberMarket(convert.row) : null}
          onClose={convert.close}
          notify={notify}
          onPlacementsChanged={reloadSubscribers}
          onConfirm={convert.confirm}
        />
      )}

      {dialogs.collectionSettingsOpen && (
        <CollectionSettingsModal
          staffMembers={isOnlineManager ? onlineTeamMembers : staffMembers}
          subscribers={[]}
          notify={notify}
          onClose={() => dialogs.setCollectionSettingsOpen(false)}
          onChanged={reloadSubscribers}
        />
      )}

      {dialogs.importOpen && (
        <OnlineImportModal
          staffMembers={isOnlineManager ? onlineTeamMembers : staffMembers}
          notify={notify}
          onClose={() => dialogs.setImportOpen(false)}
          onImported={reloadSubscribers}
        />
      )}

      {dialogs.installmentsRow && (
        <InstallmentPlansModal
          subscriber={dialogs.installmentsRow}
          courses={courses}
          bundles={bundles}
          paymentBoxes={paymentBoxes}
          defaultCurrency={clientCurrency(dialogs.installmentsRow)}
          notify={notify}
          onClose={() => dialogs.setInstallmentsRow(null)}
          onChanged={reloadSubscribers}
          lockPrice={isCollectionStaff}
        />
      )}
    </article>
  );
}
