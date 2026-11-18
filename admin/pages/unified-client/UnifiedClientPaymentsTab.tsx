import { CreditCard } from 'lucide-react';
import type { Bundle, Course, LeadItem, SubscriberItem } from '../../types';
import { UnifiedClientLeadPaymentsPanel } from './UnifiedClientLeadPaymentsPanel';
import { UnifiedClientSubscriberPaymentsPanel } from './UnifiedClientSubscriberPaymentsPanel';
import type { useUnifiedClientPayments } from './useUnifiedClientPayments';
import type { useUnifiedClientPaymentProofs } from './useUnifiedClientPaymentProofs';

type Props = {
  isSub: boolean;
  subscriber?: SubscriberItem;
  lead?: LeadItem;
  clientName: string;
  courses: Course[];
  bundles: Bundle[];
  payments: ReturnType<typeof useUnifiedClientPayments>;
  proofs: ReturnType<typeof useUnifiedClientPaymentProofs>;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
  canCorrectPayments: boolean;
  onPaymentsChanged: () => void | Promise<void>;
};

/** 💳 الدفعات — a subscriber's payments (with the receipts they uploaded) or a lead's, under one heading with the count. */
export function UnifiedClientPaymentsTab({ isSub, subscriber, clientName, courses, bundles, payments, proofs, notify, canCorrectPayments, onPaymentsChanged }: Props) {
  return (
    <div id="section-payments" className="space-y-3">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-1 h-5 rounded-full bg-emerald-500 flex-shrink-0" />
        <h3 className="font-extrabold text-gray-800 text-sm flex items-center gap-2 flex-1">
          <CreditCard size={14} className="text-emerald-500" /> الدفعات والمعاملات
        </h3>
        <span className="text-[11px] font-semibold text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">{isSub ? payments.subHistory.length : payments.leadPayments.length}</span>
      </div>
      {/* ── Subscriber payment form ── */}
      {isSub && subscriber && (
        <UnifiedClientSubscriberPaymentsPanel
          subscriber={subscriber}
          courses={courses}
          clientName={clientName}
          showSubPayForm={payments.showSubPayForm}
          payModalDraft={payments.payModalDraft}
          setPayModalDraft={payments.setPayModalDraft}
          onShowPaymentForm={payments.openSubscriberPaymentForm}
          onClosePaymentForm={() => payments.setShowSubPayForm(false)}
          onPaymentSubmit={payments.handlePayModalSubmit}
          subPaidTotals={payments.subPaidTotals}
          subRemainingEGP={payments.subRemainingEGP}
          settlementCurrency={payments.settlementCurrency}
          settlementLabel={payments.settlementLabel}
          bookedCourseIds={payments.bookedCourseIds}
          bookingMap={payments.bookingMap}
          confirmedHistory={payments.confirmedHistory}
          subHistory={payments.subHistory}
          clientProofs={proofs.clientProofs}
          clientProofsLoaded={proofs.clientProofsLoaded}
          reviewingProofId={proofs.reviewingProofId}
          reviewerNote={proofs.reviewerNote}
          proofImageUrl={proofs.proofImageUrl}
          reviewLoading={proofs.reviewLoading}
          setReviewingProofId={proofs.setReviewingProofId}
          setReviewerNote={proofs.setReviewerNote}
          loadClientProofs={proofs.loadClientProofs}
          loadProofImage={proofs.loadProofImage}
          handleReviewProof={proofs.handleReviewProof}
          bundles={bundles} notify={notify} canCorrectPayments={canCorrectPayments} onPaymentsChanged={onPaymentsChanged} />
      )}

      {/* ── Lead payment form ── */}
      {!isSub && (
        <UnifiedClientLeadPaymentsPanel
          payments={payments.leadPayments}
          showForm={payments.showLeadPayForm}
          onShowForm={payments.openLeadPaymentForm}
        />
      )}
    </div>
  );
}
