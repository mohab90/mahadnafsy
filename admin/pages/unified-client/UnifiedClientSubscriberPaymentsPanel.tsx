import { itemTitle } from '../../lib/itemTitle';
import React, { Suspense, type Dispatch, type SetStateAction } from 'react';
import { paymentMethodLabel } from '../../../shared/paymentMethods';
import { ModalFallback } from '../../../shared/ui/ModalFallback';
import { CreditCard, FileText, Pencil, Plus, Printer, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';

import type { PaymentDraft } from '../../components/PaymentModal';
import type { Course, PaymentHistoryEntry, PaymentProof, SubscriberItem } from '../../types';
import { moneyItemsOf, moneyLineTitle } from '../../lib/agreedPrice';
import { printReceipt } from '../../lib/printReceipt';
import { clientStatementHtml, openClientStatement } from '../../lib/clientStatement';
import { useSiteData } from '../../context/SiteDataContext';
import { ptLabels } from './constants';
import { UnifiedClientPaymentSummaryPanel } from './UnifiedClientPaymentSummaryPanel';
import type { SettlementCurrency } from '../../lib/branchCurrency';
import { useBranches } from '../../hooks/useBranches';
import { useCanDeleteMoney } from '../../hooks/useCanDelete';
import { TransferProofLink } from '../../components/TransferProofLink';
import { cairoDay } from '../../../shared/cairoDate';

const PaymentModal = React.lazy(() => import('../../components/PaymentModal'));
const AddRefundModal = React.lazy(() => import('../dashboard/tabs/financial/AddRefundModal').then(module => ({ default: module.AddRefundModal })));
const PaymentCorrectionModal = React.lazy(() => import('../../components/PaymentCorrectionModal').then(module => ({ default: module.PaymentCorrectionModal })));

type PaidTotals = { EGP: number; SAR: number; USD: number };
type ReviewAction = 'approve' | 'reject';

type UnifiedClientSubscriberPaymentsPanelProps = {
  subscriber: SubscriberItem;
  courses: Course[];
  clientName: string;
  showSubPayForm: boolean;
  payModalDraft: PaymentDraft;
  setPayModalDraft: Dispatch<SetStateAction<PaymentDraft>>;
  onShowPaymentForm: () => void;
  onClosePaymentForm: () => void;
  onPaymentSubmit: (draft: PaymentDraft) => void | Promise<void>;
  subPaidTotals: PaidTotals;
  subRemainingEGP: number;
  settlementCurrency: SettlementCurrency;
  settlementLabel: string;
  confirmedHistory: PaymentHistoryEntry[];
  subHistory: PaymentHistoryEntry[];
  clientProofs: PaymentProof[];
  clientProofsLoaded: boolean;
  reviewingProofId: string | null;
  reviewerNote: string;
  proofImageUrl: Record<string, string>;
  reviewLoading: boolean;
  setReviewingProofId: Dispatch<SetStateAction<string | null>>;
  setReviewerNote: Dispatch<SetStateAction<string>>;
  loadClientProofs: () => void;
  loadProofImage: (proofId: string) => void;
  handleReviewProof: (proofId: string, action: ReviewAction) => void | Promise<void>;
  bundles?: { id: string; title: string }[];
  notify?: (type: 'success' | 'error' | 'info', text: string) => void;
  /** Editing or deleting a recorded payment is the manager's (api/routes/payment-corrections.js). */
  canCorrectPayments?: boolean;
  onPaymentsChanged?: () => void | Promise<void>;
};

// The payment's number in the institute's series; one waiting for approval is numbered when it is approved.
const coursePayment = (p: PaymentHistoryEntry) => ['', 'course', 'bundle'].includes(String(p.paymentType || '').toLowerCase());
const receiptLabel = (p: PaymentHistoryEntry) => (p.disbursementNo ? `صرف رقم ${p.disbursementNo}` : p.incomeNo ? `إيصال رقم ${p.incomeNo}` : p.status === 'pending' ? 'الرقم بعد الاعتماد' : '');

/** Money counts only once confirmed; a request awaiting approval, a failure or a refund is listed but marked. */
const isConfirmed = (payment: PaymentHistoryEntry) => !payment.status || payment.status === 'paid';
const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: '⏳ بانتظار الاعتماد', cls: 'bg-amber-100 text-amber-800' },
  failed: { label: '❌ فشلت', cls: 'bg-red-100 text-red-700' },
  refunded: { label: '↩ مستردة', cls: 'bg-gray-200 text-gray-700' },
};

export function UnifiedClientSubscriberPaymentsPanel({
  subscriber,
  courses,
  clientName,
  showSubPayForm,
  payModalDraft,
  setPayModalDraft,
  onShowPaymentForm,
  onClosePaymentForm,
  onPaymentSubmit,
  subPaidTotals,
  subRemainingEGP,
  settlementCurrency,
  settlementLabel,
  subHistory,
  clientProofs,
  clientProofsLoaded,
  reviewingProofId,
  reviewerNote,
  proofImageUrl,
  reviewLoading,
  setReviewingProofId,
  setReviewerNote,
  loadClientProofs,
  loadProofImage,
  handleReviewProof,
  bundles = [],
  notify = () => {},
  canCorrectPayments = false,
  onPaymentsChanged = () => {},
}: UnifiedClientSubscriberPaymentsPanelProps) {
  // What a payment is for: its stored name (a certificate's comes named from the server), else its course, else its track — a track's payment showed none.
  const paymentItem = (p: PaymentHistoryEntry) => p.itemTitle || courses.find(c => c.id === p.courseId)?.title || bundles.find(b => b.id === p.bundleId)?.title || '';
  const { currentStaff } = useSiteData();
  const held = moneyItemsOf(subscriber).filter(line => line.currency === settlementCurrency);
  const awaitingCount = subHistory.filter(payment => payment.status === 'pending').length;
  const [correcting, setCorrecting] = React.useState<{ payment: PaymentHistoryEntry; mode: 'edit' | 'void' } | null>(null);
  // «طلب استرداد جديد» from the client's own file (16 Nov 2026 full test: the file had no way to ask for a refund).
  const [refundOpen, setRefundOpen] = React.useState(false);
  // This dialog opened with an empty branch dropdown: it was the one caller that
  // never passed branchOptions at all.
  const branchOptions = useBranches();
  // Correcting a payment stays the managers'; wiping one is the owner's list's:
  // «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  const canDeleteMoney = useCanDeleteMoney();
  return (
    <>
      {subscriber && (
        <button type="button" onClick={() => {
          const html = clientStatementHtml(subscriber, { courses, bundles, staffName: currentStaff?.name, today: cairoDay(new Date().toISOString()) || '' });
          if (!openClientStatement(html)) notify('error', 'المتصفح منع فتح الكشف — اسمح بالنوافذ المنبثقة للسيستم وجرب تاني');
        }}
          className="mb-2 w-full py-2.5 rounded-xl border-2 border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-sm font-bold flex items-center justify-center gap-2">
          <FileText size={16} /> كشف حساب العميل (PDF)
        </button>
      )}
      <button onClick={onShowPaymentForm}
        className="w-full py-3 border-2 border-dashed border-emerald-200 rounded-xl text-emerald-600 hover:bg-emerald-50 text-sm flex items-center justify-center gap-2">
        <Plus size={18} /> حجز أو دفع جديد
      </button>
      {subscriber && (
        <button type="button" onClick={() => setRefundOpen(true)}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-rose-200 py-2.5 text-sm font-bold text-rose-600 hover:bg-rose-50">
          <RotateCcw size={16} /> طلب استرداد جديد
        </button>
      )}
      {refundOpen && subscriber && (
        <Suspense fallback={<ModalFallback />}>
          <AddRefundModal subscriber={subscriber} notify={notify} onClose={() => setRefundOpen(false)}
            onCreated={() => { setRefundOpen(false); onPaymentsChanged(); }} />
        </Suspense>
      )}
      {showSubPayForm && subscriber && (
        <Suspense fallback={<ModalFallback />}>
          <PaymentModal
            mode="subscriber"
            subject={{ id: subscriber.id, name: subscriber.name, nameEn: subscriber.nameEn, phone: subscriber.phone, phone2: subscriber.phone2, coursePlacements: subscriber.coursePlacements, enrolledCourseIds: subscriber.enrolledCourseIds, enrolledBundleIds: subscriber.enrolledBundleIds, paymentHistory: subscriber.paymentHistory || [], customPrices: subscriber.customPrices, priorPaid: subscriber.priorPaid, extraCertificateRequests: subscriber.extraCertificateRequests || [], nationality: subscriber.nationality }}
            draft={payModalDraft}
            setDraft={setPayModalDraft}
            branchOptions={branchOptions}
            onSubmit={onPaymentSubmit}
            onClose={onClosePaymentForm}
          />
        </Suspense>
      )}
      {/* ── Financial Summary Strip ── */}
      <UnifiedClientPaymentSummaryPanel
        totalPaidEGP={subPaidTotals[settlementCurrency]}
        remainingEGP={subRemainingEGP}
        settlementLabel={settlementLabel}
        transactionCount={subHistory.length}
      />

      {/* ── Per-course breakdown cards ── */}
      {/* The server's line for each course or track, as everywhere on this page (1 Dec 2026): the bar added the payment rows up itself, a certificate's fee among them,
          and took the certificate's price for the course's. */}
      {held.length > 0 && (
        <div className="space-y-2 mb-3">
          {held.map(line => {
            const pendingAmount = line.pending;
            const expected = line.expected;
            const pct = expected > 0 ? Math.min(100, Math.round((line.paid / expected) * 100)) : 0;
            const remaining = expected > 0 ? line.remaining : 0;
            return (
              <div key={line.item} className="bg-white border border-gray-100 rounded-xl px-3 py-2.5 shadow-sm">
                <div className="flex items-center justify-between mb-1.5 gap-2">
                  <p className="text-sm font-bold text-gray-800 truncate flex-1">{moneyLineTitle(line)}</p>
                  {pendingAmount > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 shrink-0">⏳ {pendingAmount.toLocaleString('ar-EG-u-nu-latn')} بانتظار الاعتماد</span>}
                  {remaining > 0
                    ? <span className="text-xs font-bold text-red-600 shrink-0">متبقي {remaining.toLocaleString('ar-EG-u-nu-latn')} {settlementLabel}</span>
                    : pendingAmount > 0 && expected === 0
                      ? null
                      : <span className="text-xs font-bold text-emerald-600 shrink-0">✅ مكتمل</span>}
                </div>
                {expected > 0 && (
                  <>
                    <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full transition-all ${pct >= 100 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-red-400'}`} style={{ width: `${pct}%` }} />
                    </div>
                    <p className="text-[10px] text-gray-400 mt-0.5">{line.paid.toLocaleString('ar-EG-u-nu-latn')} من {expected.toLocaleString('ar-EG-u-nu-latn')} {settlementLabel} ({pct}%)</p>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Transaction History ──
          Every recorded payment, not only the confirmed ones. A sales or collection payment is stored «pending»
          until a manager approves it (api/routes/subscriber-payments.js), and this list was built from the
          confirmed ones alone: the tab said «٣ معاملات» and the log showed two, so the rep who had just typed
          the transfer number could not find it. The totals above still count only confirmed money. */}
      {subHistory.length > 0 && (
        <div className="mb-3">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
            سجل المعاملات ({subHistory.length}){awaitingCount > 0 && <span className="mr-2 rounded-full bg-amber-100 px-2 py-0.5 text-amber-700">{awaitingCount} بانتظار الاعتماد</span>}
          </p>
          <div className="space-y-2">
            {[...subHistory].sort((a, b) => {
              const dc = b.at.localeCompare(a.at);
              if (dc !== 0) return dc;
              return subHistory.indexOf(b) - subHistory.indexOf(a);
            }).map(p => (
              <div key={p.id} className={`group flex items-start justify-between rounded-xl border px-4 py-3 transition-colors ${isConfirmed(p) ? 'bg-gray-50 border-gray-100 hover:border-gray-200' : 'bg-amber-50/50 border-amber-200'}`}>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {!isConfirmed(p) && <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${STATUS_BADGE[p.status || '']?.cls || 'bg-gray-100 text-gray-600'}`}>{STATUS_BADGE[p.status || '']?.label || p.status}</span>}
                    <span className={`font-extrabold text-base ${isConfirmed(p) ? 'text-emerald-700' : 'text-amber-700'}`}>{Number(p.amount).toLocaleString('ar-EG-u-nu-latn')} {p.currency === 'EGP' ? 'ج.م' : p.currency === 'SAR' ? 'ر.س' : '$'}</span>
                    {p.paymentType && <span className="text-[10px] font-bold bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">{ptLabels[p.paymentType] || p.paymentType}</span>}
                    {/* «حجز» / «قسط» is a course's or a track's: a certificate payment carries its own label (18 Dec 2026: one read «🆕 حجز»). */}
                    {coursePayment(p) && p.isInstallment === true && <span className="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">💳 قسط</span>}
                    {coursePayment(p) && p.isInstallment === false && <span className="text-[10px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">🆕 حجز</span>}
                    {receiptLabel(p) && <span className="text-[11px] font-extrabold bg-gray-800 text-white px-2 py-0.5 rounded-full">{receiptLabel(p)}</span>}
                  </div>
                  {(paymentItem(p) || p.courseId || p.bundleId) && <p className="text-xs text-gray-500 truncate">{paymentItem(p) || itemTitle(p.courseId || p.bundleId, null, courses, bundles)}</p>}
                  <div className="flex items-center gap-2 flex-wrap text-[10px] text-gray-400">
                    {p.paymentMethod && <span className="bg-gray-100 px-1.5 py-0.5 rounded">{p.paymentMethod}</span>}
                    {p.staffName && <span className="bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded">بواسطة: {p.staffName}</span>}
                    <span>{cairoDay(p.at)}</span>
                    {p.transactionId && <span className="italic">رقم التحويل: #{p.transactionId}</span>}
                    {p.senderName && <span className="italic">المحوّل: {p.senderName}</span>}
                    {p.fromAccountNumber && <span className="italic" dir="ltr">{p.fromAccountNumber}</span>}
                    {p.note && !p.transactionId && <span className="italic">{p.note}</span>}
                  </div>
                </div>
                {/* Action buttons */}
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity mt-1 shrink-0 mr-2">
                  {/* Print receipt — only for money that was confirmed */}
                  {isConfirmed(p) && <button
                    title="طباعة إيصال"
                    onClick={() => {
                      // Straight from the button, one 80 mm slip (lib/printReceipt.ts).
                      const courseName = paymentItem(p);
                      printReceipt({
                        institute: 'معهد الدراسات النفسية', title: 'إيصال دفع', date: cairoDay(p.at) || '',
                        sections: [
                          [{ label: 'العميل:', value: clientName }],
                          [{ label: 'الخدمة:', value: courseName || ptLabels[p.paymentType || ''] || 'دفعة' }, { label: 'النوع:', value: ptLabels[p.paymentType || ''] || '—' },
                            { label: 'وسيلة الدفع:', value: paymentMethodLabel(p.paymentMethod) || '—' }, ...(receiptLabel(p) ? [{ label: 'رقم الإيصال:', value: receiptLabel(p) }] : []), ...(p.transactionId ? [{ label: 'رقم التحويل:', value: p.transactionId }] : [])],
                          [{ label: 'المبلغ:', value: `${Number(p.amount).toLocaleString('ar-EG-u-nu-latn')} ${p.currency || 'EGP'}`, strong: true }, ...(p.staffName ? [{ label: 'بواسطة:', value: p.staffName }] : [])],
                        ],
                        footer: ['mahadnafsy.com'],
                      });
                    }}
                    className="text-amber-500 hover:text-amber-700 hover:bg-amber-50 p-1 rounded-lg transition">
                    <Printer size={14} />
                  </button>}
                  {canCorrectPayments && (
                    <>
                      {/* Words, not bare icons: «اقدر امسح دفعه او اعدل مبلغ دفعه» (8 Oct
                          2026) — they were there, and not seen. Managers only. */}
                      <button type="button" title="تعديل مبلغ أو بيانات الدفعة (للإدارة)" aria-label="تعديل الدفعة" onClick={() => setCorrecting({ payment: p, mode: 'edit' })}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 transition">
                        <Pencil size={12} /> تعديل
                      </button>
                      {canDeleteMoney && (
                        <button type="button" title="مسح الدفعة (للإدارة)" aria-label="مسح الدفعة" onClick={() => setCorrecting({ payment: p, mode: 'void' })}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100 transition">
                          <Trash2 size={12} /> مسح
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subHistory.length === 0 && !showSubPayForm && (
        <div className="text-center py-10 text-gray-400"><CreditCard size={40} className="mx-auto mb-2 text-gray-200" /><p>لا توجد مدفوعات</p></div>
      )}

      {/* ── Payment Proofs (client-uploaded receipts) ── */}
      {subscriber && (
        <div className="mt-4 border-t border-gray-100 pt-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <p className="font-bold text-gray-700 text-sm">إيصالات التحويل</p>
              {(() => {
                const pendingCount = clientProofs.filter(p => p.status === 'PENDING').length;
                return pendingCount > 0 ? <span className="bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">{pendingCount} عالق</span> : null;
              })()}
            </div>
            <button onClick={loadClientProofs} className="text-xs text-primary-600 hover:underline flex items-center gap-1">
              <RefreshCw size={12} /> تحديث
            </button>
          </div>
          {clientProofsLoaded && clientProofs.length === 0 && (
            <p className="text-xs text-gray-400 text-center py-3">لا توجد إيصالات مرسلة</p>
          )}
          {clientProofsLoaded && clientProofs.map(pr => {
            const isReviewing = reviewingProofId === pr.id;
            return (
              <div key={pr.id} className={`rounded-xl border p-3 mb-2 space-y-2 ${pr.status === 'PENDING' ? 'border-amber-200 bg-amber-50/40' : pr.status === 'APPROVED' ? 'border-green-200 bg-green-50/30' : 'border-red-200 bg-red-50/30'}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <p className="font-extrabold text-gray-800">{pr.amount.toLocaleString('ar-EG-u-nu-latn')} {pr.currency === 'EGP' ? 'ج.م' : pr.currency === 'SAR' ? 'ر.س' : '$'}</p>
                    <p className="text-xs text-gray-500">{pr.payment_method} · {pr.submitted_at.slice(0, 10)}{pr.note ? ' · ' + pr.note : ''}</p>
                    {pr.course_title && <p className="text-xs text-gray-400">الكورس: {pr.course_title}</p>}
                  </div>
                  <span className={`font-bold text-[11px] px-2 py-1 rounded-full ${pr.status === 'APPROVED' ? 'bg-green-100 text-green-700' : pr.status === 'REJECTED' ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-600'}`}>
                    {pr.status === 'APPROVED' ? '✅ مُعتمد' : pr.status === 'REJECTED' ? '❌ مرفوض' : '⏳ قيد المراجعة'}
                  </span>
                </div>
                <TransferProofLink url={pr.proof_url} />
                {pr.status === 'PENDING' && !proofImageUrl[pr.id] && !pr.proof_url && (
                  <button onClick={() => loadProofImage(pr.id)} className="text-xs text-primary-600 hover:underline">عرض الصورة</button>
                )}
                {proofImageUrl[pr.id] && (
                  <img src={proofImageUrl[pr.id]} alt="receipt" className="max-h-48 rounded-lg object-contain border border-gray-100" />
                )}
                {pr.reviewer_note && <p className="text-xs text-gray-500">ملاحظة الإدارة: {pr.reviewer_note}</p>}
                {pr.status === 'PENDING' && !isReviewing && (
                  <div className="flex gap-2 pt-1">
                    <button onClick={() => { setReviewingProofId(pr.id); setReviewerNote(''); }} className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition">قبول ✅</button>
                    <button onClick={() => { setReviewingProofId(pr.id); setReviewerNote(''); }} className="flex-1 py-1.5 bg-red-500 hover:bg-red-600 text-white text-xs font-bold rounded-lg transition">رفض ❌</button>
                  </div>
                )}
                {pr.status === 'PENDING' && isReviewing && (
                  <div className="space-y-2 pt-1">
                    <input value={reviewerNote} onChange={e => setReviewerNote(e.target.value)}
                      placeholder="ملاحظة للعميل (اختياري)"
                      className="w-full border border-gray-200 bg-white rounded-lg px-3 py-1.5 text-xs" />
                    <div className="flex gap-2">
                      <button onClick={() => handleReviewProof(pr.id, 'approve')} disabled={reviewLoading}
                        className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold rounded-lg">
                        {reviewLoading ? '...' : '✅ قبول واعتماد الدفعة'}
                      </button>
                      <button onClick={() => handleReviewProof(pr.id, 'reject')} disabled={reviewLoading}
                        className="flex-1 py-1.5 bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white text-xs font-bold rounded-lg">
                        {reviewLoading ? '...' : '❌ رفض'}
                      </button>
                      <button onClick={() => setReviewingProofId(null)} className="px-3 border border-gray-200 rounded-lg text-xs text-gray-500">إلغاء</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {correcting && (
        <Suspense fallback={<ModalFallback />}>
          <PaymentCorrectionModal
            payment={{ ...correcting.payment, clientName }}
            mode={correcting.mode}
            courses={courses}
            bundles={bundles}
            notify={notify}
            onClose={() => setCorrecting(null)}
            onDone={onPaymentsChanged}
          />
        </Suspense>
      )}
    </>
  );
}
