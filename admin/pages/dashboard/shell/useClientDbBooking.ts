// «قاعدة العملاء»'s book button: opens the payment dialog for the client or the lead it names. The row it books is read from the server by id, so this
// hook is handed no list (the drafts it opens with are in dashboardBooking.ts).
import { useCallback } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { fetchClientsByIds } from '../useClientsByIds';
import { normalizeLeads } from '../../../context/site-data-hooks/crmRows';
import type { PaymentDraft } from '../../../components/PaymentModal';
import type { LeadItem, SubscriberItem } from '../../../types';
import { leadBookingDraft, subscriberBookingDraft } from './dashboardBooking';

type Deps = {
  toastShow: (text: string, type: 'success' | 'error' | 'info' | 'warning') => void;
  setSubPayRow: (row: SubscriberItem) => void;
  setSubPayDraft: (draft: PaymentDraft) => void;
  setLeadPayRow: (row: LeadItem) => void;
  setLeadPayDraft: (draft: PaymentDraft) => void;
};

export function useClientDbBooking({ toastShow, setSubPayRow, setSubPayDraft, setLeadPayRow, setLeadPayDraft }: Deps) {
  // -- ClientDbTab booking callback — opens subPayRow or leadPayRow modal. The row it books is read from the server by id
  // (قاعدة العملاء holds no list of clients or leads: it used to download the 500 newest of each to find the one booked). ----
  const handleClientDbBook = useCallback(async (clientId: string, type: 'subscriber' | 'lead') => {
    if (type === 'subscriber') {
      const sub = (await fetchClientsByIds([clientId]).catch(() => []))[0];
      if (!sub) { toastShow('تعذّر فتح العميل — جرّب تاني', 'error'); return; }
      setSubPayRow(sub);
      setSubPayDraft(subscriberBookingDraft(sub));
    } else {
      const lead = normalizeLeads(await mysqlAdmin.listLeadsByIds([clientId]).catch(() => []))[0];
      if (!lead) { toastShow('تعذّر فتح العميل المحتمل — جرّب تاني', 'error'); return; }
      setLeadPayRow(lead);
      setLeadPayDraft(leadBookingDraft(lead));
    }
    // The four omitted values are the payment-modal setters this callback
    // exists to call. They come from a custom state hook rather than a useState
    // the rule can see, so it cannot tell they are stable; listing them would
    // rebuild this callback on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toastShow]);

  return { handleClientDbBook };
}
