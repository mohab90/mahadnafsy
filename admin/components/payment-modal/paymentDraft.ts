// The draft the payment dialog edits, and an empty one. Imported through components/PaymentModal.tsx by the screens
// that open the dialog, which is why it re-exports them.
import { cairoDateOnly } from '../../../shared/cairoDate';
import { arabicNameProblem, englishNameProblem } from '../../lib/bookingIdentity';
import type { PriceTierKey } from '../../lib/catalogPricing';
import type { PaymentItemType } from '../../types';
import type { SharedPhone } from '../SharedPhonePanel';

// ── Shared draft type ──────────────────────────────────────────────────────
export interface PaymentDraft {
  bookingType: 'new_booking' | 'installment';
  paymentType: PaymentItemType;
  courseId: string;
  customExpected: string;   // override the system price
  discountPct: string;      // % discount
  certType: string;
  certReqId: string;
  /** «غير مصري مقيم في مصر»: prices a NEW certificate from the resident list and is kept on the client. '' = the client's own record. */
  certNationality: '' | 'EGYPTIAN' | 'NON_EGYPTIAN_EGYPT';
  amount: string;
  currency: 'EGP' | 'SAR' | 'USD';
  paymentMethod: string;
  transactionId: string;
  fromAccountNumber: string;
  /** Who sent the transfer (payments.sender_name). */
  senderName: string;
  date: string;
  note: string;
  extraItems: ExtraPayItem[];
  // Lead mode, and 'new' mode, which is a lead-shaped customer who does not
  // exist in the system yet.
  branch?: string;
  email?: string;
  nationalId?: string;
  // 'new' mode only: the person is being created by this form.
  name?: string;
  phone?: string;
  /**
   * «تسكين»: the Dokki round this booking seats the client in. Only a Dokki booking
   * carries one; the server seats them when it records the booking.
   */
  daqqiRoundId?: string;
  /**
   * «اختيار السعر الصح بيكون بعد اختيار الكورس والفرع»: the branch tier a new
   * course booking is priced at, and whether the client gets its discount
   * price (lib/catalogPricing.ts). The server charges the catalogue's figure
   * for it, never a typed one.
   */
  priceTier?: PriceTierKey | '';
  useDiscount?: boolean;
  /**
   * «زر الخصم 5 و10 و15 و20 و25 و30 و40 و50%»: a percentage off the chosen
   * branch's list price, for the main course. The server takes only these
   * (DISCOUNT_PERCENTS in api/lib/priceTiers.js); 0 = none.
   */
  tierDiscountPct?: number;
  /** «سعر مختلف»: the client's own price, in customExpected — set_client_price only. */
  customPriceOn?: boolean;
  /** Why the price differs from the one the site shows — asked of whoever types a price of their own (16 Nov 2026), kept in the payment's note. */
  priceReason?: string;
  /** «اسم العميل الحقيقي عربي ثلاثي … بالانجليزي … تاكيد علي رقم التليفون». */
  nameAr?: string;
  nameEn?: string;
  /** The course's start and end dates a NEW additional certificate states — required (23 Nov 2026), checked by the server too. */
  courseStartDate?: string;
  courseEndDate?: string;
  phoneConfirmed?: boolean;
  /** «رقمين لنفس العميل»: the second number of a client made with the booking. */
  phone2?: string;
  /** «حساب مرتبط»: a new person using a number another client holds — who, how related, why. */
  sharedPhone?: SharedPhone | null;
  /** The carnet or book picked from the catalogue (lib/extraItemsCatalog.ts) — the payment's name. */
  itemTitle?: string;
}

export interface ExtraPayItem {
  type: PaymentItemType;
  label: string;
  amount: string;
  courseId?: string;
  certType?: string;
  discountPct?: string;
  customExpected?: string;
  /** A course added to a tier-priced booking takes the same tier; this is its discount choice. */
  useDiscount?: boolean;
  /**
   * A course added to an INSTALMENT that the client does not hold: it is booked
   * (with its price), not paid as an instalment on a course they never booked.
   */
  newBooking?: boolean;
}

export const blankPaymentDraft = (opts?: {
  courseId?: string; branch?: string; currency?: 'EGP' | 'SAR' | 'USD';
  email?: string;
}): PaymentDraft => ({
  bookingType: 'new_booking',
  paymentType: 'course',
  courseId: opts?.courseId || '',
  customExpected: '',
  discountPct: '',
  certType: '',
  certReqId: '',
  certNationality: '',
  amount: '',
  currency: opts?.currency || 'EGP',
  paymentMethod: '',
  transactionId: '',
  fromAccountNumber: '',
  senderName: '',
  date: cairoDateOnly(),
  note: '',
  extraItems: [],
  branch: opts?.branch,
  email: opts?.email,
  nationalId: '',
  name: '',
  phone: '',
  daqqiRoundId: '',
  priceTier: '',
  useDiscount: false,
  tierDiscountPct: 0,
  nameAr: '',
  nameEn: '',
  courseStartDate: '',
  courseEndDate: '',
  phoneConfirmed: false,
  itemTitle: '',
});

/**
 * The names already on file, offered to a draft that has none yet: the Arabic one from the client's (or the new person's) name, and the English one from the
 * client's file (QA item 9: the dialog filled the Arabic one only, and asked for the English one for every new certificate of a client whose file has it).
 * Offered, not assumed — the desk still confirms them. Only what a draft is missing, and only a name the checks would take.
 */
export function namesOnFile(draft: Pick<PaymentDraft, 'name' | 'nameAr' | 'nameEn'>, subject: { mode: 'lead' | 'subscriber' | 'new'; name?: string; nameEn?: string | null }): Partial<PaymentDraft> {
  const offered: Partial<PaymentDraft> = {};
  const known = String((subject.mode === 'new' ? draft.name : subject.name) || '').trim();
  if (!draft.nameAr && known && !arabicNameProblem(known)) offered.nameAr = known;
  const knownEn = subject.mode === 'new' ? '' : String(subject.nameEn || '').replace(/\s+/g, ' ').trim();
  if (!draft.nameEn && knownEn && !englishNameProblem(knownEn)) offered.nameEn = knownEn;
  return offered;
}
