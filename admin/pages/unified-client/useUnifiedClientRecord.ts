import { useSiteData, useEnsureLectures, useEnsureSiteLists } from '../../context/SiteDataContext';
import type { CommunicationRecord, LeadItem, SubscriberItem } from '../../types';
import { useLinkedRecords } from './useLinkedRecords';
import { useSavedContacts } from './useSavedContacts';
import { clientIdentity, consultationsOf, mergeCommunications, roundsOfClient } from './clientDerived';

/**
 * Who the page is about and what is known of them: the identity (the client's own record, falling back to the lead it came from), the linked lead or client read
 * from the server, the contacts (the saved ones the list does not carry yet included), the consultations and the Dokki rounds. Reads only.
 */
export function useUnifiedClientRecord(lead: LeadItem | undefined, subscriber: SubscriberItem | undefined) {
  const { daqqiRounds, consultations } = useSiteData();

  // Lectures are not loaded at login any more — the client's progress is «شاهد N من M محاضرة», and M comes from here.
  useEnsureLectures();
  useEnsureSiteLists(['daqqiRounds', 'consultations']); // nor this, since 11 Oct 2026 (siteLists.ts); the linked lead/client are the server's (useLinkedRecords)

  const { name: clientName, phone: clientPhone, email: clientEmail, code: clientCode, branch: clientBranch } = clientIdentity(subscriber, lead);
  // ── link between lead ↔ subscriber ──────────────────────────────────────
  const { linkedSub, linkedLead } = useLinkedRecords(lead, subscriber);

  const { pending: savedContacts, remember: rememberSavedContact } = useSavedContacts(subscriber?.id, subscriber?.communications || []);
  const allComms: CommunicationRecord[] = mergeCommunications(lead, subscriber, savedContacts);
  const subConsults = consultationsOf(consultations, clientName, clientPhone);
  const subDaqqiRounds = roundsOfClient(daqqiRounds, subscriber?.id);

  return { clientName, clientPhone, clientEmail, clientCode, clientBranch, linkedSub, linkedLead, allComms, rememberSavedContact, subConsults, subDaqqiRounds };
}
