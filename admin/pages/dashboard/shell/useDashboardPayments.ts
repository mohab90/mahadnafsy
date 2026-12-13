// The two saves of the payment dialog (a client's, a lead's), whose logic is loaded when first used (dashboardPaymentHandlers.ts).
import type { PaymentDraft } from '../../../components/PaymentModal';
import type { handleLeadPaymentFn, handleSubPaymentFn } from '../dashboardPaymentHandlers';

type SubDeps = Parameters<typeof handleSubPaymentFn>[1];
type LeadDeps = Parameters<typeof handleLeadPaymentFn>[1];
type Deps = SubDeps & LeadDeps;

export function useDashboardPayments(deps: Deps) {
  const handleSubPayment = async (draft: PaymentDraft) => {
    const { handleSubPaymentFn } = await import('../dashboardPaymentHandlers');
    await handleSubPaymentFn(draft, {
      subPayRow: deps.subPayRow,
      subscribers: deps.subscribers,
      bundles: deps.bundles,
      courses: deps.courses,
      recordSubscriberPayment: deps.recordSubscriberPayment,
      recordSubscriberReceipt: deps.recordSubscriberReceipt,
      reloadSubscribers: deps.reloadSubscribers,
      notify: deps.notify,
      currentStaff: deps.currentStaff,
    });
  };

  const handleLeadPayment = async (draft: PaymentDraft) => {
    const { handleLeadPaymentFn } = await import('../dashboardPaymentHandlers');
    await handleLeadPaymentFn(draft, {
      leadPayRow: deps.leadPayRow,
      bundles: deps.bundles,
      courses: deps.courses,
      branchLabelMap: deps.branchLabelMap,
      recordSubscriberPayment: deps.recordSubscriberPayment,
      recordSubscriberReceipt: deps.recordSubscriberReceipt,
      reloadLeads: deps.reloadLeads,
      reloadSubscribers: deps.reloadSubscribers,
      notify: deps.notify,
      currentStaff: deps.currentStaff,
      isAdmin: deps.isAdmin,
      isSalesOnly: deps.isSalesOnly,
      isDaqqiManager: deps.isDaqqiManager,
      isReceptionDaqqi: deps.isReceptionDaqqi,
      fetchSalesData: deps.fetchSalesData,
      setActiveTab: deps.setActiveTab,
    });
  };

  return { handleSubPayment, handleLeadPayment };
}
