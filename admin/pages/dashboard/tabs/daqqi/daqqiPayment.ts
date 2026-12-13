import type { Bundle, Course, PaymentHistoryEntry } from '../../../../types';
import type { PaymentDraft } from '../../../../components/PaymentModal';
import { certificateRequestFields, extraCertificateFields } from '../../../../components/payment-modal/certificateDetails';

type Prices = { price?: unknown };
const priceIn = (item: Prices | undefined, currency: string): number => {
  const price = item?.price as Record<string, number> | undefined;
  return price?.[currency] || price?.EGP || 0;
};

/**
 * The payment lines a desk payment writes — the main one, then one per extra item — from what was typed (it was inside the 900-line schedule screen, where nothing could test it).
 * A price is sent only when the desk set one on purpose (a final price or a discount), flagged as such: otherwise the server prices the item by its one rule — the client's own
 * price, else their booking's, else the catalogue — and a catalogue figure sent from here was refused (409) for a client whose price had been changed on their page.
 */
export function buildDaqqiPaymentEntries(
  draft: PaymentDraft, amount: number, branch: string, catalogue: { courses: Course[]; bundles: Bundle[] },
): PaymentHistoryEntry[] {
  const catalogueId = draft.courseId;
  const systemPrice = !catalogueId ? 0
    : catalogueId.startsWith('bundle:')
      ? priceIn(catalogue.bundles.find(bundle => bundle.id === catalogueId.replace('bundle:', '')), draft.currency)
      : priceIn(catalogue.courses.find(course => course.id === catalogueId), draft.currency);
  const customExpected = Number(draft.customExpected) || 0;
  const discountPct = Number(draft.discountPct) || 0;
  const courseExpected = customExpected > 0 ? customExpected : (discountPct > 0 && systemPrice > 0 ? Math.round(systemPrice * (1 - discountPct / 100)) : 0);
  const discountNote = discountPct > 0 ? `خصم ${discountPct}%` : (customExpected > 0 && systemPrice > 0 ? `سعر نهائي: ${customExpected}` : '');
  const stamp = Date.now();
  return [
    {
      id: `dq-pay-${stamp}`,
      amount,
      ...(courseExpected > 0 ? { courseExpected, customPrice: true } : {}),
      currency: draft.currency,
      paymentType: draft.paymentType,
      isInstallment: draft.bookingType === 'installment',
      courseId: draft.courseId || undefined,
      // A certificate is paid as a catalogue type or on a request already open, with the name and dates a new request needs (QA item 1: these were dropped,
      // the server refused the payment with CERTIFICATE_TYPE_REQUIRED, and the desk was shown a receipt for money that was never recorded).
      certId: draft.certReqId || undefined,
      certType: draft.certType || undefined,
      ...(draft.paymentType === 'certificate' ? certificateRequestFields(draft) : {}),
      itemTitle: draft.itemTitle || undefined,
      ...(draft.daqqiRoundId ? { daqqiRoundId: draft.daqqiRoundId } : {}),
      note: [draft.note, discountNote].filter(Boolean).join(' | ') || undefined,
      // The typed «رقم العملية» is the payment's transaction number (unique), not note text. Only this main payment carries it.
      transactionId: draft.transactionId || undefined,
      paymentMethod: draft.paymentMethod || undefined,
      fromAccountNumber: draft.fromAccountNumber || undefined,
      senderName: draft.senderName || undefined,
      source: 'daqqi' as const,
      // Taken at the desk, so it is this branch's money — the vault, the branch P&L and the owner's daily report read this column.
      branch,
      at: draft.date,
      status: 'paid',
    } as PaymentHistoryEntry,
    ...(draft.extraItems || []).filter(item => item.amount && Number(item.amount) > 0).map((item, index) => ({
      id: `dq-pay-${stamp}-x${index}`,
      amount: Number(item.amount),
      currency: draft.currency,
      paymentType: item.type,
      // An added certificate is a new request for the course chosen above (lib/extraPaymentEntries.ts does the same on the other screens).
      ...(item.type === 'certificate' && item.certType ? { certType: item.certType, ...extraCertificateFields(draft) } : {}),
      isInstallment: false,
      note: [item.label, draft.note].filter(Boolean).join(' | ') || undefined,
      paymentMethod: draft.paymentMethod || undefined,
      source: 'daqqi' as const,
      branch,
      at: draft.date,
      status: 'paid' as const,
    } as PaymentHistoryEntry)),
  ];
}
