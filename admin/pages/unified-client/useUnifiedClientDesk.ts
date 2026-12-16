import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useSiteData } from '../../context/SiteDataContext';
import type { LeadItem, SubscriberItem } from '../../types';
import { useUnifiedClientEditState } from './useUnifiedClientEditState';
import { useUnifiedClientCommunications } from './useUnifiedClientCommunications';
import { useUnifiedClientCourseAccess } from './useUnifiedClientCourseAccess';
import { useUnifiedClientPayments } from './useUnifiedClientPayments';
import { useUnifiedClientLifecycleActions } from './useUnifiedClientLifecycleActions';
import { useUnifiedClientPaymentProofs } from './useUnifiedClientPaymentProofs';
import { payIntent } from './clientDerived';
import type { UnifiedClientTab } from './useUnifiedClientActiveTab';

type Args = {
  lead?: LeadItem;
  subscriber?: SubscriberItem;
  clientCode: string;
  linkedSub?: SubscriberItem;
  setActiveTab: (tab: UnifiedClientTab) => void;
  isOnlineManager: boolean;
  canSeeProofs: boolean;
  canEditCertificateData: boolean;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
};

/**
 * Everything the client page does to a record, gathered from the hooks that each own one job: the edit tab's drafts and saves, the contacts and their dialogs, the
 * payment screen (and the address that opens it), the course access, the certificates and the lead's conversion, and the receipts the client uploaded. They share
 * one «saving» flag, which is why they are composed here and not in the page.
 */
export function useUnifiedClientDesk({ lead, subscriber, clientCode, linkedSub, setActiveTab, isOnlineManager, canSeeProofs, canEditCertificateData, notify }: Args) {
  const {
    courses, bundles, staffMembers, isAdmin, authUser, currentStaff,
    updateLead, addSubscriber, updateSubscriber,
    recordSubscriberPayment, recordSubscriberReceipt, reloadLeads, reloadSubscribers, content,
  } = useSiteData();
  const isSub = !!subscriber;

  const edit = useUnifiedClientEditState({
    lead, subscriber, staffMembers, isAdmin, isOnlineManager,
    updateLead, updateSubscriber, reloadSubscribers,
  });
  const { isSaving, setIsSaving, setLeadDraft } = edit;

  const comms = useUnifiedClientCommunications({
    lead, subscriber, clientCode, isSaving, setIsSaving, updateLead, updateSubscriber,
  });
  const { setShowAddComm } = comms;
  // A client's contacts are rows with their author (ClientContactLog); a lead keeps its own log.
  const [contactDialogOpen, setContactDialogOpen] = useState(false);
  const openContact = React.useCallback(() => { if (subscriber) setContactDialogOpen(true); else setShowAddComm(true); }, [subscriber, setShowAddComm]);
  // «تواصل» in a client list lands here with the form already open.
  const location = useLocation();
  useEffect(() => { if ((location.state as { addCommunication?: boolean } | null)?.addCommunication) openContact(); }, [location.state, openContact]);

  // ?pay=cert:<request> (the certificates desk) or ?pay=now («حجز / دفع» in «بحث») opens the payment screen.
  const hasSubscriber = !!subscriber; const hasLead = !!lead;
  const intent = React.useMemo(() => payIntent(location.search, hasSubscriber, hasLead), [location.search, hasSubscriber, hasLead]);
  const payments = useUnifiedClientPayments({
    lead, subscriber, subscribers: linkedSub ? [linkedSub] : [], staffMembers, currentStaff, authUser, courses, bundles,
    canSeePlans: canSeeProofs, isSaving, setIsSaving, addSubscriber, recordSubscriberPayment, recordSubscriberReceipt,
    reloadLeads, reloadSubscribers,
  });
  const { openSubscriberPaymentForm, openLeadPaymentForm } = payments;
  const openedCertificatePayment = React.useRef(false);
  useEffect(() => {
    if (!intent || openedCertificatePayment.current) return;
    openedCertificatePayment.current = true;
    setActiveTab('payments');
    if (intent.kind === 'certificate') openSubscriberPaymentForm({ draft: { paymentType: 'certificate', certReqId: intent.certReqId, bookingType: 'installment' } });
    else if (subscriber) openSubscriberPaymentForm();
    else openLeadPaymentForm();
  }, [intent, subscriber, lead, setActiveTab, openSubscriberPaymentForm, openLeadPaymentForm]);

  const access = useUnifiedClientCourseAccess({ subscriber, content, reloadSubscribers });

  const lifecycle = useUnifiedClientLifecycleActions({
    lead, subscriber, isSaving, setIsSaving, setLeadDraft,
    updateLead, reloadLeads, reloadSubscribers, certificateData: { allowed: canEditCertificateData && isSub, notify },
  });

  // ── payment proofs (client-uploaded receipts) ─────────────────────────────
  const proofs = useUnifiedClientPaymentProofs({
    isSubscriber: isSub && canSeeProofs,
    subscriber,
    reloadSubscribers,
  });

  return { edit, comms, contact: { dialogOpen: contactDialogOpen, setDialogOpen: setContactDialogOpen, open: openContact }, payments, access, lifecycle, proofs };
}
