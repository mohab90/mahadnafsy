import { Suspense } from 'react';
import { ModalFallback } from '../../../shared/ui/ModalFallback';
import type { LeadItem, SubscriberItem } from '../../types';
import type { PaymentDraft } from '../../components/PaymentModal';
import { PaymentModal } from './lazyDashboardComponents';

type BranchOption = { id: string; label: string };

interface DashboardPaymentOverlaysProps {
  lead: LeadItem | null;
  leadDraft: PaymentDraft;
  setLeadDraft: (draft: PaymentDraft) => void;
  submitLeadPayment: (draft: PaymentDraft) => void | Promise<void>;
  closeLeadPayment: () => void;
  subscriber: SubscriberItem | null;
  subscriberDraft: PaymentDraft;
  setSubscriberDraft: (draft: PaymentDraft) => void;
  submitSubscriberPayment: (draft: PaymentDraft) => void | Promise<void>;
  closeSubscriberPayment: () => void;
  branchOptions: BranchOption[];
  instituteName: string;
  requireSubscriberApproval: boolean;
  /** A collection account books at the agreed price (PaymentModal lockPrice). */
  lockPrice?: boolean;
}

/** Global payment dialogs shared by client search, lead CRM, and quick booking. */
export function DashboardPaymentOverlays({
  lead,
  leadDraft,
  setLeadDraft,
  submitLeadPayment,
  closeLeadPayment,
  subscriber,
  subscriberDraft,
  setSubscriberDraft,
  submitSubscriberPayment,
  closeSubscriberPayment,
  branchOptions,
  instituteName,
  requireSubscriberApproval,
  lockPrice = false,
}: DashboardPaymentOverlaysProps) {
  return (
    <>
      {lead && (
        <Suspense fallback={<ModalFallback />}>
          <PaymentModal
            mode="lead"
            subject={{
              id: lead.id,
              name: lead.name,
              phone: lead.phone,
              branch: lead.branch,
              email: lead.email,
            }}
            draft={leadDraft}
            setDraft={setLeadDraft}
            onSubmit={(draft) => submitLeadPayment(draft)}
            onClose={closeLeadPayment}
            branchOptions={branchOptions}
            instituteName={instituteName}
            lockPrice={lockPrice}
          />
        </Suspense>
      )}

      {subscriber && (
        <Suspense fallback={<ModalFallback />}>
          <PaymentModal
            mode="subscriber"
            subject={{
              id: subscriber.id,
              name: subscriber.name,
              nameEn: subscriber.nameEn,
              phone: subscriber.phone,
              enrolledCourseIds: subscriber.enrolledCourseIds, enrolledBundleIds: subscriber.enrolledBundleIds,
              paymentHistory: subscriber.paymentHistory,
              customPrices: subscriber.customPrices,
              priorPaid: subscriber.priorPaid,
              extraCertificateRequests: subscriber.extraCertificateRequests,
              branch: subscriber.branch,
              email: subscriber.email,
              nationality: subscriber.nationality,
            }}
            draft={subscriberDraft}
            setDraft={setSubscriberDraft}
            onSubmit={(draft) => submitSubscriberPayment(draft)}
            onClose={closeSubscriberPayment}
            instituteName={instituteName}
            requirePaymentApproval={requireSubscriberApproval}
            lockPrice={lockPrice}
          />
        </Suspense>
      )}
    </>
  );
}
