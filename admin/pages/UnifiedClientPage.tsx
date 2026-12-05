/**
 * UnifiedClientPage — ONE page for ALL clients (leads + subscribers)
 * URL: /client/:code  (stable, never changes even after conversion)
 *
 * Layout:
 *   LEFT sidebar  → full client data + actions (edit / pay / grant / contact / convert)
 *   RIGHT main    → overview tab first, then contextual tabs
 */
import React, { useState } from 'react';
import { useBranches } from '../hooks/useBranches';
import { useGoBack } from '../lib/useGoBack';
import { useNavigate } from 'react-router-dom';
import {
  
  CreditCard, 
} from 'lucide-react';
import { useSiteData, useEnsureLectures, useEnsureSiteLists } from '../context/SiteDataContext';
import { useAccess } from '../hooks/useAccess';
import { DaqqiHousingModal } from './dashboard/tabs/DaqqiHousingModal';
import { clientStanding } from './unified-client/constants';
import { confirmDialog } from '../../shared/ui/confirmDialog';
import { useUnifiedClientActiveTab, type UnifiedClientTab } from './unified-client/useUnifiedClientActiveTab';
import { buildUnifiedClientTabs, UnifiedClientTabs } from './unified-client/UnifiedClientTabs';
import { useUnifiedClientPermissions } from './unified-client/useUnifiedClientPermissions';
import { useUnifiedClientRecord } from './unified-client/useUnifiedClientRecord';
import { useUnifiedClientDesk } from './unified-client/useUnifiedClientDesk';
import { UnifiedClientHeroHeader } from './unified-client/UnifiedClientHeroHeader';
import UnifiedClientSidebar from './unified-client/UnifiedClientSidebar';
import { UnifiedClientPaymentsTab } from './unified-client/UnifiedClientPaymentsTab';
import { OverdueInstallmentsBanner } from './unified-client/OverdueInstallmentsBanner';
import { clientLinkOf, heroFigures } from './unified-client/clientDerived';
import { LeadItem, SubscriberItem } from '../types';
import { useToast } from '../../shared/ui/Toast';
import { cairoDay } from '../../shared/cairoDate';
import { phoneShown } from '../../shared/phoneDisplay';

const UnifiedClientCertificatesPanel = React.lazy(() => import('./unified-client/UnifiedClientCertificatesPanel').then(module => ({ default: module.UnifiedClientCertificatesPanel })));
const UnifiedClientCommunicationsPanel = React.lazy(() => import('./unified-client/UnifiedClientCommunicationsPanel').then(module => ({ default: module.UnifiedClientCommunicationsPanel })));
const UnifiedClientConsultationsPanel = React.lazy(() => import('./unified-client/UnifiedClientConsultationsPanel').then(module => ({ default: module.UnifiedClientConsultationsPanel })));
const UnifiedClientCoursesTab = React.lazy(() => import('./unified-client/UnifiedClientCoursesTab').then(module => ({ default: module.UnifiedClientCoursesTab })));
const UnifiedClientDaqqiPanel = React.lazy(() => import('./unified-client/UnifiedClientDaqqiPanel').then(module => ({ default: module.UnifiedClientDaqqiPanel })));
const UnifiedClientEditTab = React.lazy(() => import('./unified-client/UnifiedClientEditTab').then(module => ({ default: module.UnifiedClientEditTab })));
const UnifiedClientInstallmentsPanel = React.lazy(() => import('./unified-client/UnifiedClientInstallmentsPanel').then(module => ({ default: module.UnifiedClientInstallmentsPanel })));
const UnifiedClientLeadPaymentsPanel = React.lazy(() => import('./unified-client/UnifiedClientLeadPaymentsPanel').then(module => ({ default: module.UnifiedClientLeadPaymentsPanel })));
const UnifiedClientLoyaltyPanel = React.lazy(() => import('./unified-client/UnifiedClientLoyaltyPanel').then(module => ({ default: module.UnifiedClientLoyaltyPanel })));
const UnifiedClientOverviewTab = React.lazy(() => import('./unified-client/UnifiedClientOverviewTab').then(module => ({ default: module.UnifiedClientOverviewTab })));
const UnifiedClientSubscriberPaymentsPanel = React.lazy(() => import('./unified-client/UnifiedClientSubscriberPaymentsPanel').then(module => ({ default: module.UnifiedClientSubscriberPaymentsPanel })));
const ClientContactsPanel = React.lazy(() => import('./unified-client/ClientContactLog').then(module => ({ default: module.ClientContactsPanel })));
const ClientContactDialog = React.lazy(() => import('./unified-client/ClientContactLog').then(module => ({ default: module.ClientContactDialog })));
const UnifiedClientModalsHost = React.lazy(() => import('./unified-client/UnifiedClientModalsHost').then(module => ({ default: module.UnifiedClientModalsHost })));

interface UnifiedClientPageProps {
  lead?: LeadItem;
  subscriber?: SubscriberItem;
}

const UnifiedClientPage: React.FC<UnifiedClientPageProps> = ({ lead, subscriber }) => {
  const navigate = useNavigate(); const goBack = useGoBack();
  // Same list every other screen shows — see hooks/useBranches.
  const branchOptions = useBranches();
  const { courses, bundles, isAdmin, currentStaff, deleteLead, updateSubscriber, deleteSubscriber, reloadSubscribers, getCourseLectures, daqqiRounds } = useSiteData();
  useEnsureSiteLists(['daqqiRounds']); // «تسكين» lists the rounds

  const { isCustomerService, isOnlineManager, canManageCourseAccess, canSeeCourses, canCorrectPayments, canSeeProofs, canDelete, canEditCertificateData } = useUnifiedClientPermissions({ isAdmin, currentStaff });

  // Lectures are not loaded at login any more — the client's progress is «شاهد N من M محاضرة», and M comes from here.
  useEnsureLectures();
  const { can } = useAccess();
  // «تسكين» from the client's own page: the same dialog «عملاء الدقي» opens.
  const [seating, setSeating] = useState(false);
  const [seatRoundId, setSeatRoundId] = useState('');

  const isSub = !!subscriber;
  // Who the page is about and what is known of them (useUnifiedClientRecord.ts).
  const {
    clientName, clientPhone, clientEmail, clientCode, clientBranch, linkedSub, linkedLead, allComms, rememberSavedContact, subConsults, subDaqqiRounds,
  } = useUnifiedClientRecord(lead, subscriber);

  // ── tabs ──────────────────────────────────────────────────────────────────
  const { activeTab, setActiveTab } = useUnifiedClientActiveTab();
  // ── copy code ──────────────────────────────────────────────────────────────
  const { show: toastShow } = useToast();
  const notify = React.useCallback(
    (type: 'success' | 'error' | 'info', text: string) => toastShow(text, type), [toastShow]);
  const [codeCopied, setCodeCopied] = useState(false);

  // What the page does to the record: the edit tab, the contacts, the payment screen, the course access, the certificates and the receipts (useUnifiedClientDesk.ts).
  const { edit, comms, contact, payments: paymentState, access, lifecycle, proofs: proofState } = useUnifiedClientDesk({
    lead, subscriber, clientCode, linkedSub, setActiveTab, isOnlineManager, canSeeProofs, canEditCertificateData, notify,
  });
  const {
    editing, setEditing, isSaving, leadDraft, setLeadDraft, subDraft, setSubDraft, credNewPassword, setCredNewPassword, credMsg, setCredMsg,
    currentPassword, showCurrentPassword, setShowCurrentPassword,
    showNewPassword, setShowNewPassword, accountDiag, setAccountDiag,
    accountDiagLoading, setAccountDiagLoading, createAccLoading, setCreateAccLoading,
    createAccMsg, setCreateAccMsg, salesStaffList, csStaffList,
    handleSaveLeadEdit, handleSaveSubEdit,
  } = edit;
  const {
    showAddComm, setShowAddComm, newComm, setNewComm,
    showContactPopup, setShowContactPopup, contactPopupDraft, setContactPopupDraft,
    quickNote, saveQuickNote, handleSaveComm, handleSaveContactPopup, handleDeleteComm,
  } = comms;
  const { dialogOpen: contactDialogOpen, setDialogOpen: setContactDialogOpen, open: openContact } = contact;
  const {
    setShowLeadPayForm,
    subInstallmentPlans,
    instOverdueCount, instSoonCount,
    leadPayments, leadPaidEGP, enrolledCourse, leadRemaining, todayStr: _todayStr, soon3Str: _soon3Str,
    subHistory, subPaidTotals,
    settlementCurrency, settlementLabel,
    showLeadPayForm, leadPayDraft, setLeadPayDraft, handleAddLeadPayment,
    showPayDetailModal, setShowPayDetailModal, otherPaidTotals, subRemainingEGP, confirmedHistory, bookingMap,
  } = paymentState;
  const {
    showAccessModal, setShowAccessModal, showGrantFromCourses, setShowGrantFromCourses,
    grantFromCourseId, setGrantFromCourseId, accessSaving, accessMsg,
    accessPresets, setAccessPresets, manualLimitDraft, setManualLimitDraft,
    getPreset, applyAccessLevel,
  } = access;
  const {
    viewCertId, setViewCertId, certificateDataModal, openCertificateData,
    showConvertModal, setShowConvertModal, convertCourseId, setConvertCourseId,
    convertAccessMode, setConvertAccessMode, convertPartialCount, setConvertPartialCount,
    promoCopied, setPromoCopied, subCerts, activeSubCerts, extraReqs,
    handleConvert, handleGeneratePromo, handleCertificateLifecycle,
  } = lifecycle;

  // ─────────────────────────────── JSX ──────────────────────────────────────
  const tabs = buildUnifiedClientTabs({
    isSubscriber: isSub,
    showCourses: canSeeCourses,
    showLoyalty: isAdmin,
    communicationsCount: allComms.length,
    paymentCount: isSub ? subHistory.length : leadPayments.length,
    courseCount: subscriber?.enrolledCourseIds.length ?? 0,
    certificateCount: activeSubCerts.length + extraReqs.length,
    installmentPlanCount: subInstallmentPlans.length,
    overdueInstallmentCount: instOverdueCount,
    soonInstallmentCount: instSoonCount,
    daqqiRoundCount: subDaqqiRounds.length,
    consultationCount: subConsults.length,
  });

  // ── hero KPI calculations ─────────────────────────────────────────────────
  const lastCommDate = cairoDay(allComms[0]?.date) || null;
  const { paid: heroPaidEGP, courses: heroCourseCount } = heroFigures({ isSub, subPaid: subPaidTotals[settlementCurrency], leadPaidEGP, enrolledCourseCount: subscriber?.enrolledCourseIds.length ?? 0, hasLeadCourse: !!enrolledCourse });

  return (
    <div className="min-h-screen bg-slate-50" dir="rtl">

      <UnifiedClientHeroHeader
        lead={lead}
        subscriber={subscriber}
        linkedSub={linkedSub}
        isSub={isSub}
        clientName={clientName}
        clientPhone={phoneShown(clientPhone)}
        clientEmail={clientEmail}
        clientCode={clientCode}
        clientBranch={clientBranch}
        codeCopied={codeCopied}
        allCommsCount={allComms.length}
        heroPaidEGP={heroPaidEGP}
        settlementLabel={settlementLabel}
        heroCourseCount={heroCourseCount}
        lastCommDate={lastCommDate}
        canManageCourseAccess={canManageCourseAccess}
        isAdmin={isAdmin || isCustomerService}
        onDashboard={() => goBack('/dashboard')}
        onList={() => navigate(isSub ? '/dashboard/subscribers' : '/dashboard')}
        onCopyClientLink={() => {
          navigator.clipboard.writeText(clientLinkOf(window.location.origin, window.location.pathname, clientCode)).catch(() => {});
          setCodeCopied(true);
          setTimeout(() => setCodeCopied(false), 2000);
        }}
        // حجز opens the booking dialog — the same one تسجيل دفعة opens and the
        // same one the leads page uses. It used to open the convert-lead dialog
        // instead, a different form with different fields.
        onConvertLead={() => setShowLeadPayForm(true)}
        onOpenLinkedSubscriber={() => linkedSub && navigate(`/client/${linkedSub.clientCode || linkedSub.id}`)}
        onAddCommunication={openContact}
        onOpenInstallmentPlan={() => setActiveTab('installments')}
        onOpenAccess={() => setShowAccessModal(true)}
        onSeat={isSub && clientBranch === 'DAQQI' && can('manage_daqqi') ? () => setSeating(true) : undefined}
        onEdit={() => { setEditing(true); setActiveTab('edit'); }}
        onToggleSubscriberStatus={() => updateSubscriber({ ...subscriber!, status: clientStanding(subscriber!).active ? 'paused' : 'active' }, ['status'])}
        onDeleteClient={async () => {
          // In-app: window.confirm can be suppressed by the browser, and a
          // suppressed dialog answers "no" without ever reaching the person —
          // the button then does nothing at all and says nothing about why.
          if (!await confirmDialog({
            title: 'حذف العميل',
            message: [
        clientName, 'الحذف أرشفة — المدفوعات والسجل يفضلوا محفوظين.',
      ].join('\n'),
          })) return;
          if (subscriber && await deleteSubscriber(subscriber.id)) goBack('/dashboard/subscribers');
          else if (lead && await deleteLead(lead.id)) goBack('/dashboard');
        }}
      />

      {/* ══ Overdue installments warning banner ══ */}
      {isSub && <OverdueInstallmentsBanner count={instOverdueCount} onOpen={() => setActiveTab('installments')} />}

      {/* ══ Body: sidebar + main ══ */}
      <div className="max-w-7xl mx-auto px-4 py-6 flex flex-col lg:flex-row gap-6">

        {/* ════════ LEFT SIDEBAR ════════ */}
        <UnifiedClientSidebar
          isSub={isSub} lead={lead} subscriber={subscriber} linkedLead={linkedLead} linkedSub={linkedSub}
          clientName={clientName} clientPhone={clientPhone} clientEmail={clientEmail} clientBranch={clientBranch}
          courses={courses} bundles={bundles} payments={paymentState} certificates={activeSubCerts} extraRequests={extraReqs}
          allComms={allComms} getCourseLectures={getCourseLectures} quickNote={quickNote} onSaveQuickNote={saveQuickNote}
          promo={{ copied: promoCopied, setCopied: setPromoCopied, onGenerate: handleGeneratePromo }}
          editing={editing} setEditing={setEditing} setActiveTab={setActiveTab} openContact={openContact}
          openCertificateData={openCertificateData} updateSubscriber={updateSubscriber}
        />

        {/* ════════ MAIN CONTENT ════════ */}
        <div className="flex-1 min-w-0">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100">

            {/* ── Tab Navigation ── */}
            <UnifiedClientTabs activeTab={activeTab} setActiveTab={setActiveTab} tabs={tabs} />

            <React.Suspense fallback={<div className="p-8 text-center text-sm text-gray-400">جاري تحميل القسم...</div>}>
              <div className="p-5 space-y-6">

              {/* ══ OVERVIEW ══ */}
              {activeTab === 'overview' && (
                <UnifiedClientOverviewTab
                  isSub={isSub}
                  subscriber={subscriber}
                  lead={lead}
                  allComms={allComms}
                  getCourseLectures={getCourseLectures}
                  subInstallmentPlans={subInstallmentPlans}
                  todayStr={_todayStr}
                  leadPayments={leadPayments}
                  courses={courses}
                  bundles={bundles}
                  leadPaidEGP={leadPaidEGP}
                  subCerts={activeSubCerts}
                  bookingMap={bookingMap}
                  enrolledCourse={enrolledCourse ?? undefined}
                  leadRemaining={leadRemaining}
                  settlementCurrency={settlementCurrency}
                  settlementLabel={settlementLabel}
                  setActiveTab={(tab) => setActiveTab(tab as UnifiedClientTab)}
                  subConsults={subConsults}
                />
              )}

              {/* ══ 💬 التواصل ══ — its form opens from the header on any other tab */}
              {activeTab === 'communications' && subscriber && <ClientContactsPanel subscriber={subscriber} notify={notify} onSaved={rememberSavedContact} dialogOpen={contactDialogOpen} setDialogOpen={setContactDialogOpen} />}
              {subscriber && contactDialogOpen && activeTab !== 'communications' && <ClientContactDialog subscriber={subscriber} notify={notify} onClose={() => setContactDialogOpen(false)} onSaved={rememberSavedContact} />}
              {activeTab === 'communications' && !subscriber && (
                <UnifiedClientCommunicationsPanel
                  communications={allComms}
                  clientName={clientName}
                  clientPhone={clientPhone}
                  isSubscriber={isSub}
                  onAdd={() => setShowAddComm(true)}
                  onDelete={canDelete ? handleDeleteComm : undefined}
                />
              )}

              {/* ══ 💳 الدفعات ══ */}
              {activeTab === 'payments' && (
                <UnifiedClientPaymentsTab
                  isSub={isSub} subscriber={subscriber} lead={lead} clientName={clientName} courses={courses} bundles={bundles}
                  payments={paymentState} proofs={proofState} notify={notify} canCorrectPayments={canCorrectPayments} onPaymentsChanged={reloadSubscribers}
                />
              )}

              {/* ══ 🎓 الكورسات ══ */}
              {isSub && canSeeCourses && activeTab === 'courses' && subscriber && (
                <UnifiedClientCoursesTab
                  notify={notify}
                  subscriber={subscriber}
                  courses={courses}
                  showGrantFromCourses={showGrantFromCourses}
                  setShowGrantFromCourses={setShowGrantFromCourses}
                  grantFromCourseId={grantFromCourseId}
                  setGrantFromCourseId={setGrantFromCourseId}
                  updateSubscriber={updateSubscriber}
                  getCourseLectures={getCourseLectures}
                  canManageCourseAccess={canManageCourseAccess}
                  accessSaving={accessSaving}
                  accessMsg={accessMsg}
                  getPreset={getPreset}
                  setAccessPresets={setAccessPresets}
                  manualLimitDraft={manualLimitDraft}
                  setManualLimitDraft={setManualLimitDraft}
                  applyAccessLevel={applyAccessLevel}
                />
              )}

              {/* ══ 🏆 الشهادات ══ */}
              {isSub && activeTab === 'certificates' && (
                <UnifiedClientCertificatesPanel
                  subscriber={subscriber!}
                  courses={courses}
                  certificates={subCerts}
                  extraRequests={extraReqs}
                  onViewCertificate={setViewCertId}
                  onRevokeCertificate={(certificateId) => void handleCertificateLifecycle(certificateId, 'revoke')}
                  onReissueCertificate={(certificateId) => void handleCertificateLifecycle(certificateId, 'reissue')}
                  onDeleteCertificate={(certificateId) => void handleCertificateLifecycle(certificateId, 'delete')}
                  notify={notify} onCertificateDataSaved={reloadSubscribers} />
              )}

              {isSub && isAdmin && activeTab === 'loyalty' && subscriber && (
                <UnifiedClientLoyaltyPanel subscriberId={subscriber.id} />
              )}

              {/* ══ 📅 الأقساط ══ */}
              {isSub && activeTab === 'installments' && subscriber && (
                <UnifiedClientInstallmentsPanel
                  plans={subInstallmentPlans}
                  courses={courses}
                  todayStr={_todayStr}
                  soon3Str={_soon3Str}
                  overdueCount={instOverdueCount}
                  soonCount={instSoonCount}
                />
              )}

              {/* ══ 🧠 الاستشارات ══ */}
              {activeTab === 'consultations' && subConsults.length > 0 && (
                <UnifiedClientConsultationsPanel consultations={subConsults} />
              )}

              {/* ══ 🗓️ جدول الدقي ══ */}
              {isSub && activeTab === 'daqqi' && subDaqqiRounds.length > 0 && (
                <UnifiedClientDaqqiPanel
                  rounds={subDaqqiRounds}
                  courses={courses}
                  subscriber={subscriber}
                />
              )}

              {/* ══ ✏️ تعديل البيانات ══ */}
              {activeTab === 'edit' && (
                <UnifiedClientEditTab
                  isSub={isSub}
                  isAdmin={isAdmin}
                  isOnlineManager={isOnlineManager}
                  isSaving={isSaving}
                  lead={lead}
                  subscriber={subscriber}
                  clientEmail={clientEmail}
                  subDraft={subDraft}
                  setSubDraft={setSubDraft}
                  leadDraft={leadDraft}
                  setLeadDraft={setLeadDraft}
                  salesStaffList={salesStaffList}
                  csStaffList={csStaffList}
                  courses={courses}
                  bundles={bundles}
                  onSaveSubscriber={handleSaveSubEdit}
                  onSaveLead={handleSaveLeadEdit}
                  onCertificateData={openCertificateData}
                  currentPassword={currentPassword}
                  showCurrentPassword={showCurrentPassword}
                  setShowCurrentPassword={setShowCurrentPassword}
                  showNewPassword={showNewPassword}
                  setShowNewPassword={setShowNewPassword}
                  credNewPassword={credNewPassword}
                  setCredNewPassword={setCredNewPassword}
                  credMsg={credMsg}
                  setCredMsg={setCredMsg}
                  accountDiag={accountDiag}
                  setAccountDiag={setAccountDiag}
                  accountDiagLoading={accountDiagLoading}
                  setAccountDiagLoading={setAccountDiagLoading}
                  createAccMsg={createAccMsg}
                  setCreateAccMsg={setCreateAccMsg}
                  createAccLoading={createAccLoading}
                  setCreateAccLoading={setCreateAccLoading}
                />
              )}

              </div>
            </React.Suspense>
          </div>
        </div>
      </div>

      {seating && subscriber && (
        <DaqqiHousingModal subscriber={subscriber} roundId={seatRoundId} rounds={daqqiRounds} setRoundId={setSeatRoundId} notify={notify}
          housingMap={new Map(subDaqqiRounds.slice(0, 1).map(round => [subscriber.id, { roundId: round.id, roundCode: round.code, receptionId: round.receptionId || '', receptionName: round.receptionName || '' }]))}
          onClose={() => setSeating(false)} />
      )}

      {(showAccessModal || showContactPopup || showConvertModal
        || showAddComm || showLeadPayForm
        || Boolean(viewCertId) || showPayDetailModal || Boolean(certificateDataModal)) && (
        <React.Suspense fallback={null}>
          <UnifiedClientModalsHost certificateData={certificateDataModal}
            access={showAccessModal && isSub ? {
              open: true, subscriber, canManageCourseAccess, courses, getCourseLectures,
              accessSaving, accessMsg, accessPresets, setAccessPresets, manualLimitDraft,
              setManualLimitDraft, getPreset, applyAccessLevel,
              onClose: () => setShowAccessModal(false),
            } : undefined}
            contact={showContactPopup ? {
              open: true, clientName, draft: contactPopupDraft, setDraft: setContactPopupDraft,
              saving: isSaving, allowLeadStatus: !isSub && !!lead,
              onSubmit: handleSaveContactPopup, onClose: () => setShowContactPopup(false),
            } : undefined}
            convert={showConvertModal && lead ? {
              open: true, bundles, courses, courseId: convertCourseId, accessMode: convertAccessMode,
              partialCount: convertPartialCount, saving: isSaving, setCourseId: setConvertCourseId,
              setAccessMode: setConvertAccessMode, setPartialCount: setConvertPartialCount,
              onSubmit: handleConvert, onClose: () => setShowConvertModal(false),
            } : undefined}
            communication={showAddComm ? {
              open: true, clientName, draft: newComm, setDraft: setNewComm, saving: isSaving,
              onSubmit: handleSaveComm, onClose: () => setShowAddComm(false),
            } : undefined}
            leadPayment={showLeadPayForm && !isSub && lead ? {
              mode: 'lead' as const,
              subject: {
                id: lead.id, name: lead.name, phone: lead.phone,
                enrolledCourseIds: lead.interestedCourseIds || [],
                paymentHistory: [],
                extraCertificateRequests: [],
              },
              draft: leadPayDraft,
              setDraft: setLeadPayDraft,
              branchOptions,
              branchLabel: lead.branch,
              onSubmit: handleAddLeadPayment,
              onClose: () => setShowLeadPayForm(false),
            } : undefined}
            certificateView={viewCertId ? {
              certificateId: viewCertId, certificates: activeSubCerts, subscriber,
              clientName, courses, onClose: () => setViewCertId(null), onPrinted: reloadSubscribers,
            } : undefined}
            paymentDetail={showPayDetailModal && isSub ? {
              open: true, subscriber, clientName, courses, bundles, settlementCurrency, paidTotals: subPaidTotals,
              remainingEGP: subRemainingEGP, otherPaid: otherPaidTotals[settlementCurrency], confirmedHistory,
              settlementLabel,
              onClose: () => setShowPayDetailModal(false),
            } : undefined}
          />
        </React.Suspense>
      )}
    </div>
  );
}

export default UnifiedClientPage;
