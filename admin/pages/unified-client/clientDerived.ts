import type { CommunicationRecord, LeadItem, SubscriberItem } from '../../types';

/** The contacts of a client's page from both records (a lead's own and a subscriber's, with the ones just saved), newest first, each marked with where it came from. */
export function mergeCommunications(lead: LeadItem | undefined, subscriber: SubscriberItem | undefined, saved: CommunicationRecord[]): CommunicationRecord[] {
  return [
    ...((lead?.communications || []).map(c => ({ ...c, _src: 'lead' as const }))),
    ...((subscriber?.communications || []).map(c => ({ ...c, _src: 'subscriber' as const }))),
    ...saved.map(c => ({ ...c, _src: 'subscriber' as const })),
  ].sort((a, b) => b.date.localeCompare(a.date));
}

/** The consultations booked by this person: the same name or the same phone. */
export function consultationsOf<T extends { clientName: string; clientPhone?: string }>(consultations: T[], clientName: string, clientPhone: string): T[] {
  const name = clientName.trim().toLowerCase();
  const phone = clientPhone.trim();
  return consultations.filter(c => c.clientName.trim().toLowerCase() === name || (phone && c.clientPhone?.trim() === phone));
}

/** The Daqqi rounds the client is seated in. */
export function roundsOfClient<T extends { attendees: { subscriberId: string }[] }>(rounds: T[] | undefined, subscriberId: string | undefined): T[] {
  return subscriberId ? (rounds || []).filter(r => r.attendees.some(a => a.subscriberId === subscriberId)) : [];
}
