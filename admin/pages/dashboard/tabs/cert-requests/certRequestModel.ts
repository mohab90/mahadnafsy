// The certificates desk's rules and shapes: a request as the server gives it, its stages and the way back along them, the filters, the query the screen asks with,
// the figures a card shows and the Excel download. Pure, so each is tested (api/tests/certRequestModelPinned.test.js).
import { cairoDay } from '../../../../../shared/cairoDate';
import { paymentMethodLabel } from '../../../../../shared/paymentMethods';
import type { ExportColumn } from '../../../../lib/exportUtils';
import { branchLabels, normBranchKey } from '../../../unified-client/constants';

/** How many requests the screen asks for; when that many come back, it says that older ones are not shown. */
export const CERT_REQUESTS_LIMIT = 3000;

export type CertStatus = 'pending' | 'priced' | 'paid' | 'in_progress' | 'not_sent' | 'issued' | 'in_warehouse' | 'shipped' | 'at_branch' | 'delivered' | 'returned';

/** One request, as GET /api/admin/certificate-requests gives it. */
export type CertRow = {
  id: string; subscriberId: string | null; subscriberName: string; subscriberPhone: string; clientCode: string | null;
  branch: string | null; ownerName: string | null; courseId: string | null; courseTitle: string | null;
  type: string; customName: string | null; nameAr: string | null; nameEn: string | null; nationality: string | null;
  /** Where nameEn came from (25 Nov 2026): the system's translation, an employee, or the client; null = from before it was kept. */
  nameEnSource?: 'auto' | 'staff' | 'client' | null;
  idNumber: string | null; status: CertStatus; price: number | null; paid: number; remaining: number | null;
  /** Where an unpaid request's money stands (the server, from its payments); null once paid. */
  payState?: PayState | null;
  /** The dates the certificate states; until typed, the round's or the enrolment's (suggested*). */
  courseStartDate: string | null; courseEndDate: string | null; suggestedStart: string | null; suggestedEnd: string | null;
  /** The price list's figure for this type and currency; «مكتمل» is against it. */
  systemPrice: number | null; complete: boolean;
  /** «رسوم الشهادة اتدفعت ✓/✗» (the certificate's own fee) and «الكورس اتدفع ✓/✗ بنسبة» (the course's share; the work starts at 90%). */
  feePaid?: boolean;
  coursePaid?: { met: boolean; percent: number | null; paid: number; price: number | null } | null;
  /** What this certificate costs this client (the agreed price, else the list's, else its own): the figure shown, and the one «المتبقي» is worked out from. */
  due?: number | null;
  /** The client's own name when it is three names or more and none was typed. */
  nameSuggested: string | null;
  currency: string; collectionParty: string | null; note: string | null; adminNote: string | null;
  requestedAt: string | null; issuedAt: string | null;
  /** «في المخزن» / «في الشحن» (23 Nov 2026): when it went into the warehouse, the address, the governorate and the day it was sent to the shipping company. */
  warehouseAt?: string | null; shippingAddress?: string | null; governorate?: string | null; shippedAt?: string | null; deliveredAt?: string | null;
  /** Drive links of the pictures asked for with the certificate. */
  personalPhotoUrl: string | null; idPhotoUrl: string | null; qualificationPhotoUrl?: string | null;
};

/** What GET /api/admin/certificate-requests answers: a page, and the counts, owners and branches over everything the filters leave. */
export type CertRequestsReply = {
  rows: CertRow[]; total: number; pages: number; otherEraCount: number;
  counts: Record<string, number>; owners: string[]; branches: string[];
  /** «خلص فلوس الشهادة» / «خلص الشهادة والكورس»: how many, over every request of the era. */
  finished?: { fee: number; both: number };
  /** How many requests of each type (lower-case key) the era holds: the type filter's counts. */
  typeCounts?: Record<string, number>;
};

/**
 * The type filter (25 Nov 2026, «اقدر اعمل اكتر من واحدة مع بعض»): several types at once, remembered as one text — 'all' (or empty) for every type, else the keys joined
 * with commas — so the remembered value of a single type from before still reads as that type.
 */
export const typesOfFilter = (value: string): string[] => (value && value !== 'all' ? [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))] : []);
export const filterOfTypes = (types: Iterable<string>): string => [...types].join(',') || 'all';

/** The two quick filters by money finished: the certificate's fee, or the fee and the course. */
export type FinishedFilter = '' | 'fee' | 'both';

// «الحالات هتكون كالاتي فقط» (8 Oct 2026). Unpaid — PENDING or PRICED — reads
// «في انتظار تأكيد الدفعة» and moves on only paid in full (the server checks it
// against the price list); after that the desk moves it freely between the seven.
export const STATUS_META: Record<CertStatus, { label: string; badge: string }> = {
  pending:     { label: 'في انتظار تأكيد الدفعة', badge: 'bg-amber-100 text-amber-800' },
  priced:      { label: 'في انتظار تأكيد الدفعة', badge: 'bg-amber-100 text-amber-800' },
  paid:        { label: 'تحت المراجعة',          badge: 'bg-blue-100 text-blue-700' },
  not_sent:    { label: 'تحت المراجعة',          badge: 'bg-blue-100 text-blue-700' },
  in_progress: { label: 'في الجهة المسئولة',     badge: 'bg-purple-100 text-purple-700' },
  issued:      { label: 'موجودة في الشركة',      badge: 'bg-green-100 text-green-700' },
  in_warehouse: { label: 'في المخزن',            badge: 'bg-slate-200 text-slate-800' },
  at_branch:   { label: 'في الفرع',              badge: 'bg-teal-100 text-teal-700' },
  shipped:     { label: 'في الشحن',              badge: 'bg-cyan-100 text-cyan-700' },
  delivered:   { label: 'العميل استلم',          badge: 'bg-emerald-100 text-emerald-800' },
  returned:    { label: 'مرتجع',                 badge: 'bg-rose-100 text-rose-700' },
};
export const UNPAID: CertStatus[] = ['pending', 'priced'];
// 19 Nov 2026: an unpaid request is not always «waiting for the payment to be confirmed» — its part payment may be confirmed, its payment rejected, or nothing paid.
export type PayState = 'awaiting' | 'partial' | 'rejected' | 'none';
export const PAY_STATE_META: Record<PayState, { label: string; badge: string }> = {
  awaiting: { label: 'في انتظار تأكيد الدفعة', badge: 'bg-amber-100 text-amber-800' },
  partial:  { label: 'مدفوع جزء ومتأكد',       badge: 'bg-orange-100 text-orange-800' },
  rejected: { label: 'الدفعة اترفضت',          badge: 'bg-rose-100 text-rose-700' },
  none:     { label: 'لسه مادفعش',             badge: 'bg-gray-100 text-gray-700' },
};
/** The badge a request carries: an unpaid one by where its money stands, the rest by their stage. */
export const statusMetaOf = (row: Pick<CertRow, 'status' | 'payState'>) =>
  (UNPAID.includes(row.status) && row.payState ? PAY_STATE_META[row.payState] : null) || STATUS_META[row.status] || STATUS_META.pending;
// The way a paid request goes, ending at «العميل استلم»; «رجوع خطوة» takes it one step back along it (a returned one goes back to shipped).
const FLOW: CertStatus[] = ['paid', 'in_progress', 'issued', 'in_warehouse', 'at_branch', 'shipped', 'delivered'];
export const stepBack = (status: CertStatus): CertStatus | null => {
  // A returned request is counted at the end of the flow, so one step back is «shipped» (as before 18 Nov; the flow is to be redesigned).
  const at = status === 'returned' ? FLOW.length - 1 : FLOW.indexOf(status === 'not_sent' ? 'paid' : status);
  return at > 0 ? FLOW[at - 1] : null;
};
export const PAID_STAGES: CertStatus[] = ['paid', 'in_progress', 'issued', 'in_warehouse', 'at_branch', 'shipped', 'delivered', 'returned'];
// The filter: the eight, «في انتظار تأكيد الدفعة» standing for both unpaid ones.
export const STATUS_FILTERS: Array<{ key: string; label: string; match: CertStatus[]; payState?: PayState }> = [
  { key: 'unpaid', label: 'لسه ماخلصش دفع (الكل)', match: UNPAID },
  ...(Object.keys(PAY_STATE_META) as PayState[]).map(state => ({ key: `unpaid_${state}`, label: `— ${PAY_STATE_META[state].label}`, match: UNPAID, payState: state })),
  ...PAID_STAGES.map(stage => ({ key: stage, label: STATUS_META[stage].label, match: stage === 'paid' ? ['paid', 'not_sent'] as CertStatus[] : [stage] })),
];

export const NATIONALITIES: Record<string, string> = {
  egyptian: '🇪🇬 مصري',
  non_egyptian_egypt: '👤 مقيم بمصر',
  saudi_resident: '🇸🇦 مقيم بالسعودية',
  international: '✈️ دولي',
};

const CERT_MANAGERS = new Set(['admin', 'manager', 'online_manager', 'daqqi_manager', 'tagamoa_manager', 'sales_collection_manager']);
/** «عند المديرين اقدر امسح شهاده واقدر اعدل شهاده» — the server holds the same line. */
export const canManageCertificates = (isAdmin: boolean, role: unknown): boolean => isAdmin || CERT_MANAGERS.has(String(role || '').toLowerCase());

export const num = (value: number | null | undefined) => (value == null ? '—' : Number(value).toLocaleString('ar-EG-u-nu-latn'));
export const branchName = (branch: string | null) => (branch ? branchLabels[normBranchKey(branch)] || branch : '—');

/** The query of the list: the page, the era, and only the filters that are set («كل…» is no filter). The status filter stands for every status it covers. */
export function requestQuery(args: { page: number; era: 'old' | 'new'; searchText: string; type: string; status: string; branch: string; owner: string; party: string; done?: FinishedFilter }): URLSearchParams {
  const params = new URLSearchParams({ page: String(args.page), era: args.era });
  if (args.searchText) params.set('q', args.searchText);
  const types = typesOfFilter(args.type);
  if (types.length) params.set('types', types.join(','));
  const filter = STATUS_FILTERS.find(item => item.key === args.status);
  if (args.status !== 'all') params.set('statuses', (filter?.match || [args.status]).join(','));
  if (filter?.payState) params.set('payState', filter.payState);
  if (args.branch) params.set('branch', args.branch);
  if (args.owner) params.set('owner', args.owner);
  if (args.party) params.set('party', args.party);
  if (args.done) params.set('done', args.done);
  return params;
}

/** Whether any filter is set, so the empty list says «no results» rather than «no requests yet». */
export const hasActiveFilters = (f: { search: string; type: string; status: string; branch: string; owner: string; party: string }): boolean =>
  Boolean(f.search || typesOfFilter(f.type).length || f.status !== 'all' || f.branch || f.owner || f.party);

/** The branches the filter offers: the server's, as their canonical keys, once each. */
export const branchesOf = (serverBranches: string[]): string[] => [...new Set(serverBranches.map(key => normBranchKey(key)).filter(Boolean))];

/** The collection parties of the rows on screen (a request may carry several, joined with «،»), sorted, once each. */
export const partiesOf = (rows: Pick<CertRow, 'collectionParty'>[]): string[] =>
  [...new Set(rows.flatMap(row => String(row.collectionParty || '').split('، ')).filter(Boolean))].sort();

/** How many requests stand in the statuses of one filter, from the server's counts per status. */
export const countOfStatuses = (counts: Record<string, number>, match: CertStatus[], payState?: PayState): number =>
  payState ? counts[`pay_${payState}`] || 0 : match.reduce((sum, status) => sum + (counts[status] || 0), 0);

/** What a card shows of the money and the dates: the price (what it costs this client, else the list's, else its own), the paid share of it (0 to 100), the dates stated or suggested. */
export function cardFigures(row: CertRow) {
  const price = row.due ?? row.systemPrice ?? row.price;
  const share = price ? Math.min(100, Math.round((Number(row.paid) / Number(price)) * 100)) : 0;
  return { price, share, start: row.courseStartDate || row.suggestedStart, end: row.courseEndDate || row.suggestedEnd };
}

export type EditDraft = {
  nameAr: string; nameEn: string; type: string; customName: string; courseId: string; nationality: string;
  idNumber: string; price: string; paidAmount: string; collectionParty: string; adminNote: string;
};
export const draftOf = (row: CertRow): EditDraft => ({
  nameAr: row.nameAr || row.nameSuggested || '', nameEn: row.nameEn || '', type: row.type.toUpperCase(), customName: row.customName || '',
  courseId: row.courseId || '', nationality: row.nationality ? row.nationality.toUpperCase() : '',
  idNumber: row.idNumber || '', price: row.price != null ? String(row.price) : '', paidAmount: String(row.paid || 0),
  collectionParty: row.collectionParty || '', adminNote: row.adminNote || '',
});

/** The saved edit's own words: what changed, or that nothing did. */
export const editResultText = (changed: string[] | undefined): string => (changed?.length ? `اتعدلت: ${changed.join('، ')}` : 'مفيش تغيير');

/**
 * The download: each request as the whole row of its client, ending with the Drive
 * links of the pictures asked for with it («صف العميل كامل بكل بياناته وفي الآخر لينك
 * الصورة»).
 */
export const CERT_EXPORT_COLUMNS: ExportColumn[] = [
  { header: 'اسم العميل', key: 'client', width: 26 },
  { header: 'كود العميل', key: 'clientCode', width: 12 },
  { header: 'التليفون', key: 'phone', width: 16 },
  { header: 'الفرع', key: 'branch', width: 14 },
  { header: 'المسئول', key: 'owner', width: 16 },
  { header: 'نوع الشهادة', key: 'type', width: 22 },
  { header: 'الكورس', key: 'course', width: 24 },
  { header: 'الاسم بالعربي على الشهادة', key: 'nameAr', width: 28 },
  { header: 'الاسم بالإنجليزي', key: 'nameEn', width: 28 },
  { header: 'الجنسية', key: 'nationality', width: 16 },
  { header: 'الرقم القومي / الهوية', key: 'idNumber', width: 20 },
  { header: 'بداية الكورس', key: 'start', width: 14 },
  { header: 'نهاية الكورس', key: 'end', width: 14 },
  { header: 'السعر', key: 'price', width: 10 },
  { header: 'المدفوع', key: 'paid', width: 10 },
  { header: 'المتبقي', key: 'remaining', width: 10 },
  { header: 'العملة', key: 'currency', width: 8 },
  { header: 'جهة التحصيل', key: 'party', width: 18 },
  { header: 'الحالة', key: 'status', width: 22 },
  { header: 'ملاحظات', key: 'adminNote', width: 30 },
  { header: 'تاريخ الطلب', key: 'requestedAt', width: 14 },
  { header: 'تاريخ الإصدار', key: 'issuedAt', width: 14 },
  { header: 'رابط الصورة الشخصية', key: 'personalPhoto', width: 40 },
  { header: 'رابط صورة الهوية', key: 'idPhoto', width: 40 },
  { header: 'رابط صورة المؤهل', key: 'qualificationPhoto', width: 40 },
];
export function certificateExportRow(row: CertRow, typeLabel: string): Record<string, unknown> {
  return {
    client: row.subscriberName, clientCode: row.clientCode || '', phone: row.subscriberPhone, branch: branchName(row.branch),
    owner: row.ownerName || '', type: typeLabel, course: row.courseTitle || '',
    nameAr: row.nameAr || row.nameSuggested || '', nameEn: row.nameEn || '',
    nationality: row.nationality ? NATIONALITIES[row.nationality] || row.nationality : '',
    idNumber: row.idNumber || '', start: row.courseStartDate || row.suggestedStart || '', end: row.courseEndDate || row.suggestedEnd || '',
    price: row.due ?? row.systemPrice ?? row.price ?? '', paid: row.paid, remaining: row.remaining ?? '', currency: row.currency,
    party: (row.collectionParty || '').split('، ').filter(Boolean).map(paymentMethodLabel).join('، '), status: (STATUS_META[row.status] || STATUS_META.pending).label,
    adminNote: row.adminNote || '', requestedAt: row.requestedAt ? cairoDay(row.requestedAt) : '', issuedAt: row.issuedAt ? cairoDay(row.issuedAt) : '',
    personalPhoto: row.personalPhotoUrl || '', idPhoto: row.idPhotoUrl || '', qualificationPhoto: row.qualificationPhotoUrl || '',
  };
}
