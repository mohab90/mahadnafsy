import type { Bundle, Course, PaymentHistoryEntry } from '../types';
import type { PaymentDraft } from '../components/PaymentModal';
import { bookingTierFields } from './bookingIdentity';
import { certificateRequestFields } from '../components/payment-modal/certificateDetails';
import { extraPaymentEntries } from './extraPaymentEntries';

/**
 * The payments a screen records for one client from the shared payment dialog: the main one, then one per added row.
 * Used by «إضافة دخل» (financial/useIncomeForm.ts) and «التسجيلات» (RegistrationsTab.tsx).
 *
 * QA report, 12 Dec 2026, item 6: both screens built the main payment by hand and dropped fields on the way. The income
 * screen left out the certificate details, so a certificate paid there was refused (no type, no name or dates for a new
 * request); the registrations screen left out the transaction number, the date and whether it was an instalment; and
 * both dropped every added row (a carnet, a book, a second certificate) without a word. The added rows go through
 * lib/extraPaymentEntries.ts, as on the client's page.
 */
export function clientPaymentEntries(
  draft: PaymentDraft,
  deps: {
    courses: Course[]; bundles: Bundle[]; staff?: { id?: string; name?: string } | null; now?: number;
    /** The id's prefix (`inc` for the income screen). */
    idPrefix?: string;
    /** The branch the money is booked to, where the screen sets one. */
    branch?: string;
  },
): PaymentHistoryEntry[] {
  const now = deps.now ?? Date.now();
  const main = {
    id: `${deps.idPrefix || 'pay'}-${now}`,
    amount: Number(draft.amount) || 0,
    currency: draft.currency,
    note: draft.note || undefined,
    // The transaction number is a field of the payment (unique), not note text. Only the main payment carries it; the
    // added rows name it in their notes.
    transactionId: draft.transactionId || undefined,
    paymentMethod: draft.paymentMethod || undefined,
    fromAccountNumber: draft.fromAccountNumber || undefined,
    senderName: draft.senderName || undefined,
    source: 'staff' as const,
    paymentType: draft.paymentType || 'course',
    courseId: draft.courseId?.startsWith('bundle:') ? undefined : (draft.courseId || undefined),
    bundleId: draft.courseId?.startsWith('bundle:') ? draft.courseId.slice(7) : undefined,
    courseExpected: Number(draft.customExpected) || undefined,
    isInstallment: draft.bookingType === 'installment',
    // A certificate is paid as a catalogue type or on a request already open, with the name and dates a new request needs.
    ...(draft.paymentType === 'certificate'
      ? { certId: draft.certReqId || undefined, certType: draft.certType || undefined, ...certificateRequestFields(draft) }
      : {}),
    itemTitle: draft.itemTitle || undefined,
    ...(deps.branch ? { branch: deps.branch } : {}),
    at: draft.date,
    // The branch tier and the client's real name (lib/bookingIdentity.ts); the server prices it.
    ...(draft.bookingType === 'new_booking' ? bookingTierFields(draft) : {}),
  } as PaymentHistoryEntry;
  const noteParts = [draft.note, draft.transactionId ? `رقم العملية: ${draft.transactionId}` : ''].filter(Boolean) as string[];
  const extras = extraPaymentEntries(draft, { courses: deps.courses, bundles: deps.bundles, staff: deps.staff, noteParts, now })
    .map(entry => ({ ...entry, fromAccountNumber: main.fromAccountNumber, senderName: main.senderName, ...(deps.branch ? { branch: deps.branch } : {}) }));
  return [main, ...extras];
}
