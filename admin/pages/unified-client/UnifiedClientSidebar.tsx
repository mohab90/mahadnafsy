import { useNavigate } from 'react-router-dom';
import type { Bundle, CommunicationRecord, Course, LeadItem, SubscriberItem } from '../../types';
import { phoneShown } from '../../../shared/phoneDisplay';
import {
  UnifiedClientSidebarFinancialCard,
  UnifiedClientSidebarLeadCourseCard,
  UnifiedClientSidebarActivityCard,
  UnifiedClientSidebarCertificatesCard,
  UnifiedClientSidebarDiscountCard,
  UnifiedClientSidebarInstallmentsCard,
  UnifiedClientSidebarLinkedSubscriberCard,
  UnifiedClientSidebarNotesCard,
  UnifiedClientSidebarPromoCard,
  UnifiedClientSidebarProfileCard,
  UnifiedClientSidebarQuickActions,
} from './UnifiedClientSidebarCards';
import type { useUnifiedClientPayments } from './useUnifiedClientPayments';
import type { UnifiedClientTab } from './useUnifiedClientActiveTab';

type Payments = ReturnType<typeof useUnifiedClientPayments>;
type Certificates = React.ComponentProps<typeof UnifiedClientSidebarCertificatesCard>;

type Props = {
  isSub: boolean;
  lead?: LeadItem;
  subscriber?: SubscriberItem;
  linkedLead?: LeadItem;
  linkedSub?: SubscriberItem | null;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  clientBranch?: string;
  courses: Course[];
  bundles: Bundle[];
  payments: Payments;
  certificates: Certificates['certificates'];
  extraRequests: Certificates['extraRequests'];
  allComms: CommunicationRecord[];
  getCourseLectures: React.ComponentProps<typeof UnifiedClientSidebarActivityCard>['getCourseLectures'];
  quickNote: string;
  onSaveQuickNote: (note: string) => void;
  promo: { copied: boolean; setCopied: (value: boolean) => void; onGenerate: () => void };
  editing: boolean;
  setEditing: (value: boolean) => void;
  setActiveTab: (tab: UnifiedClientTab) => void;
  openContact: () => void;
  openCertificateData?: () => void;
  updateSubscriber: (subscriber: SubscriberItem, fields?: string[]) => unknown;
};

/** The left column of a client's page: profile, money, instalments, certificates, activity, quick actions, notes, promo code, discount and the linked record. */
export default function UnifiedClientSidebar(props: Props) {
  const navigate = useNavigate();
  const { isSub, lead, subscriber, linkedLead, linkedSub, clientName, clientPhone, clientEmail, clientBranch, courses, bundles, payments, certificates, extraRequests, allComms, getCourseLectures,
    quickNote, onSaveQuickNote, promo, editing, setEditing, setActiveTab, openContact, openCertificateData, updateSubscriber } = props;
  const { settlementCurrency, settlementLabel } = payments;
  return (
    <div className="w-full lg:w-72 flex-shrink-0 space-y-3">

      <UnifiedClientSidebarProfileCard
        isSub={isSub}
        lead={lead}
        subscriber={subscriber}
        linkedLead={linkedLead}
        clientName={clientName}
        clientPhone={phoneShown(clientPhone)}
        clientEmail={clientEmail}
        clientBranch={clientBranch}
      />

      {/* ── 2. Financial summary (subscriber) ── */}
      {isSub && subscriber && (
        <UnifiedClientSidebarFinancialCard
          subscriber={subscriber}
          courses={courses}
          bundles={bundles}
          settlementCurrency={settlementCurrency}
          subPaidTotals={payments.subPaidTotals}
          subRemainingEGP={payments.subRemainingEGP}
          otherPaid={payments.otherPaidTotals[settlementCurrency]}
          settlementLabel={settlementLabel}
          onOpenDetails={() => payments.setShowPayDetailModal(true)}
        />
      )}

      {/* ── 2b. Lead course (lead only) ── */}
      {!isSub && (
        <UnifiedClientSidebarLeadCourseCard
          lead={lead}
          enrolledCourse={payments.enrolledCourse}
          leadPaidEGP={payments.leadPaidEGP}
          leadRemaining={payments.leadRemaining}
          settlementLabel={settlementLabel}
        />
      )}

      {/* ── 3. Installment alerts ── */}
      <UnifiedClientSidebarInstallmentsCard
        plans={payments.subInstallmentPlans}
        courses={courses}
        todayStr={payments.todayStr}
        overdueCount={payments.instOverdueCount}
        soonCount={payments.instSoonCount}
        onOpen={() => setActiveTab('installments')}
      />

      <UnifiedClientSidebarCertificatesCard
        certificates={certificates}
        extraRequests={extraRequests}
        courses={courses}
      />

      <UnifiedClientSidebarActivityCard
        subscriber={subscriber}
        sessionData={null}
        getCourseLectures={getCourseLectures}
        allComms={allComms}
        installmentPlans={payments.subInstallmentPlans}
        todayStr={payments.todayStr}
        settlementCurrency={settlementCurrency}
        settlementLabel={settlementLabel}
      />

      <UnifiedClientSidebarQuickActions
        isSub={isSub}
        onAddCommunication={() => { setActiveTab('communications'); openContact(); }}
        onSubscriberPayment={() => { setActiveTab('payments'); payments.openSubscriberPaymentForm(); }}
        onLeadPayment={payments.openLeadPaymentForm}
        onLegacyPayment={payments.openLegacyPaymentForm}
        onInstallmentPlan={() => setActiveTab('installments')}
        onEdit={() => { setEditing(!editing); setActiveTab('edit'); }}
        onCertificateData={openCertificateData}
      />

      <UnifiedClientSidebarNotesCard quickNote={quickNote} onSaveQuickNote={onSaveQuickNote} />

      {/* ── 8. Promo code (lead only) ── */}
      {!isSub && lead && (
        <UnifiedClientSidebarPromoCard
          lead={lead}
          promoCopied={promo.copied}
          onCopyPromo={() => { navigator.clipboard.writeText(lead.promoCode!).then(() => { promo.setCopied(true); setTimeout(() => promo.setCopied(false), 2000); }).catch(() => {}); }}
          onGeneratePromo={promo.onGenerate}
        />
      )}

      {/* ── 9. Discount quick-setter (subscriber only) ── */}
      {isSub && payments.discountBase > 0 && (
        <UnifiedClientSidebarDiscountCard
          subscriber={subscriber}
          discountBase={payments.discountBase}
          settlementLabel={settlementLabel}
          onUpdateDiscount={(discount) => updateSubscriber({ ...subscriber!, discount }, ['discount'])}
        />
      )}

      {/* ── 10. Linked subscriber cross-link (lead view only) ── */}
      {!isSub && linkedSub && (
        <UnifiedClientSidebarLinkedSubscriberCard
          linkedSub={linkedSub}
          onOpen={() => navigate(`/client/${linkedSub.clientCode || linkedSub.id}`)}
        />
      )}

    </div>
  );
}
