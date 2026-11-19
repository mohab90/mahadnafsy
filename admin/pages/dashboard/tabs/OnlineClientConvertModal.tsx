import { Modal } from '../../../../shared/ui/Modal';
import type { SubscriberItem } from '../../../types';
import { REFUND_METHOD_CODES, paymentMethodLabel } from '../../../../shared/paymentMethods';
import { isCollected } from '../../../lib/money';
import { cairoDay } from '../../../../shared/cairoDate';
import { ProblemTicketForm } from './ProblemTicketForm';
import { CoursePlacementForm } from './CoursePlacementForm';
import { useStaticData } from '../../../context/siteDataSlices';
import { usePaymentBoxes } from '../../../lib/paymentMethods';

export type OnlineClientConvertType = 'active' | 'finished' | 'paused' | 'refunded' | 'daqqi' | 'leads' | 'online' | 'local' | 'saudi' | 'intl' | 'ticket' | 'course' | '';
const MARKET_OPTIONS = [
  { key: 'local' as const, label: '🇪🇬 محلي (جنيه)', cls: 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100' },
  { key: 'saudi' as const, label: '🇸🇦 سعودي (ريال)', cls: 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100' },
  { key: 'intl' as const, label: '🌍 دولي (دولار)', cls: 'bg-cyan-50 border-cyan-200 text-cyan-700 hover:bg-cyan-100' },
];

type OnlineClientConvertModalProps = {
  row: SubscriberItem;
  convertType: OnlineClientConvertType;
  setConvertType: (value: OnlineClientConvertType) => void;
  attendedLive: boolean;
  setAttendedLive: (value: boolean) => void;
  gotCert: boolean;
  setGotCert: (value: boolean) => void;
  pauseReason: string;
  setPauseReason: (value: string) => void;
  refundReason: string;
  setRefundReason: (value: string) => void;
  refundAmount: string;
  setRefundAmount: (value: string) => void;
  refundMethod: string;
  setRefundMethod: (value: string) => void;
  /**
   * What the refund is against: a payment id, or `course:<item>` for a course with no recorded payment (old bookings
   * have none) — then `refundMethod` is the box the money leaves from.
   */
  refundPaymentId: string;
  setRefundPaymentId: (value: string) => void;
  saving: boolean;
  isDaqqiClientsTab: boolean;
  /** Which of «محلي / سعودي / دولي» the client is in now; null for a branch client. */
  currentMarket: 'local' | 'saudi' | 'intl' | null;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
  /** After a course was placed in another branch: the lists are read again. */
  onPlacementsChanged?: () => void | Promise<void>;
};

export function OnlineClientConvertModal({
  row,
  convertType,
  setConvertType,
  attendedLive,
  setAttendedLive,
  gotCert,
  setGotCert,
  pauseReason,
  setPauseReason,
  refundReason,
  setRefundReason,
  refundAmount,
  setRefundAmount,
  refundMethod,
  setRefundMethod,
  refundPaymentId,
  setRefundPaymentId,
  saving,
  isDaqqiClientsTab,
  currentMarket,
  onClose,
  onConfirm,
  notify,
  onPlacementsChanged,
}: OnlineClientConvertModalProps) {
  const { courses, bundles, content } = useStaticData();
  const boxes = usePaymentBoxes(content['finance.payment_methods']);
  const withoutPayment = refundPaymentId.startsWith('course:');
  const refundItems = [
    ...(row.enrolledBundleIds || []).map(id => ({ key: `bundle:${id}`, title: bundles.find(bundle => bundle.id === id)?.title || 'مسار' })),
    ...(row.enrolledCourseIds || []).map(id => { const course = courses.find(entry => entry.id === id); return { key: id, title: course?.titleAr || course?.title || 'كورس' }; }),
  ];
  const disabled = saving
    || (convertType === 'paused' && !pauseReason.trim())
    || (convertType === 'refunded' && (!refundReason.trim() || !refundPaymentId || (withoutPayment && (!refundMethod || !(Number(refundAmount) > 0)))))
    || convertType === '';

  return (
    // No Modal footer here: the buttons only exist once a type is chosen, and
    // they belong with the step that shows them.
    <Modal open onClose={onClose} title="🔄 تحويل العميل" subtitle={row.name} size="sm">
        <div>
          {!convertType ? (
            <div className="space-y-2">
              <p className="text-sm font-bold text-gray-700 mb-3">اختر نوع التحويل:</p>
              {([
                // «تحويل جزئي لكورس معين»: one course of the client to another branch, not the whole client.
                { key: 'course' as const, label: '🧩 تحويل كورس معيّن لفرع تاني (جزئي) — العميل يفضل في الاتنين', cls: 'bg-teal-50 border-teal-300 text-teal-800 hover:bg-teal-100' },
                // «محلي / سعودي / دولي» — every market but the one they are in.
                ...(isDaqqiClientsTab ? [] : MARKET_OPTIONS.filter(option => option.key !== currentMarket)),
                // «لما بحول عميل لمنتهي وعاوز ارجعه نشط»: a client who is finished, paused or refunded is offered «نشط» — and not
                // the status they already are (the button used to read «منتهي» on a client who was already finished).
                ...(['finished', 'paused', 'refunded', 'refund_pending'].includes(String(row.clientStatus || ''))
                  ? [{ key: 'active' as const, label: '🔄 رجوع لنشط', cls: 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100' }] : []),
                ...(row.clientStatus === 'finished' ? [] : [{ key: 'finished' as const, label: '✅ منتهي', cls: 'bg-green-50 border-green-200 text-green-700 hover:bg-green-100' }]),
                ...(row.clientStatus === 'paused' ? [] : [{ key: 'paused' as const, label: '⏸ متوقف', cls: 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100' }]),
                { key: 'refunded' as const, label: '↩️ استرداد', cls: 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100' },
                { key: 'leads' as const, label: '👥 عملاء محتملين', cls: 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100' },
                isDaqqiClientsTab
                  ? { key: 'online' as const, label: '🌐 تحويل لأونلاين', cls: 'bg-teal-50 border-teal-200 text-teal-700 hover:bg-teal-100' }
                  : { key: 'daqqi' as const, label: '🏢 فرع الدقي', cls: 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100' },
                { key: 'ticket' as const, label: '🎫 مشكلة أو شكوى — لخدمة العملاء أو الإدارة (العميل يفضل مكانه)', cls: 'bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100' },
              ] as { key: Exclude<OnlineClientConvertType, ''>; label: string; cls: string }[]).map(option => (
                <button key={option.key} onClick={() => setConvertType(option.key)}
                  className={`w-full border rounded-xl px-4 py-2.5 text-sm font-bold transition ${option.cls}`}>
                  {option.label}
                </button>
              ))}
            </div>
          ) : convertType === 'course' ? (
            <CoursePlacementForm row={row} onBack={() => setConvertType('')}
              onDone={(type, text, changed) => { notify(type, text); if (changed) void onPlacementsChanged?.(); if (type === 'success') onClose(); }} />
          ) : convertType === 'ticket' ? (
            <ProblemTicketForm subscriberId={row.id} onBack={() => setConvertType('')}
              onDone={(type, text) => { notify(type, text); if (type === 'success') onClose(); }} />
          ) : (
            <div className="space-y-3">
              {convertType === 'finished' && (
                <>
                  <p className="text-sm font-bold text-gray-700 mb-1">هل حضر العميل اللايف؟</p>
                  <div className="flex gap-2">
                    <button onClick={() => setAttendedLive(true)} className={`flex-1 border rounded-xl px-3 py-2 text-sm font-bold transition ${attendedLive ? 'bg-green-600 text-white border-green-600' : 'border-gray-200 hover:bg-gray-50'}`}>✅ نعم</button>
                    <button onClick={() => setAttendedLive(false)} className={`flex-1 border rounded-xl px-3 py-2 text-sm font-bold transition ${!attendedLive ? 'bg-gray-600 text-white border-gray-600' : 'border-gray-200 hover:bg-gray-50'}`}>❌ لا</button>
                  </div>
                  <p className="text-sm font-bold text-gray-700 mb-1">هل استلم العميل شهادته؟</p>
                  <div className="flex gap-2">
                    <button onClick={() => setGotCert(true)} className={`flex-1 border rounded-xl px-3 py-2 text-sm font-bold transition ${gotCert ? 'bg-green-600 text-white border-green-600' : 'border-gray-200 hover:bg-gray-50'}`}>✅ نعم</button>
                    <button onClick={() => setGotCert(false)} className={`flex-1 border rounded-xl px-3 py-2 text-sm font-bold transition ${!gotCert ? 'bg-gray-600 text-white border-gray-600' : 'border-gray-200 hover:bg-gray-50'}`}>❌ لا</button>
                  </div>
                </>
              )}
              {convertType === 'paused' && (
                <>
                  <label className="block text-sm font-bold text-gray-700 mb-1">سبب التوقف:</label>
                  <textarea value={pauseReason} onChange={event => setPauseReason(event.target.value)}
                    rows={3} placeholder="اكتب سبب التوقف..."
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-200 resize-none" />
                </>
              )}
              {convertType === 'refunded' && (
                <>
                  {/* From one of the client's payments, or — for old bookings with no payment recorded — from a course
                      alone. The request lands in «طلبات الاسترداد» for approval either way. */}
                  <label className="block text-sm font-bold text-gray-700 mb-1">الاسترداد من: <span className="text-red-500">*</span></label>
                  <select value={refundPaymentId} onChange={event => {
                    setRefundPaymentId(event.target.value);
                    const chosen = (row.paymentHistory || []).find(payment => payment.id === event.target.value);
                    if (chosen) setRefundAmount(String(chosen.amount));
                    setRefundMethod('');
                  }}
                    className="mb-2 w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-200 bg-white">
                    <option value="">— اختار الدفعة أو الكورس —</option>
                    {(row.paymentHistory || []).filter(isCollected).map(payment => (
                      <option key={payment.id} value={payment.id}>
                        {payment.amount.toLocaleString('ar-EG-u-nu-latn')} {payment.currency || 'EGP'} — {cairoDay(payment.at)}{payment.paymentMethod ? ` — ${payment.paymentMethod}` : ''}
                      </option>
                    ))}
                    {refundItems.map(item => (
                      <option key={item.key} value={`course:${item.key}`}>بدون دفعة مسجّلة — {item.title}</option>
                    ))}
                  </select>
                  <label className="block text-sm font-bold text-gray-700 mb-1">سبب الاسترداد: <span className="text-red-500">*</span></label>
                  <textarea value={refundReason} onChange={event => setRefundReason(event.target.value)}
                    rows={3} placeholder="اكتب سبب الاسترداد..."
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-200 resize-none" />
                  <label className="block text-sm font-bold text-gray-700 mb-1 mt-2">{withoutPayment ? 'المبلغ المطلوب للاسترداد:' : 'المبلغ المطلوب للاسترداد (بعملة الدفعة، لحد قيمتها):'}</label>
                  <input type="number" min="0" value={refundAmount} onChange={event => setRefundAmount(event.target.value)}
                    placeholder="0"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-200" />
                  <label className="block text-sm font-bold text-gray-700 mb-1 mt-2">{withoutPayment ? <>الخزنة اللي الفلوس هتخرج منها: <span className="text-red-500">*</span></> : 'طريقة تحويل الاسترداد:'}</label>
                  <select value={refundMethod} onChange={event => setRefundMethod(event.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-200 bg-white">
                    <option value="">{withoutPayment ? 'اختار الخزنة...' : 'اختر الطريقة (اختياري)'}</option>
                    {withoutPayment
                      ? boxes.map(name => <option key={name} value={name}>{name}</option>)
                      : REFUND_METHOD_CODES.map(code => (
                        <option key={code} value={code}>{paymentMethodLabel(code)}</option>
                      ))}
                  </select>
                </>
              )}
              {convertType === 'active' && (
                <p className="text-sm text-gray-600 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  هيرجع العميل «نشط» ويظهر في تاب «النشطين» تاني. هل أنت متأكد؟
                </p>
              )}
              {convertType === 'leads' && (
                <p className="text-sm text-gray-600 bg-purple-50 border border-purple-200 rounded-xl px-3 py-2">
                  سيتم نقل هذا العميل بشكل مباشر إلى صفحة العملاء المحتملين وحذفه من عملاء الأونلاين. هل أنت متأكد؟
                </p>
              )}
              {convertType === 'daqqi' && (
                <p className="text-sm text-gray-600 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">
                  سيتم تحويل هذا العميل إلى فرع الدقي. هل أنت متأكد؟
                </p>
              )}
              {(convertType === 'local' || convertType === 'saudi' || convertType === 'intl') && (
                <p className="text-sm text-gray-600 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2">
                  سيتم نقل العميل إلى تاب «{MARKET_OPTIONS.find(option => option.key === convertType)?.label}» ويفضل فيه حتى لو دفع بعملة تانية. هل أنت متأكد؟
                </p>
              )}
              {convertType === 'online' && (
                <p className="text-sm text-gray-600 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2">
                  سيتم تحويل هذا العميل من فرع الدقي إلى الأونلاين. هل أنت متأكد؟
                </p>
              )}
              <div className="flex items-center gap-2 mt-2">
                <button onClick={() => setConvertType('')} className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm hover:bg-gray-50">رجوع</button>
                <button disabled={disabled} onClick={onConfirm}
                  className="flex-1 bg-orange-600 text-white rounded-xl px-3 py-2 text-sm font-bold hover:bg-orange-700 disabled:opacity-50 transition">
                  {saving ? '⏳...' : '✅ تأكيد التحويل'}
                </button>
              </div>
            </div>
          )}
        </div>
    </Modal>
  );
}
