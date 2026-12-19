import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { refetchShown } from '../../../../lib/refetchShown';
import {
  CheckCircle2, Clock, CreditCard, Filter, Hourglass, ReceiptText, RotateCcw, Search, Target, UserPlus, Wallet, XCircle,
} from 'lucide-react';
import { useMyTarget } from '../../my-profile/MyTargetCard';
import { cairoDay } from '../../../../../shared/cairoDate';
import { paymentMethodLabel } from '../../../../../shared/paymentMethods';
import { useStaticData } from '../../../../context/siteDataSlices';
import { itemKeyOf } from '../../../../lib/agreedPrice';
import { toEgp } from '../../../../lib/money';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import type { PaymentHistoryEntry, SubscriberItem } from '../../../../types';
import { CollectionBookingsReview } from '../orders/CollectionBookingsReview';
import { StaffRefundsSection } from './StaffRefundsSection';
import { PAYMENT_KINDS, PAYMENT_KIND_LABEL, type PaymentKind } from '../../../../lib/paymentKinds';
import { PaymentKindBadge } from '../../../../components/PaymentKindBadge';
import { ClientNameLink } from '../../../../components/ClientNameLink';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type Section = 'payments' | 'review' | 'refunds';
type Period = 'today' | 'yesterday' | 'week' | 'round' | 'prevRound' | 'prevPrevRound' | 'nextRound' | 'month' | 'prevMonth' | 'prevPrevMonth' | 'nextMonth' | 'all';
// bookingWeight: how many bookings this payment's client counts as (a client's first accepted payment for a course or track); null when it is not a booking.
type Row = PaymentHistoryEntry & { clientId: string; clientName: string; clientCode: string; bookingWeight?: number | null; kind?: PaymentKind };
// The closing of a round (a rep) or a month (anyone else): the accepted payments by kind, their money, a rep's bookings (api/routes/admin/stafflists.js closings=1).
type Closing = { key: 'current' | 'prev' | 'prevPrev'; from: string; to: string; unit: 'round' | 'month'; byKind: Record<string, { n: number; egp: number }>; totalEgp: number; payments: number; bookings: number | null };
type Range = { from: string; to: string };
type Rounds = { halfMonth: boolean; splitDay: number; current: Range & { label: string }; presets: Record<Exclude<Period, 'all'>, Range> };
// The figures of the list asked for, every filter applied (api/routes/admin/stafflists.js weights=1): what it holds, what of it was accepted, what waits, the bookings.
type PeriodTotals = { collectedEgp: number; payments: number; listed?: number; listedEgp?: number; pending?: number; pendingEgp?: number; bookings: number | null };
const PERIODS: [Period, string][] = [
  ['today', 'النهارده'], ['yesterday', 'امبارح'], ['week', 'الأسبوع'], ['round', 'الروند ده'], ['prevRound', 'الروند السابق'], ['prevPrevRound', 'الروند قبل السابق'], ['nextRound', 'الروند الجاي'],
  ['month', 'الشهر ده'], ['prevMonth', 'الشهر السابق'], ['prevPrevMonth', 'الشهر قبل السابق'], ['nextMonth', 'الشهر الجاي'], ['all', 'الكل'],
];
/** «حجز واحد» / «حجزين» / «1.5 حجز» / «3 حجوزات»: what a client counts as. */
export const bookingWeightLabel = (weight: number): string => {
  if (weight === 1) return 'حجز واحد';
  if (weight === 2) return 'حجزين';
  const text = Number(weight).toLocaleString('ar-EG-u-nu-latn');
  return `${text} ${weight >= 3 && weight <= 10 && Number.isInteger(weight) ? 'حجوزات' : 'حجز'}`;
};
type Figures = { today: number; week: number; month: number; pendingCount: number; pendingSum: number };
const PAGE_SIZE = 100;
type MyRequest = {
  id: string; status: string; name: string; phone: string | null; amount: number; currency: string;
  reviewNote: string | null; reviewedByName: string | null; createdAt: string;
  payment: { courseId: string | null; bundleId: string | null; paymentMethod: string | null };
};

const STATUS = {
  paid: { label: 'مؤكدة', tone: 'bg-emerald-100 text-emerald-700', icon: CheckCircle2 },
  pending: { label: 'بانتظار المسئول', tone: 'bg-amber-100 text-amber-700', icon: Clock },
  failed: { label: 'مرفوضة', tone: 'bg-red-100 text-red-700', icon: XCircle },
  refunded: { label: 'اتردت', tone: 'bg-gray-100 text-gray-600', icon: RotateCcw },
} as const;
const statusOf = (payment: PaymentHistoryEntry) => (payment.status && payment.status in STATUS ? payment.status : 'paid') as keyof typeof STATUS;
const REQUEST_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'مستني المسئول', tone: 'bg-amber-100 text-amber-700' },
  approved: { label: 'اتعتمد واتضاف', tone: 'bg-emerald-100 text-emerald-700' },
  rejected: { label: 'اترفض', tone: 'bg-red-100 text-red-700' },
};
const egp = (value: number) => `${Math.round(value).toLocaleString('ar-EG-u-nu-latn')} ج.م`;
const inCurrency = (value: number, currency?: string) => `${Number(value || 0).toLocaleString('ar-EG-u-nu-latn')} ${!currency || currency === 'EGP' ? 'ج.م' : currency}`;
const PAYMENT_KIND: Record<string, string> = {
  course: 'كورس', certificate: 'شهادة', consultation: 'استشارة', book: 'كتاب', carneh: 'كارنيه', other: 'أخرى',
};

/**
 * مدفوعاتي — for the people who take the money: sales, collection and the
 * Daqqi desk. «غير شكل صفحه المدفوعات تكون متوافقه مع شغلهم بتصميم مختلف عن
 * المدفوعات بتاعت الحسابات».
 *
 * They were shown the accounts screen: transfers to add, orders to link,
 * approval buttons nobody at the desk may press, and every row titled with a
 * payment type — a track's payment read «course». Here it is their own day:
 * what came in from their clients, what is waiting for the manager (their new
 * customers included, which do not exist until approved), and their clients'
 * refunds, in the same cards. The administration, the accountant and the
 * online manager keep the accounts screen (OrdersTab).
 */
export default function StaffPaymentsTab({ notify, canReview, canSeeRefunds, isSeller = false }: {
  notify: Notify;
  /** A sales job: the page is only what they recorded themselves (api/lib/sellerPayments.js), so «اللي سجلتها أنا» is the whole page and is not offered. */
  isSeller?: boolean;
  /** Holds manage_financial (the Daqqi manager): the review queue sits on top. */
  canReview: boolean;
  canSeeRefunds: boolean;
}) {
  const { courses, bundles } = useStaticData();
  const [section, setSection] = useState<Section>('payments');
  const [period, setPeriod] = useState<Period>('round');
  const [rounds, setRounds] = useState<Rounds | null>(null);
  const [periodTotals, setPeriodTotals] = useState<PeriodTotals | null>(null);
  const [status, setStatus] = useState<'all' | keyof typeof STATUS>('all');
  const [kind, setKind] = useState<'all' | PaymentKind>('all');
  const [closings, setClosings] = useState<Closing[] | null>(null);
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [requests, setRequests] = useState<MyRequest[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [paymentFigures, setPaymentFigures] = useState<Figures>({ today: 0, week: 0, month: 0, pendingCount: 0, pendingSum: 0 });
  const [pendingRows, setPendingRows] = useState<Row[]>([]);
  // Bumped after a write anywhere (lib/crmChanged.ts): the page asks the server again.
  const [version, setVersion] = useState(0);

  const loadRequests = useCallback(() => {
    mysqlAdmin.adminGet<MyRequest[]>('/staff/subscriber-requests')
      .then(list => setRequests(Array.isArray(list) ? list : []))
      .catch(() => setRequests([]));
  }, []);
  useEffect(loadRequests, [loadRequests, version]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(() => setVersion(n => n + 1), 300); };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  // A payment's item by its own key — a track is the track, not «course».
  const titleOf = useCallback((payment: PaymentHistoryEntry) => {
    const key = itemKeyOf(payment);
    if (key.startsWith('bundle:')) return bundles.find(b => `bundle:${b.id}` === key)?.title || payment.itemTitle || 'مسار';
    if (key) return courses.find(c => c.id === key)?.title || payment.itemTitle || 'كورس';
    return payment.itemTitle || PAYMENT_KIND[String(payment.paymentType || 'other')] || 'دفعة';
  }, [courses, bundles]);

  // The period, the status, «mine» and the search are asked of the database, which hands back a page at a time:
  // the page used to be built out of every client's payment history, downloaded at sign-in.
  const query = useMemo(() => {
    const params = new URLSearchParams();
    // The days of every period are the server's (the round's split is the owner's, per rep and month — lib/myRounds.js).
    if (period !== 'all' && rounds) { params.set('from', rounds.presets[period].from); params.set('to', rounds.presets[period].to); }
    params.set('weights', '1');
    if (status !== 'all') params.set('status', status);
    if (kind !== 'all') params.set('kind', kind);
    if (mineOnly) params.set('mine', '1');
    if (search) params.set('q', search);
    return params.toString();
  }, [period, status, kind, mineOnly, search, rounds]);

  const ticket = useRef(0);
  // The same filters read again (after a save) keep as many rows as were on screen (lib/refetchShown.ts).
  const shownRef = useRef(0);
  shownRef.current = rows.length;
  const lastQuery = useRef('');
  // The rounds' days come first: the list below is asked for the days of the chosen period.
  useEffect(() => {
    let cancelled = false;
    // closings=1 brings the rounds' days with the closing of this round (or month) and the two before.
    mysqlAdmin.adminGet<{ rounds?: Rounds; closings?: Closing[] }>('/staff/payments?closings=1&limit=1')
      .then(answer => { if (cancelled) return; if (answer.rounds) setRounds(answer.rounds); setClosings(answer.closings || null); })
      .catch(() => { /* the page falls back to every period, without days */ });
    return () => { cancelled = true; };
  }, [version]);

  useEffect(() => {
    if (!rounds && period !== 'all') return;
    const mine = ++ticket.current;
    setLoading(true);
    const same = lastQuery.current === query;
    lastQuery.current = query;
    refetchShown(async (offset, limit) => {
      const page = await mysqlAdmin.adminGet<{ rows: Row[]; total: number; totals?: PeriodTotals }>(`/staff/payments?${query}&limit=${limit}${offset ? `&offset=${offset}` : ''}`);
      if (!offset) setPeriodTotals(page.totals || null);
      return { rows: page.rows || [], total: page.total || 0 };
    }, same ? shownRef.current : PAGE_SIZE, PAGE_SIZE)
      .then(answer => { if (mine === ticket.current) { setRows(answer.rows); setTotal(answer.total); } })
      .catch(error => { if (mine === ticket.current) { setRows([]); setTotal(0); notify('error', error instanceof Error ? error.message : 'تعذر تحميل المدفوعات'); } })
      .finally(() => { if (mine === ticket.current) setLoading(false); });
  }, [query, version, notify, rounds, period]);

  const loadMore = () => {
    const mine = ticket.current;
    setLoading(true);
    mysqlAdmin.adminGet<{ rows: Row[] }>(`/staff/payments?${query}&limit=${PAGE_SIZE}&offset=${rows.length}`)
      .then(answer => { if (mine === ticket.current) setRows(current => [...current, ...(answer.rows || [])]); })
      .catch(error => notify('error', error instanceof Error ? error.message : 'تعذر تحميل المزيد'))
      .finally(() => setLoading(false));
  };

  // The headline figures never follow the filters.
  useEffect(() => {
    let cancelled = false;
    mysqlAdmin.adminGet<{ summary?: Figures }>('/staff/payments?summary=1&limit=1')
      .then(answer => { if (!cancelled && answer.summary) setPaymentFigures(answer.summary); })
      .catch(() => { /* the cards stay as they were */ });
    return () => { cancelled = true; };
  }, [version]);
  useEffect(() => {
    if (section !== 'review') return undefined;
    let cancelled = false;
    mysqlAdmin.adminGet<{ rows: Row[] }>('/staff/payments?status=pending&limit=100')
      .then(answer => { if (!cancelled) setPendingRows(answer.rows || []); })
      .catch(() => { if (!cancelled) setPendingRows([]); });
    return () => { cancelled = true; };
  }, [section, version]);

  // A new customer's booking waits as a request, not as a payment: the count and the sum take both.
  const totals = useMemo(() => {
    const waiting = requests.filter(r => r.status === 'pending');
    return {
      ...paymentFigures,
      pendingCount: paymentFigures.pendingCount + waiting.length,
      pendingSum: paymentFigures.pendingSum + waiting.reduce((sum, r) => sum + toEgp(r.amount, r.currency), 0),
    };
  }, [paymentFigures, requests]);

  // Looks the person's own clients up on the server while the refund form is searched.
  const lookupClients = useCallback(
    (term: string) => mysqlAdmin.adminGet<SubscriberItem[]>(`/staff/subscribers?limit=50&q=${encodeURIComponent(term)}`)
      .then(list => (Array.isArray(list) ? list : [])),
    [],
  );

  // The seller's target, from the one source the bonus and «إحصائياتي» read (api/lib/myTarget.js): the period running now.
  const { target } = useMyTarget();
  const targetNow = target && target.hasTarget ? target.current : null;
  const targetUnit = target && target.hasTarget ? target.unit : 'bookings';
  const periodLabel = period === 'all' ? 'كل الفترات' : PERIODS.find(([key]) => key === period)?.[1] || '';
  const shownRange = period !== 'all' && rounds ? rounds.presets[period] : null;
  const filtersOn = status !== 'all' || mineOnly || !!search;

  const tabs: { key: Section; label: string; icon: typeof Wallet; badge?: number }[] = [
    { key: 'payments', label: 'الدفعات', icon: ReceiptText },
    { key: 'review', label: 'بانتظار المسئول', icon: Hourglass, badge: totals.pendingCount },
    ...(canSeeRefunds ? [{ key: 'refunds' as const, label: 'الاستردادات', icon: RotateCcw }] : []),
  ];

  // «محتاجين اعاده تصميم للصفحه» (10 Dec 2026, the owner): the house style of the other staff pages — white cards on the grey page, one accent — the figures that
  // never move on top (today, the month, what waits, the target), then the filters, the figures of exactly what the filters show, and one table.
  return (
    <div className="space-y-4" dir="rtl">
      {canReview && <CollectionBookingsReview notify={notify} />}

      <header className="flex flex-wrap items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-teal-600 text-white shadow-sm"><Wallet size={20} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-black text-gray-900">مدفوعاتي</h2>
          <p className="text-xs text-gray-500">{isSeller ? 'الدفعات اللي إنت سجلتها بنفسك بس — هي اللي بتتحسب في التارجيت.' : 'فلوس عملائك — اللي اتأكدت، واللي مستنية المسئول، والاستردادات.'}</p>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="summary-cards">
        {[
          { label: 'النهارده', value: egp(totals.today), hint: 'اللي اتقبل', tone: 'text-teal-700' },
          { label: 'الشهر ده', value: egp(totals.month), hint: `الأسبوع: ${egp(totals.week)}`, tone: 'text-teal-700' },
          { label: 'مستني المسئول', value: egp(totals.pendingSum), hint: `${totals.pendingCount.toLocaleString('ar-EG-u-nu-latn')} دفعة — مش محسوبة لسه`, tone: 'text-amber-700' },
        ].map(card => (
          <div key={card.label} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-bold text-gray-500">{card.label}</div>
            <div className={`mt-1 text-lg font-black tabular-nums ${card.tone}`}>{card.value}</div>
            <div className="mt-0.5 text-[11px] text-gray-400">{card.hint}</div>
          </div>
        ))}
        <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm" data-testid="target-card">
          <div className="flex items-center gap-1.5 text-xs font-bold text-gray-500"><Target size={13} className="text-indigo-600" /> التارجيت{targetNow ? ` · ${targetNow.label}` : ''}</div>
          {targetNow ? (
            <>
              <div className="mt-1 text-lg font-black tabular-nums text-indigo-700">
                {targetNow.achieved.toLocaleString('ar-EG-u-nu-latn')} / {targetNow.target.toLocaleString('ar-EG-u-nu-latn')} {targetUnit === 'egp' ? 'ج.م' : 'حجز'}
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.min(100, targetNow.pct ?? 0)}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-gray-400">{targetNow.pct ?? 0}% · فاضل {targetNow.remaining.toLocaleString('ar-EG-u-nu-latn')}</div>
            </>
          ) : <div className="mt-1 text-sm text-gray-400">مفيش تارجيت متحدد ليك</div>}
        </div>
      </section>

      <nav className="flex flex-wrap gap-1 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-sm">
        {tabs.map(({ key, label, icon: Icon, badge }) => (
          <button key={key} type="button" onClick={() => setSection(key)}
            className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition ${
              section === key ? 'bg-teal-600 text-white shadow-sm shadow-teal-200' : 'text-gray-600 hover:bg-gray-100'}`}>
            <Icon size={15} /> {label}
            {!!badge && <span className={`rounded-full px-1.5 text-[10px] leading-4 ${section === key ? 'bg-white text-teal-700' : 'bg-amber-500 text-white'}`}>{badge}</span>}
          </button>
        ))}
      </nav>

      {section === 'payments' && (
        <div className="space-y-3">
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 text-xs font-bold" data-testid="period-filter">
              {PERIODS.map(([key, label]) => (
                <button key={key} type="button" onClick={() => setPeriod(key)} aria-pressed={period === key}
                  className={`rounded-lg px-3 py-1.5 transition ${period === key ? 'bg-teal-600 text-white shadow-sm' : 'text-gray-600 hover:bg-white'}`}>{label}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Filter size={14} className="text-gray-400" />
              <select value={status} onChange={e => setStatus(e.target.value as typeof status)} data-testid="status-filter" className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold">
                <option value="all">كل الحالات</option>
                {(Object.keys(STATUS) as (keyof typeof STATUS)[]).map(key => <option key={key} value={key}>{STATUS[key].label}</option>)}
              </select>
              <select value={kind} onChange={e => setKind(e.target.value as typeof kind)} data-testid="kind-filter" aria-label="نوع الدفعة" className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold">
                <option value="all">كل الأنواع</option>
                {PAYMENT_KINDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              {!isSeller && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-gray-600">
                  <input type="checkbox" checked={mineOnly} onChange={e => setMineOnly(e.target.checked)} className="accent-teal-600" /> اللي سجلتها أنا
                </label>
              )}
              <div className="relative min-w-[200px] flex-1">
                <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} placeholder="دوّر باسم العميل أو الكود أو رقم العملية" data-testid="search-filter"
                  className="w-full rounded-xl border border-gray-200 py-1.5 pl-3 pr-8 text-xs" />
              </div>
              {filtersOn && (
                <button type="button" onClick={() => { setStatus('all'); setKind('all'); setMineOnly(false); setTyped(''); setSearch(''); }} className="rounded-xl px-2.5 py-1.5 text-xs font-bold text-teal-700 hover:bg-teal-50">مسح الفلاتر</button>
              )}
            </div>
            {rounds && (
              <div className="text-[11px] font-bold text-gray-500" data-testid="round-days">
                {rounds.halfMonth ? `الروند الحالي: من ${rounds.current.from} إلى ${rounds.current.to}` : `الشهر الحالي: من ${rounds.current.from} إلى ${rounds.current.to}`}
                {shownRange && period !== 'round' && ` · المعروض: من ${shownRange.from} إلى ${shownRange.to}`}
              </div>
            )}
          </div>

          {/* The figures of exactly what the filters show: they move with every filter (the cards above do not). */}
          {closings && closings.length > 0 && (
            <div data-testid="closings" className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
              <p className="mb-2 text-sm font-extrabold text-gray-800">{closings[0].unit === 'round' ? 'تقفيلة الروندات' : 'تقفيلة الشهور'}</p>
              <div className="grid gap-2 md:grid-cols-3">
                {closings.map(closing => {
                  const title = closing.unit === 'round'
                    ? { current: 'الروند ده', prev: 'الروند السابق', prevPrev: 'الروند قبل السابق' }[closing.key]
                    : { current: 'الشهر ده', prev: 'الشهر السابق', prevPrev: 'الشهر قبل السابق' }[closing.key];
                  return (
                    <div key={closing.key} className={`rounded-xl border p-3 ${closing.key === 'current' ? 'border-teal-300 bg-teal-50/60' : 'border-gray-200 bg-gray-50/60'}`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-extrabold text-gray-800">{title}</span>
                        <span className="text-[10px] tabular-nums text-gray-500">{closing.from} ← {closing.to}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                        <span className="text-base font-black tabular-nums text-gray-900">{egp(closing.totalEgp)}</span>
                        {closing.bookings != null && <span className="text-xs font-bold text-violet-700">{bookingWeightLabel(closing.bookings)}</span>}
                        <span className="text-[11px] text-gray-500">{closing.payments.toLocaleString('ar-EG-u-nu-latn')} دفعة</span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {PAYMENT_KINDS.filter(([key]) => closing.byKind[key]).map(([key]) => (
                          <button key={key} type="button" onClick={() => { setKind(key); setPeriod(closing.unit === 'round' ? ({ current: 'round', prev: 'prevRound', prevPrev: 'prevPrevRound' } as const)[closing.key] : ({ current: 'month', prev: 'prevMonth', prevPrev: 'prevPrevMonth' } as const)[closing.key]); }}
                            title="اعرض الدفعات دي" className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-[10px] font-bold text-gray-700 hover:border-teal-300">
                            {PAYMENT_KIND_LABEL[key]} {closing.byKind[key].n.toLocaleString('ar-EG-u-nu-latn')} · {egp(closing.byKind[key].egp)}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div data-testid="period-totals" className="grid grid-cols-2 gap-2 rounded-2xl border border-teal-200 bg-teal-50 p-3 sm:grid-cols-4">
            {[
              [`المعروض · ${periodLabel}`, `${(periodTotals?.listed ?? total).toLocaleString('ar-EG-u-nu-latn')} دفعة`],
              ['اتقبل (محسوب)', egp(periodTotals?.collectedEgp ?? 0)],
              ['مستني المسئول', `${(periodTotals?.pending ?? 0).toLocaleString('ar-EG-u-nu-latn')} · ${egp(periodTotals?.pendingEgp ?? 0)}`],
              ['الحجوزات', periodTotals?.bookings == null ? '—' : Number(periodTotals.bookings).toLocaleString('ar-EG-u-nu-latn')],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-white/70 px-3 py-2">
                <div className="text-[11px] font-bold text-teal-800/80">{label}</div>
                <div className="text-sm font-black tabular-nums text-teal-900">{value}</div>
              </div>
            ))}
            <p className="col-span-full text-[11px] font-bold text-teal-700">بيتحسب بس اللي اتقبل — الدفعة اللي لسه ما اتقبلتش أو اترفضت مش داخلة في الفلوس ولا في الحجوزات.</p>
          </div>

          {rows.length === 0 ? (
            <div className="rounded-2xl border border-gray-200 bg-white py-14 text-center text-sm text-gray-400">
              <CreditCard size={32} className="mx-auto mb-2 text-gray-300" /> {loading ? 'بنحمّل الدفعات…' : 'مفيش دفعات بالفلاتر دي.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full min-w-[720px] text-right text-sm" data-testid="payments-table">
                <thead className="bg-gray-50 text-[11px] font-bold text-gray-500">
                  <tr>
                    <th className="px-3 py-2.5">التاريخ</th>
                    <th className="px-3 py-2.5">العميل</th>
                    <th className="px-3 py-2.5">البند</th>
                    <th className="px-3 py-2.5">المبلغ</th>
                    <th className="px-3 py-2.5">طريقة الدفع</th>
                    <th className="px-3 py-2.5">الحالة</th>
                    <th className="px-3 py-2.5">الحجز</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rows.map(row => {
                    const badge = STATUS[statusOf(row)];
                    const Icon = badge.icon;
                    return (
                      <tr key={row.id} className="hover:bg-gray-50/70">
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-gray-600">{cairoDay(row.at) || '—'}</td>
                        <td className="px-3 py-2.5">
                          <div><ClientNameLink id={row.clientId} code={row.clientCode} name={row.clientName} /></div>
                          {row.clientCode && <div className="text-[10px] text-gray-400">{row.clientCode}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-gray-700">
                          {titleOf(row)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-black tabular-nums text-gray-900">{inCurrency(row.amount, row.currency)}<div><PaymentKindBadge kind={row.kind} /></div></td>
                        <td className="px-3 py-2.5 text-xs text-gray-500">
                          {paymentMethodLabel(row.paymentMethod) || '—'}
                          {row.transactionId ? <div className="text-[10px] text-gray-400">#{row.transactionId}</div> : null}
                          {(row.senderName || row.fromAccountNumber) ? <div className="text-[10px] text-gray-400">المحوّل: {[row.senderName, row.fromAccountNumber].filter(Boolean).join(" · ")}</div> : null}
                          {!isSeller && row.staffName ? <div className="text-[10px] text-gray-400">سجّلها {row.staffName}</div> : null}
                        </td>
                        <td className="px-3 py-2.5"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.tone}`}><Icon size={11} /> {badge.label}</span></td>
                        <td className="px-3 py-2.5">
                          {typeof row.bookingWeight === 'number'
                            ? <span data-testid="booking-weight" className="rounded-full bg-violet-50 px-1.5 text-[10px] font-bold text-violet-700">{bookingWeightLabel(row.bookingWeight)}</span>
                            : <span className="text-[10px] text-gray-300">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {rows.length < total && (
            <button type="button" onClick={loadMore} disabled={loading}
              className="w-full rounded-2xl border border-gray-200 bg-white py-2.5 text-xs font-bold text-teal-700 shadow-sm hover:bg-gray-50 disabled:opacity-60">
              {loading ? 'بنحمّل…' : `عرض المزيد (${rows.length} من ${total})`}
            </button>
          )}
        </div>
      )}

      {section === 'review' && (
        <div className="space-y-3">
          <p className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            أي حجز من هنا مبيتحسبش ولا بيفتح كورس لحد ما المسئول يتأكد من التحويل ويربطه ويعتمده — والعميل الجديد مبيتضافش قبلها.
          </p>
          {requests.length === 0 && pendingRows.length === 0 ? (
            <div className="rounded-2xl border border-gray-200 bg-white py-12 text-center text-sm text-gray-400">مفيش حاجة مستنية المسئول 👌</div>
          ) : (
            <div className="grid gap-2 md:grid-cols-2">
              {requests.map(request => {
                const badge = REQUEST_STATUS[request.status] || REQUEST_STATUS.pending;
                const item = request.payment.bundleId
                  ? bundles.find(b => b.id === request.payment.bundleId)?.title
                  : courses.find(c => c.id === request.payment.courseId)?.title;
                return (
                  <div key={request.id} className="rounded-2xl border border-violet-100 bg-white p-4 shadow-sm">
                    <div className="flex items-start gap-2">
                      <UserPlus size={16} className="mt-0.5 text-violet-600" />
                      <div className="min-w-0 flex-1">
                        <div className="font-extrabold text-gray-900">{request.name}</div>
                        <div className="text-[11px] text-gray-500">{item || '—'} · {paymentMethodLabel(request.payment.paymentMethod) || '—'} · {cairoDay(request.createdAt)}</div>
                      </div>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.tone}`}>{badge.label}</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">عميل جديد</span>
                      <span className="text-base font-black text-gray-900">{inCurrency(request.amount, request.currency)}</span>
                    </div>
                    {request.status !== 'pending' && (request.reviewNote || request.reviewedByName) && (
                      <p className="mt-1 text-[11px] text-gray-500">الرد: {[request.reviewedByName, request.reviewNote].filter(Boolean).join(' — ')}</p>
                    )}
                  </div>
                );
              })}
              {pendingRows.map(row => (
                <div key={row.id} className="rounded-2xl border border-amber-100 bg-white p-4 shadow-sm">
                  <div className="flex items-start gap-2">
                    <Clock size={16} className="mt-0.5 text-amber-600" />
                    <div className="min-w-0 flex-1">
                      <div><ClientNameLink id={row.clientId} code={row.clientCode} name={row.clientName} className="font-extrabold text-gray-900" /></div>
                      <div className="text-[11px] text-gray-500">{titleOf(row)} · {paymentMethodLabel(row.paymentMethod) || '—'} · {cairoDay(row.at)}</div>
                    </div>
                    <span className="text-base font-black text-gray-900">{inCurrency(row.amount, row.currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'refunds' && canSeeRefunds && <StaffRefundsSection lookup={lookupClients} notify={notify} />}
    </div>
  );
}
