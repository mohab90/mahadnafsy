import React, { useContext, useState, useEffect } from 'react';
import {
  CalendarDays, CheckCircle, CheckCircle2, Clock, Pencil, Receipt, Search, Wallet, XCircle,
} from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { TransferProofLink } from '../../../../components/TransferProofLink';
import type { PaymentHistoryEntry, PaymentItemType, Currency, SubscriberItem } from '../../../../types';
import { paymentOrigin, PAYMENT_ORIGIN, PAYMENT_ORIGIN_CLASS } from '../../../../lib/paymentOrigin';
import { cairoDay } from '../../../../../shared/cairoDate';
import { CrmDataContext, StaticDataContext, useStaticData } from '../../../../context/siteDataSlices';
import { PaymentCorrectionModal } from '../../../../components/PaymentCorrectionModal';
import { correctsPayment } from '../../../../lib/paymentCorrectors';
import { usePaymentBoxes } from '../../../../lib/paymentMethods';
import { paymentMethodLabel } from '../../../../../shared/paymentMethods';
import { ClientNameLink } from '../../../../components/ClientNameLink';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type ReviewPayment = PaymentHistoryEntry & {
  subscriberName: string;
  subscriberCode: string;
  subscriberId: string;
  subscriberPhone?: string;
  subscriberEmail?: string;
  /** The Dokki books' check against the receipts (POST /admin/payments/:id/branch-review). */
  branchReviewedAt?: string;
  branchReviewedBy?: string;
  branchReviewNote?: string;
  branchNotedBy?: string;
  /** Where the money was taken (DAQQI …): the Dokki manager corrects its own box's receipts only. */
  branch?: string;
};

type ReviewSummary = { pendingCount: number; todayCount: number; pendingByCurrency: Record<string, number> };
const NO_SUMMARY: ReviewSummary = { pendingCount: 0, todayCount: 0, pendingByCurrency: {} };

const paymentTypeLabels: Record<PaymentItemType, string> = {
  course: 'كورس', certificate: 'شهادة', consultation: 'استشارة',
  book: 'كتاب', carneh: 'كارنيه', other: 'أخرى',
};

interface Props {
  notify: NotifyFn;
  branchFilter?: string;
  /** The totals above the list (all of the branch's payments, whatever the month). The branch manager's screen leaves them out: its month is its own summary. */
  showFigures?: boolean;
  /** The data hooks; a test hands in ones that answer with known rows. */
  useReview?: typeof usePaymentReview;
  useBoxes?: typeof useReviewBoxes;
  reloadSubscribers: () => Promise<void>;
  actorEmail?: string | null;
  sarRate: number;
  usdRate: number;
}

export type ReviewFilters = { status: 'all' | 'pending' | 'paid' | 'failed'; type: string; search: string; dateFrom: string; dateTo: string; branchReview: '' | 'done' | 'waiting' };

/**
 * The payments to review (GET /admin/payments/review): the server filters, pages (200) and sums; `rows` can be edited in place after a confirm or a note.
 * `failed` is a refused or lost answer, which is not «no payments match».
 */
export function usePaymentReview(filters: ReviewFilters, branchFilter: string | undefined, deskMode: boolean) {
  const [rows, setRows] = useState<ReviewPayment[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [summary, setSummary] = useState<ReviewSummary>(NO_SUMMARY);
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const loadReview = async () => {
      setLoading(true); setFailed(false);
      try {
        const params = new URLSearchParams({ page: '1', limit: '200' });
        params.set('status', filters.status);
        if (filters.type) params.set('paymentType', filters.type);
        if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
        if (filters.dateTo) params.set('dateTo', filters.dateTo);
        if (filters.search.trim()) params.set('search', filters.search.trim());
        if (branchFilter) params.set('branch', branchFilter);
        if (deskMode) params.set('desk', '1');
        if (filters.branchReview) params.set('branchReview', filters.branchReview);
        const data = await mysqlAdmin.adminGet<{ total: number; summary?: ReviewSummary; rows: Array<Record<string, unknown>> }>(
          `/admin/payments/review?${params.toString()}`
        );
        if (cancelled) return;
        const rows = (data.rows || []).map((p) => ({
          id: String(p.id || ''),
          subscriberId: String(p.subscriberId || ''),
          subscriberName: String(p.subscriberName || ''),
          subscriberCode: String(p.subscriberClientCode || ''),
          subscriberPhone: String(p.subscriberPhone || ''),
          subscriberEmail: String(p.subscriberEmail || ''),
          amount: Number(p.amount) || 0,
          currency: String(p.currency || 'EGP') as Currency,
          paymentType: String(p.paymentType || 'other') as PaymentItemType,
          paymentMethod: p.paymentMethod ? String(p.paymentMethod) : undefined,
          transactionId: p.transactionId ? String(p.transactionId) : undefined,
          isInstallment: Boolean(p.isInstallment),
          note: p.note ? String(p.note) : undefined,
          at: String(p.at || ''),
          status: String(p.status || 'paid') as 'pending' | 'paid' | 'failed',
          staffId: p.staffId ? String(p.staffId) : undefined,
          staffName: p.staffName ? String(p.staffName) : undefined,
          fromAccountNumber: p.fromAccountNumber ? String(p.fromAccountNumber) : undefined,
          senderName: p.senderName ? String(p.senderName) : undefined,
          proofUrl: p.proofUrl ? String(p.proofUrl) : undefined,
          source: p.source ? String(p.source) : undefined,
          itemTitle: String(p.itemTitle || p.courseTitleAr || p.courseTitle || ''),
          branchReviewedAt: p.branchReviewedAt ? String(p.branchReviewedAt) : undefined,
          branchReviewedBy: p.branchReviewedBy ? String(p.branchReviewedBy) : undefined,
          branchReviewNote: p.branchReviewNote ? String(p.branchReviewNote) : undefined,
          branchNotedBy: p.branchNotedBy ? String(p.branchNotedBy) : undefined,
          courseId: p.courseId ? String(p.courseId) : undefined,
          bundleId: p.bundleId ? String(p.bundleId) : undefined,
          branch: p.branch ? String(p.branch) : undefined,
        } as ReviewPayment));
        setRows(rows);
        setSummary(data.summary || NO_SUMMARY);
        setTotal(Number(data.total) || rows.length);
      } catch {
        if (!cancelled) { setRows([]); setTotal(0); setSummary(NO_SUMMARY); setFailed(true); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const t = window.setTimeout(loadReview, filters.search.trim() ? 350 : 0);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [filters.status, filters.type, filters.dateFrom, filters.dateTo, filters.search, branchFilter, deskMode, filters.branchReview, reloads]);
  return { rows, setRows, total, summary, loading, failed, reload: () => setReloads(count => count + 1) };
}

/** The boxes a payment can be settled into: what الإعدادات lists, plus every box with money against it. */
export function useReviewBoxes() {
  const { content } = useStaticData();
  return usePaymentBoxes(content['finance.payment_methods']);
}

export function PaymentReviewPanel({ notify, branchFilter, reloadSubscribers, actorEmail, sarRate, usdRate, useReview = usePaymentReview, useBoxes = useReviewBoxes, showFigures = true }: Props) {
  const toEGP = (amt: number, cur: string) => cur === 'EGP' ? amt : cur === 'SAR' ? amt * sarRate : amt * usdRate;

  const [reviewStatusFilter, setReviewStatusFilter] = useState<'all' | 'pending' | 'paid' | 'failed'>('all');
  const [reviewTypeFilter, setReviewTypeFilter] = useState('');
  const [reviewSearch, setReviewSearch] = useState('');
  const [reviewDateFrom, setReviewDateFrom] = useState('');
  const [reviewDateTo, setReviewDateTo] = useState('');
  const [reviewActionLoading, setReviewActionLoading] = useState('');
  // 19 Nov 2026: the Dokki books review only the Dokki cash box and the Dokki visa, confirm each against the receipts or note it; the accountant's
  // review shows what the branch confirmed.
  const deskMode = branchFilter === 'daqqi';
  const [branchReviewFilter, setBranchReviewFilter] = useState<'' | 'done' | 'waiting'>('');
  const [noteDraft, setNoteDraft] = useState<{ id: string; text: string } | null>(null);
  // Method chosen at the moment of confirming, for rows stored without one.
  const [approveMethod, setApproveMethod] = useState<Record<string, string>>({});
  const paymentBoxes = useBoxes();
  // «الايصالات بتاعت الخزنة الدقى … لو فى كورس مرفوع مكان كورس او قيمة الفلوس هاتتعدل» (3 Dec 2026): «تعديل» on a receipt, for who may correct it (lib/paymentCorrectors.ts).
  // Read without the throwing hooks: the panel is also drawn on its own (tests, a screen outside the provider), and then nobody corrects from it.
  const staticData = useContext(StaticDataContext);
  const currentStaff = useContext(CrmDataContext)?.currentStaff;
  const courses = staticData?.courses || [];
  const bundles = staticData?.bundles || [];
  const isAdmin = Boolean(staticData?.isAdmin);
  const [correcting, setCorrecting] = useState<{ payment: ReviewPayment; mode: 'edit' | 'void' } | null>(null);
  const { rows: serverReviewRows, setRows: setServerReviewRows, total: reviewTotal, summary, loading: reviewLoading, failed, reload } = useReview(
    { status: reviewStatusFilter, type: reviewTypeFilter, search: reviewSearch, dateFrom: reviewDateFrom, dateTo: reviewDateTo, branchReview: branchReviewFilter }, branchFilter, deskMode);


  // The server filters and pages (GET /admin/payments/review); the clients' own payment lists, held for the first 500 clients, are no longer a fallback for it.
  const allReview: ReviewPayment[] = serverReviewRows;
  const filtered = allReview;

  // From the server over every matching row, not from the page held here.
  const pendingAmt = Object.entries(summary.pendingByCurrency).reduce((s, [cur, amt]) => s + toEGP(amt, cur), 0);

  const branchReview = async (p: ReviewPayment, action: 'confirm' | 'note', note = '') => {
    setReviewActionLoading(p.id);
    try {
      const saved = await mysqlAdmin.adminPost<{ branchReviewedAt?: string; branchReviewedBy?: string; branchReviewNote?: string; branchNotedBy?: string }>(
        `/admin/payments/${encodeURIComponent(p.id)}/branch-review`, { action, note });
      setServerReviewRows(rows => rows.map(row => row.id === p.id ? {
        ...row, branchReviewedAt: saved.branchReviewedAt || undefined, branchReviewedBy: saved.branchReviewedBy || undefined,
        branchReviewNote: saved.branchReviewNote || undefined, branchNotedBy: saved.branchNotedBy || undefined,
      } : row));
      setNoteDraft(null);
      notify('success', action === 'confirm' ? 'اتأكدت الدفعة على الإيصالات ✅' : 'اتحفظت الملاحظة');
    } catch (e: unknown) { notify('error', (e as Error).message || 'خطأ'); }
    finally { setReviewActionLoading(''); }
  };

  const handleAction = async (p: ReviewPayment, newStatus: 'paid' | 'failed') => {
    setReviewActionLoading(p.id);
    try {
      await mysqlAdmin.adminPatch(`/admin/payments/${encodeURIComponent(p.id)}/status`, {
        status: newStatus,
        actor: actorEmail || 'admin',
        // Only sent when the row has none; the API keeps the stored one otherwise.
        ...(newStatus === 'paid' && approveMethod[p.id] ? { paymentMethod: approveMethod[p.id] } : {}),
      });
      await reloadSubscribers();
      setServerReviewRows(rows => rows.map(row => row.id === p.id ? { ...row, status: newStatus } : row));
      notify('success', newStatus === 'paid' ? 'تم تأكيد الدفعة ✅' : 'تم وضع علامة فشل على الدفعة');
    } catch (e: unknown) { notify('error', (e as Error).message || 'خطأ'); }
    finally { setReviewActionLoading(''); }
  };

  // This used to name the raw source — «موظف», «باي موب» — from a map of its
  // own, and drew nothing at all when the source was missing. The 105 rows on
  // production that predate the column therefore reviewed as a blank cell, and
  // an approved customer receipt did too, since manual_transfer was not in the
  // map. The question a reviewer is actually asking is whether anyone watched
  // the money arrive, so the shared reading answers that instead.
  const sourceBadgeEl = (src?: string, method?: string) => {
    const origin = paymentOrigin({ source: src, paymentMethod: method });
    return (
      <span
        title={PAYMENT_ORIGIN[origin].hint}
        className={`inline-flex px-1.5 py-0.5 rounded-full border text-[11px] font-bold whitespace-nowrap ${PAYMENT_ORIGIN_CLASS[origin]}`}
      >
        {PAYMENT_ORIGIN[origin].label}
      </span>
    );
  };

  const statusBadgeEl = (st?: string) => {
    if (!st || st === 'paid') return <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700"><CheckCircle2 size={10} />مدفوع</span>;
    if (st === 'pending') return <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700"><Clock size={10} />معلق</span>;
    return <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700"><XCircle size={10} />فشل</span>;
  };

  return (
    <div className="space-y-4">
      {/* KPI */}
      {showFigures && <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {([
          ['معلق الموافقة', summary.pendingCount, 'text-amber-700', 'bg-amber-50', 'border-amber-200', Clock],
          ['مبلغ معلق (ج.م)', Math.round(pendingAmt).toLocaleString('ar-EG-u-nu-latn'), 'text-amber-700', 'bg-amber-50', 'border-amber-200', Wallet],
          ['دفعات اليوم', summary.todayCount, 'text-primary-700', 'bg-primary-50', 'border-primary-200', CalendarDays],
          ['إجمالي الدفعات', reviewTotal || allReview.length, 'text-gray-700', 'bg-gray-50', 'border-gray-200', Receipt],
        ] as [string, string | number, string, string, string, React.ElementType][]).map(([lbl, val, txt, bg, br, Ic]) => (
          <article key={lbl} className={`${bg} border ${br} rounded-2xl p-4 flex items-center gap-3 shadow-sm`}>
            <div className={`w-9 h-9 rounded-xl ${bg} border ${br} flex items-center justify-center flex-shrink-0`}><Ic size={18} className={txt} /></div>
            <div><p className="text-xs text-gray-500">{lbl}</p><p className={`text-xl font-extrabold ${txt}`}>{val}</p></div>
          </article>
        ))}
      </div>}

      {/* Filters */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
        <div className="flex flex-wrap gap-3 items-end" dir="rtl">
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">الحالة</label>
            <select value={reviewStatusFilter} onChange={e => setReviewStatusFilter(e.target.value as typeof reviewStatusFilter)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50">
              <option value="all">الكل</option>
              <option value="pending">معلق</option>
              <option value="paid">مدفوع</option>
              <option value="failed">فشل</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">النوع</label>
            <select value={reviewTypeFilter} onChange={e => setReviewTypeFilter(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50">
              <option value="">كل الأنواع</option>
              {(Object.entries(paymentTypeLabels) as [string, string][]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">من تاريخ</label>
            <input type="date" value={reviewDateFrom} onChange={e => setReviewDateFrom(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">إلى تاريخ</label>
            <input type="date" value={reviewDateTo} onChange={e => setReviewDateTo(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">مراجعة الدقي</label>
            <select value={branchReviewFilter} onChange={e => setBranchReviewFilter(e.target.value as typeof branchReviewFilter)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50">
              <option value="">الكل</option>
              <option value="done">راجعها الدقي</option>
              <option value="waiting">لسه ماتراجعتش</option>
            </select>
          </div>
          <div className="flex flex-col gap-1 flex-1 min-w-[180px]">
            <label className="text-xs text-gray-500 font-medium">بحث</label>
            <div className="relative">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={reviewSearch} onChange={e => setReviewSearch(e.target.value)}
                placeholder="اسم العميل / الكود / الخدمة..."
                className="w-full border border-gray-200 rounded-lg pr-8 pl-3 py-1.5 text-sm bg-gray-50" />
            </div>
          </div>
          {(reviewStatusFilter !== 'all' || reviewTypeFilter || reviewDateFrom || reviewDateTo || reviewSearch || branchReviewFilter) && (
            <button onClick={() => { setReviewStatusFilter('all'); setReviewTypeFilter(''); setReviewDateFrom(''); setReviewDateTo(''); setReviewSearch(''); setBranchReviewFilter(''); }}
              className="px-3 py-1.5 rounded-xl text-sm font-bold bg-gray-100 text-gray-500 hover:bg-gray-200 transition self-end">مسح</button>
          )}
          <span className="text-xs text-gray-400 self-end pb-1.5">{reviewLoading ? 'تحميل...' : reviewTotal > filtered.length ? `معروض ${filtered.length} من ${reviewTotal} دفعة — ضيّق الفلتر` : `${reviewTotal} دفعة`}</span>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto shadow-sm">
        {reviewLoading ? (
          <div className="flex items-center justify-center py-16 text-gray-400">
            <span className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
          </div>
        ) : failed ? (
          <p role="alert" className="text-sm font-bold text-red-700 text-center py-10">تعذر تحميل الدفعات — غيّر الفلتر أو حدّث الصفحة وحاول تاني</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-10">لا توجد دفعات تطابق الفلتر</p>
        ) : (
          <table className="w-full text-sm min-w-[900px]" dir="rtl">
            <thead>
              <tr className="bg-gray-50 text-gray-500 text-xs border-b border-gray-100">
                <th className="px-4 py-3 text-right font-semibold">العميل</th>
                <th className="px-4 py-3 text-right font-semibold">الخدمة</th>
                <th className="px-4 py-3 text-right font-semibold">المبلغ</th>
                <th className="px-4 py-3 text-right font-semibold">الوسيلة / الحساب</th>
                <th className="px-4 py-3 text-right font-semibold">الموظف</th>
                <th className="px-4 py-3 text-right font-semibold">المصدر</th>
                <th className="px-4 py-3 text-right font-semibold">التاريخ</th>
                <th className="px-4 py-3 text-right font-semibold">الحالة</th>
                <th className="px-4 py-3 text-right font-semibold">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filtered.slice(0, 200).map(p => (
                <tr key={p.id} className="hover:bg-gray-50 transition">
                  <td className="px-4 py-3">
                    <div><ClientNameLink id={p.subscriberId} code={p.subscriberCode} name={p.subscriberName} className="font-medium text-gray-800 text-xs" /></div>
                    {p.subscriberCode && <div className="text-[11px] text-gray-400">{p.subscriberCode}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-xs text-gray-700">{p.itemTitle || (p.paymentType ? (paymentTypeLabels[p.paymentType as PaymentItemType] ?? 'دفعة') : 'دفعة')}</div>
                    {p.transactionId && <div className="text-[11px] text-gray-400 font-mono">#{p.transactionId}</div>}
                  </td>
                  <td className="px-4 py-3 font-mono font-bold text-gray-800 whitespace-nowrap">
                    {p.amount.toLocaleString('ar-EG-u-nu-latn')} <span className="text-xs font-normal text-gray-500">{p.currency}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-xs text-gray-700">{paymentMethodLabel(p.paymentMethod) || '—'}</div>
                    {/* What the accounts desk matches the payment to the money that arrived by. */}
                    {p.senderName && <div className="text-[11px] font-bold text-gray-600">المحوّل: {p.senderName}</div>}
                    {p.fromAccountNumber && <div className="text-[11px] text-gray-500 font-mono" dir="ltr">{p.fromAccountNumber}</div>}
                    {p.transactionId && <div className="text-[11px] text-gray-500 font-mono" dir="ltr">#{p.transactionId}</div>}
                    <TransferProofLink url={p.proofUrl} className="mt-0.5" />
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-600">{p.staffName || '—'}</td>
                  <td className="px-4 py-3">{sourceBadgeEl(p.source, p.paymentMethod)}</td>
                  <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{cairoDay(p.at)}</td>
                  <td className="px-4 py-3">
                    {statusBadgeEl(p.status)}
                    {p.branchReviewedAt && (
                      <div className="mt-1 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-700" title={cairoDay(p.branchReviewedAt)}>
                        <CheckCircle2 size={10} />راجعها الدقي{p.branchReviewedBy ? ` — ${p.branchReviewedBy}` : ''}
                      </div>
                    )}
                    {p.branchReviewNote && (
                      <div className="mt-1 max-w-[220px] text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                        📝 {p.branchReviewNote}{p.branchNotedBy ? <span className="text-amber-600"> — {p.branchNotedBy}</span> : null}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {deskMode && (
                      noteDraft?.id === p.id ? (
                        <div className="flex items-center gap-1.5">
                          <input autoFocus value={noteDraft.text} onChange={e => setNoteDraft({ id: p.id, text: e.target.value })}
                            placeholder="اكتب الملاحظة…" className="border border-gray-200 rounded-lg px-2 py-1 text-xs w-40" />
                          <button onClick={() => void branchReview(p, 'note', noteDraft.text)} disabled={reviewActionLoading === p.id || !noteDraft.text.trim()}
                            className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-800 hover:bg-amber-200 disabled:opacity-50">حفظ</button>
                          <button onClick={() => setNoteDraft(null)} className="px-2 py-1 rounded-lg text-xs text-gray-500 hover:bg-gray-100">إلغاء</button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {p.status === 'paid' && !p.branchReviewedAt && (
                            <button onClick={() => void branchReview(p, 'confirm')} disabled={reviewActionLoading === p.id}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition disabled:opacity-50">
                              <CheckCircle size={12} />تأكيد
                            </button>
                          )}
                          <button onClick={() => setNoteDraft({ id: p.id, text: p.branchReviewNote || '' })} disabled={reviewActionLoading === p.id}
                            className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition disabled:opacity-50">
                            ملاحظة
                          </button>
                          {p.status !== 'failed' && correctsPayment(isAdmin, currentStaff, p.branch) && (
                            <button onClick={() => setCorrecting({ payment: p, mode: 'edit' })} title="تغيير الكورس أو المبلغ أو بيانات الإيصال"
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition">
                              <Pencil size={12} />تعديل
                            </button>
                          )}
                          {/* «او حتي يكون في زرار حذف للإيصالات وهي ترفع تاني» (3 Dec 2026): مسح the receipt — its entry reversed — for the administration, as everywhere else (the server's requireMoneyDeleteRight). */}
                          {p.status !== 'failed' && isAdmin && (
                            <button onClick={() => setCorrecting({ payment: p, mode: 'void' })} title="مسح الإيصال عشان يترفع تاني صح (للإدارة)"
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition">
                              مسح
                            </button>
                          )}
                        </div>
                      )
                    )}
                    {!deskMode && (!p.status || p.status === 'pending') && (
                      <div className="flex items-center gap-1.5">
                        {/* Confirming is the moment the desk says the money arrived, and
                            the API will not settle one that cannot say how. Nothing can
                            edit a stored method, so it is asked for right here. */}
                        {!String(p.paymentMethod || '').trim() && (
                          <select
                            aria-label="طريقة الدفع"
                            value={approveMethod[p.id] || ''}
                            onChange={e => setApproveMethod(prev => ({ ...prev, [p.id]: e.target.value }))}
                            className={`text-[11px] rounded-lg px-1 py-1 border-2 font-bold ${approveMethod[p.id] ? 'border-gray-200 bg-white' : 'border-amber-400 bg-amber-50 text-amber-800'}`}
                          >
                            <option value="">طريقة الدفع…</option>
                            {paymentBoxes.map(m => <option key={m} value={m}>{m}</option>)}
                          </select>
                        )}
                        <button onClick={() => handleAction(p, 'paid')}
                          disabled={reviewActionLoading === p.id || (!String(p.paymentMethod || '').trim() && !approveMethod[p.id])}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition disabled:opacity-50 disabled:cursor-not-allowed">
                          {reviewActionLoading === p.id ? <span className="w-3 h-3 border-2 border-emerald-400/40 border-t-emerald-600 rounded-full animate-spin" /> : <CheckCircle size={12} />}
                          قبول
                        </button>
                        <button onClick={() => handleAction(p, 'failed')} disabled={reviewActionLoading === p.id}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-red-100 text-red-700 hover:bg-red-200 transition disabled:opacity-50">
                          <XCircle size={12} />رفض
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {correcting && (
        <PaymentCorrectionModal mode={correcting.mode}
          payment={{ id: correcting.payment.id, amount: correcting.payment.amount, currency: correcting.payment.currency, courseId: correcting.payment.courseId, bundleId: correcting.payment.bundleId,
            paymentMethod: correcting.payment.paymentMethod, branch: correcting.payment.branch, transactionId: correcting.payment.transactionId, note: correcting.payment.note, at: correcting.payment.at, clientName: correcting.payment.subscriberName }}
          courses={courses.map(course => ({ id: course.id, title: course.titleAr || course.title }))} bundles={bundles.map(bundle => ({ id: bundle.id, title: bundle.titleAr || bundle.title }))}
          notify={notify} onClose={() => setCorrecting(null)} onDone={async () => { reload(); await reloadSubscribers(); }} />
      )}
    </div>
  );
}
