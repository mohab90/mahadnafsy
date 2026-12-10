import { useCallback, useEffect, useMemo, useState } from 'react';
import { mysqlAdmin, type OrdersPage } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import { useRememberedPage } from '../../../../lib/rememberedState';
import { toEgp } from '../../../../lib/money';
import { cairoDateOnly, cairoDaysAgo } from '../../../../../shared/cairoDate';
import { normalizeOrders } from '../../../../context/site-data-hooks/normalizeOrders';
import type { OrderItem, PaymentItemType } from '../../../../types';
import { paymentTypeLabels } from '../financial/financialTabUtils';
import { filterOrders, type OrdersFilters, type OrdersKpi, type ReviewTab } from './ordersDeskMath';
import { paymentMethodLabel } from '../../../../../shared/paymentMethods';

export const ORDERS_PAGE_SIZE = 100;
/** The most rows an export asks for, so a click cannot download the book without end. */
const EXPORT_CAP = 20_000;
/** Separates the stored spellings of a method in the `methods` parameter (a character no spelling holds). */
const SPELLING_SEPARATOR = String.fromCharCode(31);

/** The group of GET /staff/payments each tab of the desk reads. */
const OWN_GROUP: Record<ReviewTab, string> = { review: 'pending', accepted: 'paid', failed: 'declined' };
type OwnPayment = {
  id: string; clientId: string; clientName: string; clientEmail?: string; courseId: string | null; bundleId: string | null;
  amount: number; currency: string; paymentType: string; paymentMethod: string | null; at: string; status?: string;
  staffId: string | null; staffName: string | null; branchReviewedBy?: string | null; kind?: string;
};
type OwnPage = {
  rows: OwnPayment[]; total: number;
  tabs?: { pending: number; accepted: number; declined: number; groupSumEgp: number; acceptedTodayEgp: number; acceptedMonthEgp: number; daily?: { day: string; egp: number }[]; revenue?: Record<string, number> };
};
const ownOrders = (rows: OwnPayment[], titleOf?: (courseId: string | null, bundleId: string | null) => string): OrderItem[] => rows.map(p => ({
  id: p.id, type: (p.paymentType === 'bundle' || p.paymentType === 'consultation' ? p.paymentType : 'course') as OrderItem['type'], itemId: p.courseId || p.bundleId || '', subscriberId: p.clientId,
  itemTitle: titleOf?.(p.courseId, p.bundleId) || paymentTypeLabels[p.paymentType?.toLowerCase() as PaymentItemType] || p.paymentType || '',
  amount: Number(p.amount) || 0, currency: (p.currency || 'EGP') as 'EGP' | 'SAR' | 'USD',
  paymentMethod: (p.paymentMethod || 'other') as OrderItem['paymentMethod'],
  customerName: p.clientName, customerEmail: p.clientEmail,
  status: (p.status === 'pending' || p.status === 'failed' || p.status === 'refunded' ? p.status : 'paid') as OrderItem['status'],
  createdAt: p.at, transactionId: p.id,
  staffId: p.staffId || undefined, staffName: p.staffName || undefined, branchReviewedBy: p.branchReviewedBy || undefined, kind: p.kind,
}));

export interface OrdersDesk {
  /** The current tab's rows on this page (at most ORDERS_PAGE_SIZE). */
  rows: OrderItem[];
  /** How many rows the tab holds under the filters, and what they add up to in EGP at the screen's rates. */
  total: number;
  totalEgp: number;
  counts: Record<ReviewTab, number>;
  kpi: OrdersKpi;
  staffNames: string[];
  /** «كل الوسائل»: the methods actually recorded (the server's facet), by their Arabic name, one entry per name. */
  methodOptions: string[];
  /** The branches this account may filter by (none for a branch's own account or a branch's books), the one chosen, and its setter. */
  branchOptions: string[];
  pickedBranch: string;
  setPickedBranch: (branch: string) => void;
  page: number;
  pageCount: number;
  setPage: (page: number) => void;
  loading: boolean;
  /** Asked again (after a payment is confirmed, rejected, linked or removed). */
  reload: () => void;
  /** Every row of the tab under the filters — the export's, fetched when it is clicked. */
  fetchAll: () => Promise<OrderItem[]>;
  /** The pending rows a transfer may be linked to: those of its amount, and a search across the rest. */
  linkCandidates: (options: { amount?: number; query?: string }) => Promise<OrderItem[]>;
}

const EMPTY_KPI: OrdersKpi = { total: 0, paid: 0, pending: 0, failedOrRefunded: 0, revenueEGP: 0, revenueSAR: 0, last7: [], todayEgp: 0, monthEgp: 0 };

const egp = (totals: Partial<Record<'EGP' | 'SAR' | 'USD', number>>) => toEgp(totals.EGP || 0, 'EGP') + toEgp(totals.SAR || 0, 'SAR') + toEgp(totals.USD || 0, 'USD');

/**
 * «الطلبات والمدفوعات» (6 Nov 2026): the administration's desk is a page of the server's list (GET /api/admin/orders/page) with the counts, the totals and the head of
 * the screen computed by the database; it used to be the newest 500 orders and 500 payments merged by the server and then searched, counted and added up here.
 * An employee who keeps the accounts reads their own clients' payments (`ownPayments`, GET /staff/payments) the same way: a page of the group asked for, the three groups' counts and the
 * money from the database. It was their 500 newest payments, every one marked paid, counted in the browser (the head said «مؤكدة 500»).
 */
export function useOrdersDesk(options: {
  tab: ReviewTab | 'transfers';
  filters: OrdersFilters;
  branch?: string;
  /** The person's own clients' payments (GET /staff/payments) instead of the institute's list. */
  ownPayments?: boolean;
  /** The title of a course or bundle, for the payments of an employee's own clients. */
  titleOf?: (courseId: string | null, bundleId: string | null) => string;
  enabled?: boolean;
}): OrdersDesk {
  const { tab, filters, branch: fixedBranch, ownPayments = false, titleOf, enabled = true } = options;
  const [pickedBranch, setPickedBranch] = useState('');
  const branch = fixedBranch || pickedBranch;
  const activeTab: ReviewTab = tab === 'transfers' ? 'review' : tab;
  const [data, setData] = useState<OrdersPage | null>(null);
  const [own, setOwn] = useState<OwnPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const [search, setSearch] = useState(filters.search.trim());
  const methodsInUse = data?.facets.methods;
  // The box each stored spelling names, as the server merges them (lib/paymentChannels.js); an older answer without it falls back to the label.
  const channelOf = useCallback((raw: string) => data?.facets.methodChannels?.[raw] || paymentMethodLabel(raw), [data?.facets.methodChannels]);

  useEffect(() => { const timer = setTimeout(() => setSearch(filters.search.trim()), 350); return () => clearTimeout(timer); }, [filters.search]);

  // The stored spellings of the chosen method, worked out here where the vocabulary lives (shared/paymentMethods.ts) from the ones in use.
  const methodsParam = useMemo(
    () => (filters.method === 'all' ? null : (methodsInUse || []).filter(raw => channelOf(raw) === filters.method).join(SPELLING_SEPARATOR)),
    [filters.method, methodsInUse, channelOf],
  );
  const query = useCallback((extra: Record<string, string>): URLSearchParams => {
    const params = new URLSearchParams({ tab: activeTab, ...extra });
    if (filters.type !== 'all') params.set('type', filters.type);
    if (filters.staff !== 'all') params.set('staff', filters.staff);
    if (filters.kind && filters.kind !== 'all') params.set('kind', filters.kind);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (methodsParam !== null) params.set('methods', methodsParam);
    if (branch) params.set('branch', branch.toUpperCase());
    return params;
  }, [activeTab, filters.type, filters.staff, filters.kind, filters.from, filters.to, methodsParam, branch]);

  // A new tab or a new filter starts at the first page; saving, or coming back to the screen, keeps the page that was open (lib/rememberedState.ts).
  const filterKey = `${activeTab}|${search}|${filters.type}|${filters.staff}|${filters.from}|${filters.to}|${filters.method}|${filters.kind || 'all'}|${branch || ''}|${ownPayments ? 'own' : 'all'}`;
  const [page, setPageState] = useRememberedPage('orders.page', filterKey);

  const remote = enabled && !ownPayments;
  const ownRemote = enabled && ownPayments;
  useEffect(() => {
    if (!ownRemote) return undefined;
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ status: OWN_GROUP[activeTab], tabs: '1', limit: String(ORDERS_PAGE_SIZE), offset: String(page * ORDERS_PAGE_SIZE) });
    if (search) params.set('q', search);
    if (filters.kind && filters.kind !== 'all') params.set('kind', filters.kind);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    mysqlAdmin.adminGet<OwnPage>(`/staff/payments?${params}`)
      .then(answer => { if (alive) setOwn(answer); })
      .catch(() => { /* the screen keeps what it shows */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [ownRemote, activeTab, search, filters.from, filters.to, filters.kind, page, version]);

  useEffect(() => {
    if (!remote) return undefined;
    let alive = true;
    setLoading(true);
    mysqlAdmin.getOrdersPage(query({ page: String(page), pageSize: String(ORDERS_PAGE_SIZE), ...(search ? { q: search } : {}) }))
      .then(answer => { if (alive) setData(answer); })
      .catch(() => { /* the screen keeps what it shows */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [remote, query, page, search, version]);

  useEffect(() => {
    if (!remote && !ownRemote) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(() => setVersion(v => v + 1), 600); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, [remote, ownRemote]);

  const reload = useCallback(() => setVersion(v => v + 1), []);

  const fetchAll = useCallback(async (): Promise<OrderItem[]> => {
    const rows: OrderItem[] = [];
    if (ownPayments) {
      for (let at = 0; at * 300 < EXPORT_CAP; at++) {
        const params = new URLSearchParams({ status: OWN_GROUP[activeTab], limit: '300', offset: String(at * 300) });
        if (search) params.set('q', search);
        if (filters.from) params.set('from', filters.from);
        if (filters.to) params.set('to', filters.to);
        const answer = await mysqlAdmin.adminGet<OwnPage>(`/staff/payments?${params}`);
        rows.push(...ownOrders(answer.rows, titleOf));
        if (rows.length >= answer.total || answer.rows.length === 0) break;
      }
      return rows;
    }
    for (let at = 0; at * 100 < EXPORT_CAP; at++) {
      const answer = await mysqlAdmin.getOrdersPage(query({ page: String(at), pageSize: '100', ...(search ? { q: search } : {}) }));
      rows.push(...normalizeOrders(answer.rows));
      if (rows.length >= answer.total || answer.rows.length === 0) break;
    }
    return rows;
  }, [ownPayments, activeTab, filters.from, filters.to, titleOf, query, search]);

  const linkCandidates = useCallback(async ({ amount, query: text }: { amount?: number; query?: string }): Promise<OrderItem[]> => {
    if (ownPayments) {
      const params = new URLSearchParams({ status: 'pending', limit: '100', offset: '0' });
      if (text) params.set('q', text);
      return ownOrders((await mysqlAdmin.adminGet<OwnPage>(`/staff/payments?${params}`)).rows, titleOf);
    }
    const asked = new URLSearchParams({ tab: 'review', page: '0', pageSize: '100' });
    if (amount !== undefined) asked.set('amount', String(amount));
    if (text) asked.set('q', text);
    if (branch) asked.set('branch', branch.toUpperCase());
    return normalizeOrders((await mysqlAdmin.getOrdersPage(asked)).rows);
  }, [ownPayments, titleOf, branch]);

  const setPage = useCallback((next: number) => setPageState(Math.max(0, next)), [setPageState]);

  if (ownPayments) {
    const tabs = own?.tabs;
    const counts = { review: tabs?.pending ?? 0, accepted: tabs?.accepted ?? 0, failed: tabs?.declined ?? 0 };
    return {
      // The type and the way it was paid narrow the page on screen (the server's page is by group, search and dates).
      rows: own ? filterOrders(ownOrders(own.rows, titleOf), { search: '', status: 'all', type: filters.type, method: filters.method, staff: 'all', from: '', to: '' }) : [],
      total: own?.total ?? 0,
      totalEgp: tabs?.groupSumEgp ?? 0,
      counts,
      kpi: {
        ...EMPTY_KPI, total: counts.review + counts.accepted + counts.failed, paid: counts.accepted, pending: counts.review, failedOrRefunded: counts.failed,
        last7: Array.from({ length: 7 }, (_, at) => { const day = cairoDaysAgo(6 - at); return { ds: day, rev: tabs?.daily?.find(row => row.day === day)?.egp ?? 0 }; }),
        revenueEGP: tabs?.revenue?.EGP ?? 0, revenueSAR: tabs?.revenue?.SAR ?? 0,
        todayEgp: tabs?.acceptedTodayEgp ?? 0, monthEgp: tabs?.acceptedMonthEgp ?? 0,
      },
      staffNames: [],
      methodOptions: [...new Set((own?.rows || []).map(row => paymentMethodLabel(row.paymentMethod)).filter(Boolean))],
      branchOptions: [], pickedBranch, setPickedBranch,
      page, pageCount: Math.max(1, Math.ceil((own?.total ?? 0) / ORDERS_PAGE_SIZE)), setPage, loading, reload, fetchAll, linkCandidates,
    };
  }
  const stats = data?.stats;
  const kpi: OrdersKpi = stats ? {
    total: stats.total, paid: stats.paid, pending: stats.pending, failedOrRefunded: stats.failed + stats.refunded,
    revenueEGP: stats.revenue.EGP, revenueSAR: stats.revenue.SAR,
    // the server's pounds (each payment at its own pound value) where it sends them, so «إيراد الشهر» is the management page's (L16)
    last7: stats.daily.map(day => ({ ds: day.day, rev: day.egp ?? egp(day) })),
    todayEgp: (today => (today ? today.egp ?? egp(today) : 0))(stats.daily.find(day => day.day === cairoDateOnly())),
    monthEgp: stats.month.egp ?? egp(stats.month),
  } : EMPTY_KPI;
  return {
    rows: data ? normalizeOrders(data.rows) : [],
    total: data?.total ?? 0,
    totalEgp: data ? egp(data.totals) : 0,
    counts: data?.counts ?? { review: 0, accepted: 0, failed: 0 },
    kpi, staffNames: data?.facets.staff ?? [],
    methodOptions: [...new Set((methodsInUse || []).map(channelOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar')),
    branchOptions: fixedBranch ? [] : (data?.facets.branches ?? []), pickedBranch, setPickedBranch,
    page, pageCount: Math.max(1, Math.ceil((data?.total ?? 0) / ORDERS_PAGE_SIZE)), setPage, loading, reload, fetchAll, linkCandidates,
  };
}
