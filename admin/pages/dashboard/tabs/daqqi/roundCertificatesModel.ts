// «شهادات الروند»: what the server says about a Dokki round's clients and their institute certificates (api/lib/dokkiRoundCertificates.js), and the small rules the screen adds.
import { API_BASE } from '../../../../lib/api/base';
import { englishNameProblem } from '../../../../lib/bookingIdentity';

export type CertState = 'ISSUED' | 'REQUESTED' | 'ELIGIBLE' | 'NOT_ELIGIBLE';
export type RoundCertClient = {
  subscriberId: string; name: string; phone: string | null; clientCode: string | null; attendedLectures: number;
  paid: number; price: number; left: number; share: number; currency: string;
  state: CertState; reason: string; requestStatus: string | null; requestStatusAr: string | null;
  certificate: { code: string; issuedAt: string; ready: boolean; missing: string[] } | null;
  /** The English name on the client's file (one a certificate can print) and where it came from (25 Nov 2026). */
  nameEn?: string | null; nameEnSource?: 'auto' | 'staff' | 'client' | null;
};
export type RoundCertificates = {
  round: { id: string; code: string; courseId: string; courseTitle: string; /** The round's first day, offered as the course's start. */ startDate?: string | null };
  summary: { total: number; issued: number; ready: number; requested: number; eligible: number; notEligible: number };
  clients: RoundCertClient[];
  canRequest: boolean;
};

export type StateFilter = 'all' | CertState;
export const STATE_LABEL: Record<CertState, string> = { ISSUED: 'اتصدرت', REQUESTED: 'اتطلبت', ELIGIBLE: 'يقدر يطلبها', NOT_ELIGIBLE: 'لسه مش مستحق' };
export const STATE_CLASS: Record<CertState, string> = {
  ISSUED: 'bg-emerald-50 text-emerald-700 border-emerald-200', REQUESTED: 'bg-sky-50 text-sky-700 border-sky-200',
  ELIGIBLE: 'bg-amber-50 text-amber-800 border-amber-200', NOT_ELIGIBLE: 'bg-gray-50 text-gray-600 border-gray-200',
};
export const FILTERS: { key: StateFilter; label: string; count: (summary: RoundCertificates['summary']) => number }[] = [
  { key: 'all', label: 'الكل', count: summary => summary.total },
  { key: 'ISSUED', label: 'اتصدرت', count: summary => summary.issued },
  { key: 'REQUESTED', label: 'اتطلبت', count: summary => summary.requested },
  { key: 'ELIGIBLE', label: 'يقدر يطلبها', count: summary => summary.eligible },
  { key: 'NOT_ELIGIBLE', label: 'لسه مش مستحق', count: summary => summary.notEligible },
];

/** The certificate's own page (the design the client gets); `print` opens the print dialog on arrival. Marked as the staff's so it is not read as the client's download. */
export const certificatePageUrl = (code: string, print = false) => `${API_BASE}/completions/${encodeURIComponent(code)}/certificate?staff=1${print ? '&print=1' : ''}`;
/** The round's issued certificates in one document, one per page. */
export const roundPrintUrl = (roundId: string) => `${API_BASE}/admin/dokki-rounds/${encodeURIComponent(roundId)}/certificates/print`;

/** The clients a filter and a search leave: by state, then by name, phone or client code. */
export function visibleClients(clients: RoundCertClient[], filter: StateFilter, query: string): RoundCertClient[] {
  const text = query.trim().toLowerCase();
  return clients.filter(client => (filter === 'all' || client.state === filter)
    && (!text || [client.name, client.phone, client.clientCode].some(value => String(value || '').toLowerCase().includes(text))));
}

/**
 * «لما موظف الدقي يرفع عملاء يتعملهم شهادات معهد اكد عليه انه يملي اسماءهم بالانجليزي» (25 Nov 2026): the English name the branch sends for a client — what it
 * typed, else the one on file (a system translation shows filled in, to be checked) — and what is wrong with it ('' when it can go). The server checks again.
 */
export const requestNameOf = (client: Pick<RoundCertClient, 'subscriberId' | 'nameEn'>, typed: Record<string, string>): string => typed[client.subscriberId] ?? client.nameEn ?? '';
export function requestNameProblem(name: string): string {
  if (!name.trim()) return 'اكتب اسمه بالإنجليزي زي ما هيتطبع على الشهادة';
  return englishNameProblem(name);
}

/** The clients the branch may ask for now: eligible and without a certificate. */
export const requestable = (clients: RoundCertClient[]) => clients.filter(client => client.state === 'ELIGIBLE');
