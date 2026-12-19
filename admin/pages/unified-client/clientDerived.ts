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

/** Who the page is about: a client's own record wins over the lead it came from; a blank field is blank, never «undefined». The code falls back to the id. */
export function clientIdentity(subscriber: SubscriberItem | undefined, lead: LeadItem | undefined) {
  return {
    name: subscriber?.name ?? lead?.name ?? '',
    phone: subscriber?.phone ?? lead?.phone ?? '',
    email: subscriber?.email ?? lead?.email ?? '',
    code: subscriber?.clientCode ?? subscriber?.id ?? lead?.clientCode ?? lead?.id ?? '',
    branch: subscriber?.branch ?? lead?.branch,
  };
}

/**
 * What the address asks the page to open: `?pay=cert:<request>` (the certificates desk) opens the payment screen for that certificate, `?pay=now` («حجز / دفع» in «بحث»)
 * opens the booking dialog. Anything else is nothing. A certificate request is for a client, never a lead.
 */
export function payIntent(search: string, hasSubscriber: boolean, hasLead: boolean): { kind: 'certificate'; certReqId: string } | { kind: 'booking' } | null {
  const param = new URLSearchParams(search).get('pay');
  const cert = param?.match(/^cert:(.+)$/)?.[1] || null;
  if (cert) return hasSubscriber ? { kind: 'certificate', certReqId: cert } : null;
  return param === 'now' && (hasSubscriber || hasLead) ? { kind: 'booking' } : null;
}

/** The link a rep copies for a client: this app's own address, whatever page it is on, then `#/client/<code>`. */
export const clientLinkOf = (origin: string, pathname: string, code: string): string => `${origin}${pathname.replace(/\/[^/]+$/, '')}#/client/${code}`;

/** The header's figures: what a client paid in the settlement currency (a lead, in pounds) and how many courses (a lead has at most one). */
export function heroFigures(args: { isSub: boolean; subPaid: number; leadPaidEGP: number; enrolledCourseCount: number; hasLeadCourse: boolean }) {
  return { paid: args.isSub ? args.subPaid : args.leadPaidEGP, courses: args.isSub ? args.enrolledCourseCount : (args.hasLeadCourse ? 1 : 0) };
}

/** How many certificates a client's file holds: their course certificates and every certificate request, whatever its stage — the one count the side card and the
 *  certificates tab show (18 Dec 2026 live test: the side card counted issued requests only and read 0 beside a request the tab listed). */
export function clientCertificateCount(certificates: readonly unknown[], extraRequests: readonly unknown[]): number {
  return certificates.length + extraRequests.length;
}
