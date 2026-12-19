// The full orders and payments desk: review, accepted, failed, transfers.
import { cairoDateOnly, cairoMonthOnly, cairoDay, cairoStamp, cairoWeekStart } from '../../../../../shared/cairoDate';
import { CheckCircle, Clock, CreditCard, Download, Pencil, Plus, Search, TrendingUp, Trash2, Wallet, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PaymentCorrectionModal } from '../../../../components/PaymentCorrectionModal';
import { paymentMethodLabel, normalizePaymentMethod } from '../../../../../shared/paymentMethods';
import { BRANCH_LABELS_AR, branchNameAr, normalizeBranch, plainNote } from '../../../../constants/branches';
import { AddTransferModal, IncomingTransfersTable, transferSenderLabel, useFreeTransfers, type IncomingTransfer } from './IncomingTransfers';
import ExecutorLink from './ExecutorLink';
import { ClientAgeBadge, DuplicateHint, useClientRequests } from './ClientRequestRows';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { TransferProofLink } from '../../../../components/TransferProofLink';
import { useCanDelete, useCanDeleteMoney } from '../../../../hooks/useCanDelete';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { transferMatch } from '../../../../../shared/transferSheet';
import type { OrdersTabProps } from './ordersTypes';
import type { OrderItem } from '../../../../types';
import type { OrderActions } from './useOrderActions';
import { ORDERS_PAGE_SIZE, type OrdersDesk } from './useOrdersDesk';
import { weekdayLabel } from './ordersDeskMath';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { correctsPayment } from '../../../../lib/paymentCorrectors';
import { PaymentInquiryModal } from '../../../../components/PaymentInquiryModal';
import { PaymentKindBadge } from '../../../../components/PaymentKindBadge';
import { PAYMENT_KINDS } from '../../../../lib/paymentKinds';
import { PaymentOwnerCell } from './PaymentOwnerCell';

export function OrdersAdminView({ props, actions, desk }: { props: OrdersTabProps; actions: OrderActions; desk: OrdersDesk }) {
  const { orderKindFilter = 'all', setOrderKindFilter } = props;
  // The periods of the confirmed payments' bar (10 Dec 2026, the owner: «نفس فلاتر صفحه مدفوعاتي في نفس صف فلتر التاريخ»): the round days are the server's (lib/myRounds.js).
  const [periodPresets, setPeriodPresets] = useState<Record<string, { from: string; to: string }> | null>(null);
  useEffect(() => {
    let alive = true;
    mysqlAdmin.adminGet<{ rounds?: { presets: Record<string, { from: string; to: string }> } }>('/staff/payments?rounds=1&limit=1')
      .then(answer => { if (alive && answer.rounds) setPeriodPresets(answer.rounds.presets); }).catch(() => { /* the bar keeps its fixed days */ });
    return () => { alive = false; };
  }, []);
  const { isAdmin, canManageFinancial, notify, courses, bundles, orderSearch, setOrderSearch, setOrderStatusFilter, orderTypeFilter, setOrderTypeFilter, orderMethodFilter, setOrderMethodFilter, orderDateFrom, setOrderDateFrom, orderDateTo, setOrderDateTo, orderStaffFilter, setOrderStaffFilter, orderReviewTab, setOrderReviewTab, showAddTransfer, setShowAddTransfer, linkTransferModal, setLinkTransferModal, linkOrderModal, setLinkOrderModal, deleteOrder, reloadOrders, reloadSubscribers, exportFilteredOrdersCsv } = props;
  const { paymentBoxes, navigate, ledger, linkQuery, setLinkQuery, matchesQuery, approveMethod, setApproveMethod, canAcceptDirectly, canAccept, isDeskPayment, storedMethodOf, handleConfirmOrder, handleRejectOrder, confirmWithTransfer } = actions;
  // A recorded payment is voided or corrected by a manager through the payments
  // route, which reverses its books; the orders route only archives an unpaid order.
  const [correcting, setCorrecting] = useState<{ row: OrderItem; mode: 'edit' | 'void' } | null>(null);
  const [asking, setAsking] = useState<OrderItem | null>(null);
  // The pending rows a transfer may be linked to, asked of the server when the dialog opens: the rows of the transfer's amount first, then the newest ones, then what a search finds.
  const [linkRows, setLinkRows] = useState<OrderItem[]>([]);
  // Until the server has answered the dialog does not say there is nothing to link (a slow answer used to read as «لا توجد دفعات»).
  const [linkLoading, setLinkLoading] = useState(false);
  // The transfers ticked in the «ربط الدفعة بتحويل» dialog: a payment may need several (their sum must cover it).
  const [pickedTransferIds, setPickedTransferIds] = useState<string[]>([]);
  useEffect(() => { setPickedTransferIds([]); }, [linkOrderModal]);
  const orderToLink = linkOrderModal?.row;
  const linkCandidates = useFreeTransfers(orderToLink ? { amount: Number(orderToLink.amount), reference: orderToLink.transactionId, method: orderToLink.paymentMethod, date: orderToLink.createdAt } : null, linkQuery);
  const transferToLink = linkTransferModal?.row;
  useEffect(() => {
    if (!transferToLink) { setLinkRows([]); setLinkLoading(false); return undefined; }
    let alive = true;
    setLinkLoading(true);
    const timer = setTimeout(() => {
      void Promise.all([desk.linkCandidates({ amount: Number(transferToLink.amount) }), desk.linkCandidates({ query: linkQuery.trim() || undefined })]).then(([sameAmount, newest]) => {
        if (!alive) return;
        const seen = new Set<string>();
        setLinkRows([...sameAmount, ...newest].filter(row => !seen.has(row.id) && !!seen.add(row.id)));
      }).catch(() => { /* the dialog keeps what it lists */ }).finally(() => { if (alive) setLinkLoading(false); });
    }, linkQuery ? 300 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [transferToLink, linkQuery, desk.linkCandidates]); // eslint-disable-line react-hooks/exhaustive-deps
  // Wiping a payment or an order is the owner's list's: «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  const canDelete = useCanDelete();
  const canDeleteMoney = useCanDeleteMoney();
  // The new clients a collection officer sent wait in this table's «قيد المراجعة» rows, not in a block above it.
  const clientRequests = useClientRequests({
    // GET /api/admin/subscriber-requests takes manage_financial or confirm_transfers (the support desk decides these too, 14 Nov 2026).
    enabled: canManageFinancial, notify, onChanged: () => { void reloadSubscribers(); },
    canAcceptDirectly: canAccept, canAcceptCash: actions.approverRole !== 'support', paymentBoxes,
    titleOf: (courseId, bundleId) => (bundleId ? bundles.find(bundle => bundle.id === bundleId)?.title : courses.find(course => course.id === courseId)?.title) || '—',
  });
  // A transfer a manager corrects (canAcceptDirectly is the manager's line).
  const [editingTransfer, setEditingTransfer] = useState<IncomingTransfer | null>(null);
  const deleteTransfer = async (transfer: IncomingTransfer) => {
    if (!await confirmDialog(`حذف تحويل ${Number(transfer.amount).toLocaleString('ar-EG-u-nu-latn')} ${transfer.currency} رقم ${transfer.reference || '—'}؟ بيتسجل في سجل المراجعة.`)) return;
    try {
      await mysqlAdmin.adminDelete(`/admin/incoming-transfers/${encodeURIComponent(transfer.id)}`);
      notify('success', 'اتحذف التحويل');
      await ledger.reload();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر حذف التحويل'); }
  };
  // «فك الربط»: the transfer is free again and its payment waits for review (POST /api/admin/payments/:id/unlink-transfer).
  const unlinkTransfer = async (transfer: IncomingTransfer) => {
    if (!transfer.paymentId) return;
    if (!await confirmDialog(`فك ربط تحويل ${Number(transfer.amount).toLocaleString('ar-EG-u-nu-latn')} ${transfer.currency} رقم ${transfer.reference || '—'}${transfer.customerName ? ` من دفعة ${transfer.customerName}` : ''}؟ التحويل هيرجع متاح للربط، والدفعة هترجع بانتظار المراجعة.`)) return;
    try {
      await mysqlAdmin.adminPost(`/admin/payments/${encodeURIComponent(transfer.paymentId)}/unlink-transfer`, { reason: 'ربط غلط' });
      notify('success', 'اتفك الربط — الدفعة رجعت بانتظار المراجعة');
      await ledger.reload();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر فك الربط'); }
  };
              const todayStr     = cairoDateOnly();
              const thisMonthStr = cairoMonthOnly();
              // Every figure here is the server's (or, for an employee who keeps the accounts, counted from the rows they hold): useOrdersDesk.
              const { kpi } = desk;
              const todayRevEGP = kpi.todayEgp;
              const monthRevEGP = kpi.monthEgp;
              const last7 = kpi.last7.map(day => ({ ds: day.ds, rev: day.rev, label: weekdayLabel(day.ds) }));
              const maxRev = Math.max(...last7.map(d => d.rev), 1);
              const staffNames = desk.staffNames;
              // The tab's rows on this page: waiting for review (the desk's own payments first, so a long tail of abandoned checkouts never buries them), confirmed, or failed.
              const tabRows = orderReviewTab === 'transfers' ? [] : desk.rows;
              const tabTotal = desk.totalEgp;

              const clearFilters = () => {
                setOrderSearch(''); setOrderTypeFilter('all'); setOrderMethodFilter('all');
                setOrderStaffFilter('all'); setOrderDateFrom(''); setOrderDateTo(''); setOrderStatusFilter('all');
              };
              const hasFilters = orderSearch || orderTypeFilter !== 'all' || orderMethodFilter !== 'all'
                || orderStaffFilter !== 'all' || orderDateFrom || orderDateTo;

              // The wording comes from shared/paymentMethods, which is also
              // what the customer's own screens read. This list used to be its
              // own eight entries and had no 'bank_transfer' — one of the four
              // rails the manual-payment flow actually writes — so a customer
              // who paid by transfer showed here as the bare token. Only the
              // colour is decided locally now.
              // 'manual' is not a rail — it is how the payment was taken —
              // but orders carry it, so it stays filterable.
              const PAY_METHOD_CLS: Record<string, string> = {
                cash: 'bg-gray-100 text-gray-700',
                bank_transfer: 'bg-blue-100 text-blue-700',
                vodafone_cash: 'bg-red-100 text-red-700',
                instapay: 'bg-purple-100 text-purple-700',
                online_paymob: 'bg-indigo-100 text-indigo-700',
                card: 'bg-cyan-100 text-cyan-700',
                wallet: 'bg-teal-100 text-teal-700',
                fawry: 'bg-amber-100 text-amber-700',
              };
              const payMethodBadge = (m: string | undefined) => {
                const code = normalizePaymentMethod(m) || (m || '').toLowerCase();
                const label = paymentMethodLabel(m) || '—';
                const cls = PAY_METHOD_CLS[code] || 'bg-gray-100 text-gray-500';
                return <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${cls}`}>{label}</span>;
              };

              const typeBadge = (t: string | undefined) => {
                const map: Record<string, { label: string; cls: string }> = {
                  course:       { label: 'كورس',       cls: 'bg-emerald-100 text-emerald-700' },
                  bundle:       { label: 'مسار',        cls: 'bg-violet-100 text-violet-700' },
                  consultation: { label: 'استشارة',    cls: 'bg-amber-100 text-amber-700' },
                  certificate:  { label: 'شهادة',      cls: 'bg-sky-100 text-sky-700' },
                  other:        { label: 'أخرى',       cls: 'bg-gray-100 text-gray-600' },
                };
                const info = map[t || ''] || { label: t || '—', cls: 'bg-gray-100 text-gray-500' };
                return <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${info.cls}`}>{info.label}</span>;
              };

              return (
                <div className="space-y-4" dir="rtl">
                  {/* ── Header ── */}
                  <div className="bg-gradient-to-l from-emerald-600 to-teal-700 rounded-2xl px-5 py-4 text-white shadow-lg">
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      <div>
                        <h2 className="text-lg font-extrabold flex items-center gap-2">
                          <CreditCard size={20} /> الطلبات والمدفوعات
                        </h2>
                        <p className="text-emerald-100 text-xs mt-0.5">إجمالي {kpi.total.toLocaleString('ar-EG-u-nu-latn')} طلب مسجّل في النظام</p>
                      </div>
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="text-center bg-white/10 rounded-xl px-4 py-2">
                          <div className="text-xs text-emerald-100">إيراد اليوم</div>
                          <div className="text-xl font-extrabold">{todayRevEGP.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 })} ج</div>
                        </div>
                        <div className="text-center bg-white/10 rounded-xl px-4 py-2">
                          <div className="text-xs text-emerald-100">إيراد الشهر</div>
                          <div className="text-xl font-extrabold">{monthRevEGP.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 })} ج</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ── KPI Cards ── */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    {[
                      { label: 'إجمالي الطلبات', value: kpi.total, icon: CreditCard, bg: 'bg-slate-50', border: 'border-slate-200', text: 'text-slate-700', itext: 'text-slate-400' },
                      { label: 'مدفوعات مؤكدة',  value: kpi.paid,         icon: CheckCircle, bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-700', itext: 'text-emerald-400' },
                      { label: 'قيد المراجعة',   value: desk.counts.review + clientRequests.count, hint: 'دفعات المكتب وطلبات الموقع والعملاء الجداد اللي مستنية مراجعة — نفس رقم «مستنية مراجعة» في لوحة الإدارة', icon: Clock,       bg: 'bg-amber-50',   border: 'border-amber-200',   text: 'text-amber-700',   itext: 'text-amber-400' },
                      { label: 'فاشلة / مرتجع',  value: kpi.failedOrRefunded,       icon: XCircle,     bg: 'bg-red-50',     border: 'border-red-200',     text: 'text-red-700',     itext: 'text-red-400' },
                      { label: 'إيراد EGP',       value: `${kpi.revenueEGP.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 })} ج`, icon: Wallet, bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-700', itext: 'text-blue-400' },
                      { label: 'إيراد SAR',       value: `${kpi.revenueSAR.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 })} ر.س`, icon: TrendingUp, bg: 'bg-violet-50', border: 'border-violet-200', text: 'text-violet-700', itext: 'text-violet-400' },
                    ].map(k => {
                      const Icon = k.icon;
                      return (
                        <div key={k.label} className={`${k.bg} ${k.border} border rounded-xl px-3 py-3 flex flex-col gap-1`}>
                          <div className="flex items-center justify-between">
                            <span className={`text-[10px] font-semibold ${k.text}`}>{k.label}</span>
                            <Icon size={14} className={k.itext} />
                          </div>
                          <div className={`text-lg font-extrabold ${k.text}`}>{k.value}</div>
                          {'hint' in k && k.hint && <p className="text-[9px] leading-snug text-gray-400">{k.hint}</p>}
                        </div>
                      );
                    })}
                  </div>

                  {/* ── Mini Revenue Chart (last 7 days) ── */}
                  <div className="bg-white border border-gray-200 rounded-2xl px-4 py-3 shadow-sm">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-bold text-gray-700 flex items-center gap-1.5"><TrendingUp size={13} className="text-emerald-500"/>الإيراد — آخر 7 أيام</h4>
                      <span className="text-[10px] text-gray-400">بالجنيه المصري (مكافئ)</span>
                    </div>
                    <div className="flex items-end gap-1.5 h-16">
                      {last7.map(d => {
                        const pct = maxRev > 0 ? Math.round((d.rev / maxRev) * 100) : 0;
                        const isToday = d.ds === todayStr;
                        return (
                          <div key={d.ds} className="flex-1 flex flex-col items-center gap-1" title={`${d.label}: ${d.rev.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 })} ج`}>
                            <div className="w-full flex flex-col justify-end h-12 relative group">
                              <div
                                className={`w-full rounded-t-md transition-all ${isToday ? 'bg-emerald-500' : 'bg-emerald-200 group-hover:bg-emerald-400'}`}
                                style={{ height: `${Math.max(pct, 4)}%` }}
                              />
                              {d.rev > 0 && (
                                <div className="absolute -top-4 left-1/2 -translate-x-1/2 text-[8px] text-gray-500 whitespace-nowrap hidden group-hover:block bg-white border border-gray-200 rounded px-1">
                                  {d.rev.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 })}
                                </div>
                              )}
                            </div>
                            <span className={`text-[9px] ${isToday ? 'font-bold text-emerald-600' : 'text-gray-400'}`}>{d.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* ── Status Tabs + Add Transfer Button ── */}
                  <div className="flex flex-wrap items-center gap-2">
                    {([
                      { key: 'review'    as const, label: 'قيد المراجعة',   count: desk.counts.review + clientRequests.count,   color: 'amber' },
                      { key: 'accepted'  as const, label: 'مدفوعات مؤكدة', count: desk.counts.accepted, color: 'green' },
                      { key: 'failed'    as const, label: 'فاشلة / مرتجع', count: desk.counts.failed, color: 'red' },
                      { key: 'transfers' as const, label: 'التحويلات',      count: ledger.figures.count, color: 'blue' },
                    ]).map(({ key, label, count, color }) => {
                      const active = orderReviewTab === key;
                      const cls: Record<string, string> = {
                        amber: active ? 'bg-amber-500 text-white border-amber-500 shadow-amber-200 shadow-md' : 'text-amber-700 border-amber-200 hover:bg-amber-50',
                        green: active ? 'bg-emerald-600 text-white border-emerald-600 shadow-emerald-200 shadow-md' : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50',
                        red:   active ? 'bg-red-600 text-white border-red-600 shadow-red-200 shadow-md' : 'text-red-700 border-red-200 hover:bg-red-50',
                        blue:  active ? 'bg-blue-600 text-white border-blue-600 shadow-blue-200 shadow-md' : 'text-blue-700 border-blue-200 hover:bg-blue-50',
                      };
                      return (
                        <button key={key} onClick={() => setOrderReviewTab(key)}
                          className={`px-5 py-2 rounded-full text-sm font-bold border transition ${cls[color]}`}>
                          {label}
                          <span className={`mr-1.5 px-1.5 py-0.5 rounded-full text-[10px] ${active ? 'bg-white/25' : 'bg-gray-100 text-gray-600'}`}>{count}</span>
                        </button>
                      );
                    })}
                    <div className="flex-1" />
                    {/* ── Add Transfer Button ── */}
                    <button onClick={() => setShowAddTransfer(true)}
                      className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-full shadow-md shadow-blue-200 transition">
                      <Plus size={15} /> إضافة تحويل
                    </button>
                  </div>

                  {/* ── Filters ── (the orders' own; the transfers tab has its one bar in IncomingTransfersTable, 25 Nov 2026) */}
                  {orderReviewTab !== 'transfers' && (
                  <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap gap-2 items-center">
                      {/* Search */}
                      <div className="relative flex-1 min-w-[200px]">
                        <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input value={orderSearch} onChange={e => setOrderSearch(e.target.value)}
                          placeholder="بحث برقم الطلب، اسم العميل، المنتج..."
                          className="w-full border border-gray-200 rounded-xl pr-7 pl-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200" />
                      </div>
                      {/* Type */}
                      <select value={orderTypeFilter} onChange={e => setOrderTypeFilter(e.target.value as 'all'|'course'|'bundle'|'consultation')}
                        className="border border-gray-200 rounded-xl px-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200">
                        <option value="all">كل الأنواع</option>
                        <option value="course">كورس</option>
                        <option value="bundle">مسار تعليمي</option>
                        <option value="consultation">استشارة</option>
                        <option value="certificate">شهادة</option>
                      </select>
                      {/* Method */}
                      <select value={orderMethodFilter} onChange={e => setOrderMethodFilter(e.target.value)}
                        className="border border-gray-200 rounded-xl px-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200">
                        <option value="all">كل الوسائل</option>
                        {desk.methodOptions.map(label => (
                          <option key={label} value={label}>{label}</option>
                        ))}
                      </select>
                      {/* Branch — 19 Nov 2026 */}
                      {desk.branchOptions.length > 1 && (
                        <select value={desk.pickedBranch} onChange={e => desk.setPickedBranch(e.target.value)} aria-label="الفرع"
                          className="border border-gray-200 rounded-xl px-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200">
                          <option value="">كل الفروع</option>
                          {desk.branchOptions.map(key => <option key={key} value={key}>{branchNameAr(key)}</option>)}
                        </select>
                      )}
                      {/* Staff */}
                      {staffNames.length > 0 && (
                        <select value={orderStaffFilter} onChange={e => setOrderStaffFilter(e.target.value)}
                          className="border border-gray-200 rounded-xl px-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200">
                          <option value="all">كل الموظفين</option>
                          {staffNames.map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                      )}
                    </div>
                    {/* One row, small (10 Dec 2026, the owner: «ضيف فيها نفس فلاتر صفحه مدفوعاتي في نفس صف فلتر التاريخ وصغر حجمهم متاخدش اكتر من صف»): the periods of «مدفوعاتي»,
                        the payment's kind, then the days. */}
                    <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto" data-testid="desk-period-bar">
                      {([
                        ['today', 'اليوم'], ['yesterday', 'امبارح'], ['week', 'الأسبوع'], ['round', 'الروند'], ['prevRound', 'الروند السابق'], ['prevPrevRound', 'قبل السابق'],
                        ['month', 'الشهر'], ['prevMonth', 'الشهر السابق'],
                      ] as const).map(([key, label]) => {
                        const range = periodPresets?.[key] || (key === 'today' ? { from: todayStr, to: todayStr } : key === 'week' ? { from: cairoWeekStart(), to: todayStr } : key === 'month' ? { from: `${thisMonthStr}-01`, to: todayStr } : null);
                        if (!range) return null;
                        const on = orderDateFrom === range.from && orderDateTo === range.to;
                        return (
                          <button key={key} type="button" onClick={() => { setOrderDateFrom(range.from); setOrderDateTo(range.to); }}
                            className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium transition ${on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                            {label}
                          </button>
                        );
                      })}
                      {setOrderKindFilter && (
                        <select value={orderKindFilter} onChange={e => setOrderKindFilter(e.target.value)} aria-label="نوع الدفعة" data-testid="desk-kind-filter"
                          className="shrink-0 rounded-md border border-gray-200 bg-white px-1.5 py-1 text-[11px] focus:outline-none">
                          <option value="all">كل الأنواع</option>
                          {PAYMENT_KINDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                        </select>
                      )}
                      <input type="date" value={orderDateFrom} onChange={e => setOrderDateFrom(e.target.value)}
                        className="shrink-0 rounded-md border border-gray-200 bg-white px-1.5 py-1 text-[11px] focus:outline-none" title="من تاريخ" />
                      <span className="text-[11px] text-gray-400">—</span>
                      <input type="date" value={orderDateTo} onChange={e => setOrderDateTo(e.target.value)}
                        className="shrink-0 rounded-md border border-gray-200 bg-white px-1.5 py-1 text-[11px] focus:outline-none" title="إلى تاريخ" />
                      {(hasFilters || orderKindFilter !== 'all') && (
                        <button onClick={() => { clearFilters(); setOrderKindFilter?.('all'); }}
                          className="shrink-0 whitespace-nowrap text-[11px] text-red-500 border border-red-200 rounded-md px-2 py-1 bg-red-50 hover:bg-red-100 font-medium">
                          ✕ مسح الفلاتر
                        </button>
                      )}
                      <div className="flex-1" />
                      {/* Summary */}
                      <span className="shrink-0 whitespace-nowrap text-[11px] text-gray-500 font-medium bg-gray-50 border border-gray-200 rounded-md px-2 py-1">
                        {desk.total.toLocaleString('ar-EG-u-nu-latn')} طلب · {tabTotal.toLocaleString('ar-EG-u-nu-latn')} ج
                      </span>
                      {/* Export — every row of the active review tab under the filters, fetched when it is clicked, matching the count shown above (PAY-12) */}
                      <button onClick={() => { void desk.fetchAll().then(exportFilteredOrdersCsv).catch(() => notify('error', 'تعذر تجهيز ملف التصدير')); }} disabled={desk.total === 0}
                        className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-md transition ${desk.total === 0 ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-gray-900 hover:bg-black text-white'}`}>
                        <Download size={12} /> تصدير CSV
                      </button>
                    </div>
                  </div>

                  )}

                  {/* ── Transfers Table (separate view) ── */}
                  {orderReviewTab === 'transfers' ? (
                    <IncomingTransfersTable ledger={ledger} canLink={canManageFinancial}
                      onLink={row => { setLinkQuery(''); setLinkTransferModal({ row }); }} onUnlink={correctsPayment(isAdmin, actions.corrector, null) ? (transfer => { void unlinkTransfer(transfer); }) : undefined} onAdd={() => setShowAddTransfer(true)}
                      canManage={canManageFinancial && canAccept} canEdit={canManageFinancial && canAcceptDirectly} onEdit={setEditingTransfer} onDelete={transfer => { void deleteTransfer(transfer); }} />
                  ) : (
                  /* ── Normal Orders Table ── */
                  <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                      {/* Nine fixed columns (4 Dec 2026, the owner: «متخلش محتوي الاعمدة متداخل»): the branch sits under the client, the kind under what the
                          money is for, the full price and the discount under the amount, the date under who recorded it. */}
                      <table className="w-full table-fixed text-xs min-w-[1100px] border-collapse" data-no-stack data-cards="orders">
                        <colgroup>
                          <col className="w-[6%]" /><col className="w-[12%]" /><col className="w-[14%]" /><col className="w-[12%]" /><col className="w-[12%]" />
                          <col className="w-[8%]" /><col className="w-[9%]" /><col className="w-[7%]" /><col className="w-[12%]" /><col className="w-[8%]" />
                        </colgroup>
                        <thead>
                          <tr className="bg-gradient-to-l from-emerald-50 to-white text-gray-700 border-b border-gray-200">
                            <th className="px-2 py-3 font-bold text-right border-l border-gray-100">#</th>
                            <th className="px-2 py-3 font-bold text-right border-l border-gray-100">العميل والفرع</th>
                            <th className="px-2 py-3 font-bold text-right border-l border-gray-100">الدفعة خاصة بإيه</th>
                            <th className="px-2 py-3 font-bold text-right border-l border-gray-100">بيانات التحويل</th>
                            <th className="px-2 py-3 font-bold text-center border-l border-gray-100">المبلغ والسعر</th>
                            <th className="px-2 py-3 font-bold text-center border-l border-gray-100">وسيلة الدفع</th>
                            <th className="px-2 py-3 font-bold text-center border-l border-gray-100">سجّلها وامتى</th>
                            <th className="px-2 py-3 font-bold text-center border-l border-gray-100">تبع مين</th>
                            <th className="px-2 py-3 font-bold text-center border-l border-gray-100">الحالة</th>
                            <th className="px-2 py-3 font-bold text-center">إجراءات</th>
                          </tr>
                        </thead>
                        <tbody>
                          {orderReviewTab === 'review' && clientRequests.rows}
                          {tabRows.map((row, i) => {
                            const isPending  = row.status === 'pending';
                            const isFailed   = row.status === 'failed' || row.status === 'refunded';
                            const rowBg = isPending ? 'bg-amber-50/40 hover:bg-amber-50/70' : isFailed ? 'bg-red-50/30 hover:bg-red-50/60' : 'hover:bg-emerald-50/20';
                            // A payment's date names a day (UTC midnight) and shows as the day alone; a recorded moment shows its time.
                            const fmtDate = cairoStamp(row.createdAt) || row.createdAt || '—';
                            const productTitle = (() => {
                              const t = (row.itemTitle || '').toLowerCase().trim();
                              if (t === 'course') return 'كورس'; if (t === 'certificate') return 'شهادة';
                              if (t === 'consultation') return 'استشارة'; if (t === 'bundle') return 'مسار تعليمي';
                              // 26 Nov 2026 (logic sweep): a row with no title but its kind printed the kind's code («other»).
                              if (t === 'other') return 'أخرى'; if (t === 'book') return 'كتاب'; if (t === 'carneh') return 'كارنيه';
                              // The site names a booking in English (lead-capture-crm.js canonicalTitle): «Consultation - <therapist>», «Express consultation» (17 Nov 2026, staging).
                              if (t === 'express consultation') return 'جلسة استشارة سريعة';
                              if (t.startsWith('consultation - ')) return `استشارة — ${String(row.itemTitle).trim().slice('consultation - '.length)}`;
                              return row.itemTitle || '—';
                            })();
                            // What the payment is for: the course or the track it names, else the title.
                            const heldCourse = row.courseId ? courses.find(course => course.id === row.courseId) : undefined;
                            const heldBundle = row.bundleId ? bundles.find(bundle => bundle.id === row.bundleId) : undefined;
                            // An order from the site keeps its checkout details as JSON in its notes ({"checkout":"manual_transfer",…}): that is not a note to show.
                            const shownNote = plainNote(row.note);
                            const forTitle = heldBundle ? `📌 ${heldBundle.title}` : (heldCourse?.titleAr || heldCourse?.title || productTitle);
                            const branchKey = normalizeBranch(String(row.branchId || '').replace(/^branch-/i, '').replace(/-/g, '_'));
                            const branchText = branchKey ? BRANCH_LABELS_AR[branchKey] : '—';
                            return (
                              <tr data-card-row key={row.id} className={`border-b border-gray-100 ${rowBg} transition-colors`}>
                                <td data-cell="ref" data-cap="#" className="px-2 py-2.5 font-mono text-gray-400 border-l border-gray-100 whitespace-nowrap align-top">
                                  <span className="text-[9px]">#{row.id.slice(-6)}</span>
                                  <div className="text-[8px] text-gray-300">{desk.page * ORDERS_PAGE_SIZE + i + 1}</div>
                                </td>
                                <td data-cell="client" data-cap="العميل" className="px-2 py-2.5 border-l border-gray-100 align-top break-words">
                                  {row.subscriberId
                                    ? <button onClick={() => navigate(`/client/${row.subscriberId}`)}
                                        className="font-semibold text-gray-800 hover:text-emerald-700 text-[11px] text-right block hover:underline underline-offset-2">{row.customerName || '—'}</button>
                                    : <span className="text-gray-600 text-[11px]">{row.customerName || '—'}</span>}
                                  {row.customerPhone && <div className="text-[10px] text-gray-400" dir="ltr">{phoneShown(row.customerPhone)}</div>}
                                  <span data-cell="branch" className="mt-1 inline-block rounded px-1.5 py-0.5 bg-gray-100 text-[10px] text-gray-600">{branchText}</span>
                                </td>
                                {/* Which booking the money is for: the course or the track by name, its kind, new or old client,
                                    and whether it is an instalment — the column used to say only «course» / «other» for every desk payment. */}
                                <td data-cell="for" data-cap="الدفعة خاصة بإيه" className="px-2 py-2.5 border-l border-gray-100 align-top break-words">
                                  <span className="text-[11px] font-semibold text-gray-800 line-clamp-2" title={forTitle}>{forTitle}</span>
                                  <div data-cell="kind" className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-gray-500">
                                    {typeBadge(row.type)}
                                    {row.kind ? <PaymentKindBadge kind={row.kind} /> : <>
                                      <ClientAgeBadge isNew={row.clientIsNew} />
                                      {row.isInstallment && <span className="rounded-full bg-blue-50 px-1.5 py-0.5 font-bold text-blue-700 border border-blue-200">قسط</span>}
                                    </>}
                                  </div>
                                  {shownNote && <div className="mt-0.5 text-[10px] text-gray-500 line-clamp-2" title={shownNote}>{shownNote}</div>}
                                </td>
                                {/* What the accounts desk confirms the money by: the operation number, who sent it, and from which number. */}
                                <td data-cell="transfer" data-cap="بيانات التحويل" className="px-2 py-2.5 border-l border-gray-100 text-[11px] align-top break-all">
                                  {row.transactionId && <div className="font-mono font-bold text-gray-800" dir="ltr">#{row.transactionId}</div>}
                                  {row.senderName && <div className="font-bold text-gray-700">{String(row.senderName)}</div>}
                                  {row.fromAccountNumber && <div className="font-mono text-gray-500" dir="ltr">{String(row.fromAccountNumber)}</div>}
                                  <TransferProofLink url={row.proofUrl} className="mt-0.5" />
                                  {/* The transfer(s) it was confirmed against — they left «التحويلات» when they were linked (19 Nov 2026). */}
                                  {row.linkedTransfers?.map(transfer => (
                                    <div key={transfer.id} className="mt-0.5 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-800">
                                      🔗 تحويل <span className="font-mono" dir="ltr">#{transfer.reference || '—'}</span>{transfer.method ? ` · ${transfer.method}` : ''}
                                      {transfer.linkedBy && <span className="block text-violet-600">ربطه: {transfer.linkedBy}</span>}
                                    </div>
                                  ))}
                                  {!row.transactionId && !row.senderName && !row.fromAccountNumber && !row.proofUrl && !row.linkedTransfers?.length && <span className="text-gray-300">—</span>}
                                </td>
                                <td data-cell="amount" data-cap="المبلغ" className="px-2 py-2.5 border-l border-gray-100 text-center align-top">
                                  <span className="font-extrabold text-emerald-700 text-[12px]">{row.amount?.toLocaleString('ar-EG-u-nu-latn')}</span>
                                  <span className="text-[9px] text-gray-400 mr-0.5">{row.currency || 'EGP'}</span>
                                  {/* Every transfer that confirmed the payment, not only the first. */}
                                  {(row.linkedTransfers?.length ?? 0) > 1 && (
                                    <span className="mt-0.5 block text-[9px] font-bold text-violet-600">
                                      {row.linkedTransfers?.length} تحويلات: {row.linkedTransfers?.map(transfer => transfer.amount.toLocaleString('ar-EG-u-nu-latn')).join(' + ')}
                                    </span>
                                  )}
                                  {/* The whole price the row pays towards — a course, a track or a certificate — for the accountant to check the booking against (3 Dec 2026). */}
                                  <div data-cell="full-price" className="mt-1 text-[10px] text-gray-500">
                                    من <span className="font-bold text-gray-700">{row.fullPrice ? row.fullPrice.toLocaleString('ar-EG-u-nu-latn') : '—'}</span>
                                  </div>
                                  {/* A booking below the official price says by how much and why, for the accountant (4 Dec 2026, the owner). */}
                                  {row.discount ? (
                                    <div data-cell="discount" className="mt-1 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-1 text-right text-[10px] text-orange-800">
                                      <span className="font-bold">خصم {row.discount.toLocaleString('ar-EG-u-nu-latn')}</span>
                                      <span className="block break-words">السبب: {row.discountReason || <span className="text-red-600 font-bold">مش مكتوب</span>}</span>
                                    </div>
                                  ) : null}
                                </td>
                                <td data-cell="method" data-cap="وسيلة الدفع" className="px-2 py-2.5 border-l border-gray-100 text-center align-top">
                                  {payMethodBadge(row.paymentMethod)}
                                </td>
                                <td data-cell="who" data-cap="سجّلها وامتى" className="px-2 py-2.5 border-l border-gray-100 text-center text-[10px] text-gray-500 align-top break-words">
                                  <ExecutorLink staffId={row.staffId} name={row.staffName} reference={`الدفعة #${row.id.slice(-6)}`} notify={notify} />
                                  {row.branchReviewedBy && <span className="mt-0.5 block rounded-full bg-teal-50 px-1.5 py-0.5 text-[9px] font-bold text-teal-700" title={`راجعها ${row.branchReviewedBy}`}>✓ راجعها الدقي</span>}
                                  <div data-cell="date" className="mt-1 text-[10px] font-bold text-gray-800" dir="ltr">{fmtDate}</div>
                                </td>
                                <td data-cell="owner" data-cap="تبع مين" className="px-2 py-2.5 border-l border-gray-100 text-center align-top break-words">
                                  <PaymentOwnerCell paymentId={row.paymentId || (row.source === 'crm' ? row.id : null)} day={cairoDay(row.createdAt) || cairoDateOnly()}
                                    ownerId={row.ownerId} ownerName={row.ownerName} reassigned={row.ownerReassigned}
                                    canChange={row.status === 'paid' && (isAdmin || canManageFinancial)} notify={notify} onChanged={() => desk.reload()} />
                                </td>
                                <td data-cell="status" data-cap="الحالة" className="px-2 py-2.5 border-l border-gray-100 text-center align-top">
                                  {isPending
                                    ? <><span className="text-[10px] bg-amber-100 text-amber-700 border border-amber-200 rounded-full px-2 py-0.5 font-bold">⏳ انتظار</span><DuplicateHint twin={row.possibleDuplicateOf} /></>
                                    : isFailed
                                      ? <span className="text-[10px] bg-red-100 text-red-700 border border-red-200 rounded-full px-2 py-0.5 font-bold">{row.status === 'refunded' ? '↩ مرتجع' : '✕ فاشلة'}</span>
                                      : <span className="text-[10px] bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-full px-2 py-0.5 font-bold">✓ مؤكد</span>}
                                </td>
                                <td data-cell="actions" data-cap="" className="px-2 py-2.5 text-center align-top">
                                  <div className="flex flex-wrap items-center justify-center gap-1">
                                    {isPending && canManageFinancial && (
                                      <>
                                        {/* A desk payment with no method on its row asks for one, as the
                                            online manager's list does: approving is when it is known. */}
                                        {canAccept && !row.recordedByMe && isDeskPayment(row) && !storedMethodOf(row) && (
                                          <select aria-label="طريقة الدفع" value={approveMethod[row.id] || ''}
                                            onChange={event => setApproveMethod(prev => ({ ...prev, [row.id]: event.target.value }))}
                                            className={`text-[10px] rounded-lg px-1 py-1 border-2 font-bold max-w-[110px] ${approveMethod[row.id] ? 'border-gray-200 bg-white' : 'border-amber-400 bg-amber-50 text-amber-800'}`}>
                                            <option value="">طريقة الدفع…</option>
                                            {paymentBoxes.map((method: string) => <option key={method} value={method}>{method}</option>)}
                                          </select>
                                        )}
                                        {canAccept && !row.recordedByMe && (
                                          <button onClick={() => handleConfirmOrder(row)}
                                            className="text-[10px] bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-1 rounded-lg font-bold transition">
                                            ✓ قبول
                                          </button>
                                        )}
                                        {canAccept && row.recordedByMe && (
                                          <span className="text-[9px] font-bold text-gray-400" title="مينفعش تأكد دفعة انت اللي سجلتها">سجّلتها انت — يأكدها حد تاني</span>
                                        )}
                                        <button onClick={() => handleRejectOrder(row)}
                                          className="text-[10px] bg-red-500 hover:bg-red-600 text-white px-2 py-1 rounded-lg font-bold transition">
                                          ✕ رفض
                                        </button>
                                        <button onClick={() => { setLinkQuery(''); setLinkOrderModal({ row }); }}
                                          className="text-[10px] bg-violet-600 hover:bg-violet-700 text-white px-2 py-1 rounded-lg font-bold transition" title="ربط بتحويل وتأكيد">
                                          🔗 ربط
                                        </button>
                                        {isDeskPayment(row) && row.staffId && (
                                          <button type="button" onClick={() => setAsking(row)}
                                            className="text-[10px] bg-sky-600 hover:bg-sky-700 text-white px-2 py-1 rounded-lg font-bold transition" title="استفسار أو طلب تعديل للموظف اللي سجّل الدفعة">
                                            💬 استفسار
                                          </button>
                                        )}
                                      </>
                                    )}
                                    {(isDeskPayment(row) || (row.paymentId && row.status === 'paid')) && row.status !== 'refunded' && (correctsPayment(isAdmin, actions.corrector, row.branchId) || (canAcceptDirectly && isPending)) && (
                                      <button type="button" onClick={() => setCorrecting({ row, mode: 'edit' })}
                                        className="text-indigo-400 hover:text-indigo-600 p-1 rounded-md hover:bg-indigo-50 transition" title="تعديل الدفعة" aria-label="تعديل الدفعة">
                                        <Pencil size={11} />
                                      </button>
                                    )}
                                    {canAcceptDirectly && (isDeskPayment(row) || (row.paymentId && row.status === 'paid')) && row.status !== 'refunded' ? (
                                      canDeleteMoney && (
                                        <button type="button" onClick={() => setCorrecting({ row, mode: 'void' })}
                                          className="text-red-400 hover:text-red-600 p-1 rounded-md hover:bg-red-50 transition" title="مسح الدفعة" aria-label="مسح الدفعة">
                                          <Trash2 size={11} />
                                        </button>
                                      )
                                    ) : canDelete && isAdmin && row.status !== 'paid' && row.status !== 'refunded' && (
                                      <button type="button" onClick={async () => { if (await confirmDialog('حذف الطلب ده؟')) void deleteOrder(row.id); }}
                                        className="text-red-400 hover:text-red-600 p-1 rounded-md hover:bg-red-50 transition" title="حذف" aria-label="حذف">
                                        <Trash2 size={11} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {tabRows.length === 0 && !(orderReviewTab === 'review' && clientRequests.count > 0) && (
                            <tr>
                              <td colSpan={10} className="py-12 text-center text-gray-400">
                                <div className="flex flex-col items-center gap-2">
                                  <CreditCard size={28} className="text-gray-200" />
                                  <span className="text-sm">{desk.loading ? 'جاري التحميل…' : 'لا توجد طلبات في هذا التصنيف'}</span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                        {tabRows.length > 0 && (
                          <tfoot>
                            <tr className="bg-gradient-to-l from-emerald-50 to-white border-t-2 border-emerald-100">
                              <td colSpan={4} className="px-3 py-2.5 font-bold text-gray-600 text-xs">الإجمالي ({desk.total.toLocaleString('ar-EG-u-nu-latn')} طلب)</td>
                              <td className="px-3 py-2.5 text-center font-extrabold text-emerald-700 text-[12px]">{tabTotal.toLocaleString('ar-EG-u-nu-latn')} ج</td>
                              <td colSpan={4} />
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                    {desk.pageCount > 1 && (
                      <div className="flex items-center justify-center gap-3 py-3 text-xs text-gray-500 border-t border-gray-100">
                        <button type="button" disabled={desk.page === 0} onClick={() => desk.setPage(desk.page - 1)} className="rounded-lg bg-gray-100 px-3 py-1.5 font-bold text-gray-700 hover:bg-gray-200 disabled:opacity-40">السابق</button>
                        <span>صفحة {(desk.page + 1).toLocaleString('ar-EG-u-nu-latn')} من {desk.pageCount.toLocaleString('ar-EG-u-nu-latn')} — الإجمالي والتصدير على كل الصفحات</span>
                        <button type="button" disabled={desk.page + 1 >= desk.pageCount} onClick={() => desk.setPage(desk.page + 1)} className="rounded-lg bg-gray-100 px-3 py-1.5 font-bold text-gray-700 hover:bg-gray-200 disabled:opacity-40">التالي</button>
                      </div>
                    )}
                  </div>
                  )} {/* end transfers ternary */}
                  {clientRequests.dialog}

                  {/* ══════════════════════════════════════════
                      LINK TRANSFER → PENDING ORDER MODAL
                  ══════════════════════════════════════════ */}
                  {linkTransferModal && (() => {
                    const transfer = linkTransferModal.row;
                    const pendingOrders = linkRows;
                    const rankedOrders = pendingOrders
                      .filter(order => matchesQuery([order.customerName, order.itemTitle, order.amount, order.transactionId].join(' ')))
                      .map(order => ({ order, ...transferMatch({ amount: Number(order.amount), currency: order.currency, method: order.paymentMethod, reference: order.transactionId, customerName: order.customerName, date: order.createdAt }, transfer) }))
                      .sort((a, b) => b.score - a.score)
                      .slice(0, 100);
                    return (
                      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" dir="rtl">
                        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setLinkTransferModal(null)} />
                        <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] flex flex-col">
                          <div className="flex items-center justify-between flex-shrink-0">
                            <h3 className="text-base font-extrabold text-gray-900 flex items-center gap-2">
                              🔗 ربط التحويل بدفعة عميل
                            </h3>
                            <button onClick={() => setLinkTransferModal(null)} className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition">
                              <XCircle size={18} />
                            </button>
                          </div>
                          <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm flex-shrink-0">
                            <div className="font-bold text-blue-800">التحويل المحدد</div>
                            <div className="text-blue-600 text-xs mt-1">{transferSenderLabel(transfer)} — {transfer.method}{transfer.reference ? ` · #${transfer.reference}` : ''} — {Number(transfer.amount).toLocaleString('ar-EG-u-nu-latn')} {transfer.currency}</div>
                          </div>
                          <p className="text-xs text-gray-500 flex-shrink-0">اختر دفعة عميل قيد المراجعة لربطها بهذا التحويل وتأكيدها تلقائياً.</p>
                          {pendingOrders.length > 0 && (
                            <input autoComplete="off" value={linkQuery} onChange={e => setLinkQuery(e.target.value)} placeholder="بحث باسم العميل أو الكورس أو المبلغ…"
                              className="flex-shrink-0 w-full border border-gray-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-violet-200" />
                          )}
                          <div className="overflow-y-auto flex-1 space-y-2 min-h-0">
                            {pendingOrders.length === 0 && linkLoading ? (
                              <div className="text-center py-8 text-gray-400 text-sm">جاري تحميل الدفعات…</div>
                            ) : pendingOrders.length === 0 ? (
                              <div className="text-center py-8 text-gray-400 text-sm">لا توجد دفعات قيد المراجعة حالياً</div>
                            ) : rankedOrders.length === 0 ? (
                              <div className="text-center py-8 text-gray-400 text-sm">مفيش دفعة بالبحث ده</div>
                            ) : rankedOrders.map(({ order, reasons }) => (
                              <button key={order.id}
                                onClick={async () => {
                                  try {
                                    await confirmWithTransfer(order, transfer);
                                    await Promise.all([reloadOrders(), reloadSubscribers(), ledger.reload()]);
                                    notify('success', `✅ تم ربط التحويل بدفعة ${order.customerName} (${order.itemTitle}) وتأكيدها`);
                                    setLinkTransferModal(null);
                                    setOrderReviewTab('accepted');
                                  } catch (error) {
                                    notify('error', error instanceof Error ? error.message : 'تعذر ربط التحويل');
                                  }
                                }}
                                className="w-full text-right border border-gray-200 hover:border-violet-400 hover:bg-violet-50 rounded-xl px-4 py-3 transition group">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 text-sm group-hover:text-violet-700 truncate">{order.customerName}</div>
                                    <div className="text-xs text-gray-500 mt-0.5 truncate">{order.itemTitle} · {paymentMethodLabel(order.paymentMethod)}</div>
                                    <div className="text-[10px] text-gray-400 mt-0.5 font-mono">#{order.id.slice(-8)}</div>
                                    {reasons.length > 0 && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {reasons.map(reason => <span key={reason} className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">{reason}</span>)}
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-right flex-shrink-0">
                                    <div className="font-extrabold text-emerald-700 text-sm">{order.amount?.toLocaleString('ar-EG-u-nu-latn')} {order.currency}</div>
                                    <div className="text-[10px] text-gray-400">{cairoDay(order.createdAt)}</div>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </div>
                          <div className="flex-shrink-0 pt-2 border-t border-gray-100">
                            <button onClick={() => setLinkTransferModal(null)}
                              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition">
                              إلغاء
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ══════════════════════════════════════════
                      LINK PENDING ORDER → TRANSFER MODAL
                  ══════════════════════════════════════════ */}
                  {linkOrderModal && (() => {
                    const order = linkOrderModal.row;
                    // The free transfers are the server's, the likeliest for this payment first (useFreeTransfers); the reasons are drawn here.
                    const availableTransfers = linkCandidates.rows;
                    const payment = { amount: Number(order.amount), currency: order.currency, method: order.paymentMethod, reference: order.transactionId, customerName: order.customerName, date: order.createdAt };
                    const rankedTransfers = availableTransfers
                      .map(transfer => ({ transfer, ...transferMatch(payment, transfer) }))
                      .sort((a, b) => b.score - a.score);
                    return (
                      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" dir="rtl">
                        <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setLinkOrderModal(null)} />
                        <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] flex flex-col">
                          <div className="flex items-center justify-between flex-shrink-0">
                            <h3 className="text-base font-extrabold text-gray-900 flex items-center gap-2">
                              🔗 ربط الدفعة بتحويل وتأكيدها
                            </h3>
                            <button onClick={() => setLinkOrderModal(null)} className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition">
                              <XCircle size={18} />
                            </button>
                          </div>
                          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm flex-shrink-0">
                            <div className="font-bold text-amber-800">الدفعة المحددة</div>
                            <div className="text-amber-600 text-xs mt-1">{order.customerName} — {order.itemTitle} — {order.amount?.toLocaleString('ar-EG-u-nu-latn')} {order.currency}</div>
                          </div>
                          <p className="text-xs text-gray-500 flex-shrink-0">علّم على تحويل أو أكتر من القائمة (الدفعة ممكن تتدفع بأكتر من تحويل) لحد ما يغطوها، وبعدين اعتمدها. الأقرب (نفس الرقم/المبلغ/الاسم) فوق.</p>
                          {(linkCandidates.total > 0 || linkQuery) && (
                            <input autoComplete="off" value={linkQuery} onChange={e => setLinkQuery(e.target.value)} placeholder="بحث برقم العملية أو المحوِّل أو الاسم أو المبلغ…"
                              className="flex-shrink-0 w-full border border-gray-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-violet-200" />
                          )}
                          <div className="overflow-y-auto flex-1 space-y-2 min-h-0">
                            {availableTransfers.length === 0 && !linkQuery ? (
                              <div className="text-center py-8 text-gray-400 text-sm">لا توجد تحويلات متاحة — أضف تحويلاً أولاً من تبويب "التحويلات"</div>
                            ) : rankedTransfers.length === 0 ? (
                              <div className="text-center py-8 text-gray-400 text-sm">مفيش تحويل بالبحث ده</div>
                            ) : rankedTransfers.map(({ transfer, reasons }) => (
                              <label key={transfer.id}
                                className={`flex w-full cursor-pointer items-center gap-3 text-right border rounded-xl px-4 py-3 transition group ${pickedTransferIds.includes(transfer.id) ? 'border-violet-500 bg-violet-50' : 'border-gray-200 hover:border-violet-400 hover:bg-violet-50'}`}>
                                <input type="checkbox" checked={pickedTransferIds.includes(transfer.id)} className="accent-violet-600"
                                  onChange={() => setPickedTransferIds(list => (list.includes(transfer.id) ? list.filter(id => id !== transfer.id) : [...list, transfer.id]))} />
                                <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 text-sm group-hover:text-violet-700 truncate">{transferSenderLabel(transfer)}</div>
                                    <div className="text-xs text-gray-500 mt-0.5 truncate">{transfer.method}{transfer.reference ? ` · #${transfer.reference}` : ''}</div>
                                    {transfer.note && <div className="text-[10px] text-gray-400 mt-0.5 truncate">{transfer.note}</div>}
                                    {reasons.length > 0 && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {reasons.map(reason => <span key={reason} className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">{reason}</span>)}
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-right flex-shrink-0">
                                    <div className="font-extrabold text-blue-700 text-sm">{Number(transfer.amount).toLocaleString('ar-EG-u-nu-latn')} {transfer.currency}</div>
                                    <div className="text-[10px] text-gray-400">{cairoDay(transfer.receivedOn)}</div>
                                  </div>
                                </div>
                              </label>
                            ))}
                          </div>
                          {(() => {
                            // The tick-boxes' sum against the payment, in piastres; the server refuses what does not cover it (TRANSFERS_SHORT).
                            const cents = (value: number) => Math.round(Number(value) * 100);
                            const chosen = availableTransfers.filter(transfer => pickedTransferIds.includes(transfer.id));
                            const wrongCurrency = chosen.find(transfer => transfer.currency !== order.currency);
                            const chosenCents = chosen.reduce((sum, transfer) => sum + cents(transfer.amount), 0);
                            const restCents = cents(Number(order.amount)) - chosenCents;
                            const covered = !wrongCurrency && chosenCents > 0 && restCents <= 1;
                            const fmt = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');
                            return (
                              <div className="flex-shrink-0 space-y-2 pt-2 border-t border-gray-100">
                                <p className={`flex min-h-[2.25rem] items-center rounded-lg px-3 py-2 text-[11px] font-bold ${wrongCurrency ? 'bg-red-50 text-red-700' : covered ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                                  {wrongCurrency
                                    ? `فيه تحويل بعملة ${wrongCurrency.currency} والدفعة بعملة ${order.currency} — شيله.`
                                    : `المختار ${fmt(chosenCents / 100)} من ${fmt(Number(order.amount))} ${order.currency}${restCents > 1 ? ` — باقي ${fmt(restCents / 100)}` : ''}${restCents < -1 ? ` — الباقي ${fmt(-restCents / 100)} هيتفصل كتحويل حر` : ''}${chosen.length > 1 ? ` (${chosen.length} تحويلات)` : ''}`}
                                </p>
                                <div className="flex gap-2">
                                  <button type="button" disabled={!covered}
                                    onClick={async () => {
                                      try {
                                        await confirmWithTransfer(order, chosen);
                                        await Promise.all([reloadOrders(), reloadSubscribers(), ledger.reload()]);
                                        notify('success', `✅ تم ربط دفعة ${order.customerName} بـ${chosen.length > 1 ? `${chosen.length} تحويلات` : `التحويل #${chosen[0]?.reference || ''}`} وتأكيدها`);
                                        setLinkOrderModal(null);
                                        setOrderReviewTab('accepted');
                                      } catch (error) {
                                        notify('error', error instanceof Error ? error.message : 'تعذر ربط التحويل');
                                      }
                                    }}
                                    className="flex-1 rounded-xl bg-violet-600 py-2.5 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">ربط واعتماد</button>
                                  <button onClick={() => setLinkOrderModal(null)}
                                    className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition">
                                    إلغاء
                                  </button>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })()}

                  {correcting && (
                    <PaymentCorrectionModal
                      mode={correcting.mode}
                      payment={{ id: correcting.row.paymentId || correcting.row.id, amount: Number(correcting.row.amount) || 0, currency: correcting.row.currency,
                        courseId: correcting.row.type === 'course' ? (correcting.row.courseId || correcting.row.itemId) : undefined,
                        bundleId: correcting.row.type === 'bundle' ? (correcting.row.bundleId || correcting.row.itemId) : undefined,
                        paymentMethod: storedMethodOf(correcting.row), branch: correcting.row.branchId, transactionId: correcting.row.transactionId, note: correcting.row.note,
                        at: correcting.row.createdAt, clientName: correcting.row.customerName }}
                      courses={courses} bundles={bundles} notify={notify}
                      onClose={() => setCorrecting(null)}
                      onDone={async () => { await Promise.all([reloadOrders(), reloadSubscribers()]); }}
                    />
                  )}

                  {asking && <PaymentInquiryModal paymentId={asking.id} clientName={asking.customerName} notify={notify} onClose={() => setAsking(null)} />}

                  {showAddTransfer && (
                    <AddTransferModal boxes={paymentBoxes} notify={notify} onClose={() => setShowAddTransfer(false)}
                      onSaved={async () => { setShowAddTransfer(false); setOrderReviewTab('transfers'); await ledger.reload(); }} />
                  )}
                  {editingTransfer && (
                    <AddTransferModal boxes={paymentBoxes} notify={notify} transfer={editingTransfer} onClose={() => setEditingTransfer(null)}
                      onSaved={async () => { setEditingTransfer(null); await ledger.reload(); }} />
                  )}
                </div>
              );
}
