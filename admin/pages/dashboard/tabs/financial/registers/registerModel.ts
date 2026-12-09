// «سجل المدفوعات»: the register's shapes, its words, the query its filters make and the figures its cards show. Pure, so each is tested
// (api/tests/moneyPanelsDrawn.test.js draws the cards and the table from known rows).
export type RegisterRow = {
  id: string;
  number: number | null;
  /** «الدقي» / «التجمع» when `number` is that branch's own receipt number, else null. */
  receiptBranch?: string | null;
  operationNo?: number | null;
  /** «إيراد رقم» / «صرف رقم»: the institute-wide receipt numbers (api/lib/receiptNumbers.js), one run for money in and one for money paid out. */
  incomeNo?: number | null;
  disbursementNo?: number | null;
  date: string;
  amount: number;
  currency: string;
  amountEgp: number | null;
  type: string;
  typeLabel: string;
  service: string;
  channel: string;
  transactionId: string | null;
  /** The transfer as the desk typed it: who sent it, and from which number or account. */
  senderName?: string | null;
  fromAccount?: string | null;
  proofUrl?: string | null;
  status: string;
  installment: boolean;
  note: string | null;
  online: boolean;
  client: { id: string; name: string | null; code: string | null; phone: string | null; deleted?: boolean };
  recordedBy: string | null;
  /** Where the money was taken (DAQQI, ONLINE_EGYPT …), the stored method and the item: what «تعديل» opens with. */
  branch?: string | null;
  rawMethod?: string | null;
  courseId?: string | null;
  bundleId?: string | null;
};
export type Facets = {
  channels: { channel: string; count: number; amountEgp: number }[];
  staff: { id: string; name: string; count: number }[];
  types: { type: string; label: string; count: number }[];
};
export type Register = { rows: RegisterRow[]; total: number; totalEgp: number; facets: Facets };

export const PAGE_SIZE = 50;
export const STATUS_LABEL: Record<string, string> = { paid: 'مؤكدة', pending: 'قيد المراجعة', refunded: 'مستردة', failed: 'فاشلة' };
export const fmt = (value: number) => Math.round(value).toLocaleString('ar-EG-u-nu-latn');
/** «إيراد 12» or «صرف 7»; empty for a row recorded before the numbers existed. */
export const institutionReceiptLabel = (row: { incomeNo?: number | null; disbursementNo?: number | null }) =>
  (row.incomeNo != null ? `إيراد ${row.incomeNo}` : row.disbursementNo != null ? `صرف ${row.disbursementNo}` : '');

export const paymentNumber = (n: number | null, branch?: string | null) => (n == null ? '—' : branch ? `${branch} #${n}` : `#${n}`);

export type RegisterFilters = {
  search: string; from: string; to: string; channel: string; method: string; type: string; staff: string; status: string; branch?: string; byNumber: boolean;
};
export const NO_FILTERS_STATUS = 'paid';

/**
 * The register's query string: only the filters that are set. A channel picked by name beats the method a box was opened with (the two would contradict),
 * the branch is the screen's own, and «بأرقام العمليات» asks the server to sort by the receipt number so its gaps show.
 */
export function registerQuery(f: RegisterFilters): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string) => { if (value) params.set(key, value); };
  set('q', f.search); set('from', f.from); set('to', f.to); set('channel', f.channel);
  if (!f.channel) set('method', f.method);
  set('type', f.type); set('staff', f.staff); set('status', f.status); set('branch', f.branch || '');
  if (f.byNumber) params.set('sort', 'number');
  return params.toString();
}

/** Whether any filter other than the default (confirmed payments) is set: the total's title says «المفلتر» then. */
export const filtersActive = (f: Pick<RegisterFilters, 'search' | 'from' | 'to' | 'channel' | 'method' | 'type' | 'staff' | 'status'>): boolean =>
  Boolean(f.search || f.from || f.to || f.channel || f.method || f.type || f.staff || f.status !== NO_FILTERS_STATUS);

/** The three cards: the total, the average of an operation (none when there are none), and how many channels the facets name. */
export function registerFigures(data: Pick<Register, 'total' | 'totalEgp' | 'facets'> | null) {
  const total = data?.total || 0;
  return { totalEgp: data?.totalEgp || 0, total, average: total ? (data as Register).totalEgp / total : 0, channels: data?.facets.channels.length || 0 };
}

export const pageCount = (total: number): number => Math.ceil(total / PAGE_SIZE);
