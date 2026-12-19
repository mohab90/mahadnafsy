import { useCallback, useEffect, useRef, useState } from 'react';
import { arabicReason } from '../../lib/apiErrorText';
import { extraPaymentEntries } from '../../lib/extraPaymentEntries';
import { cairoDateOnly, cairoDaysAhead } from '../../../shared/cairoDate';
import type { PaymentDraft } from '../../components/PaymentModal';
import { currencyForBranch, currencyLabel } from '../../lib/branchCurrency';
import { createClientPaymentDraft } from '../../lib/clientActionDrafts';
import { mysqlAdmin } from '../../lib/mysqlapi';
import type {
  AuthUser, Bundle, Course, InstallmentPlan, LeadItem, PaymentHistoryEntry,
  StaffMember, SubscriberItem,
} from '../../types';
import { mapServerInstallmentPlan } from './installmentPlanMapper';
import { bookingTierFields } from '../../lib/bookingIdentity';
import { moneyItemsOf, isCoursePayment } from '../../lib/agreedPrice';
import { certificateRequestFields } from '../../components/payment-modal/certificateDetails';
import { DEFAULT_CERT_TYPES } from '../../lib/certificateCatalog';
// The note names the type in words («شهادة المعهد», not «institute»); a type the institute added keeps its own key. No hook: the page is drawn outside the site data too.
/** The certificate's name for the payment's note: one of the built-in types' names. A type the catalogue keys by a code adds nothing — the payment carries the
 *  type and its request, which name it (18 Dec 2026 live test: « | 022» was appended to the staff's note). */
const certificateTypeWords = (type: string) => DEFAULT_CERT_TYPES.find(item => item.key === String(type).toLowerCase())?.label;

interface Params {
  lead?: LeadItem;
  subscriber?: SubscriberItem;
  subscribers: SubscriberItem[];
  staffMembers: StaffMember[];
  /** Resolved once in the context; staffMembers alone is empty for most roles. */
  currentStaff: StaffMember | null;
  authUser?: AuthUser | null;
  courses: Course[];
  bundles: Bundle[];
  /** view_financial: what GET …/installment-plans asks for. */
  canSeePlans: boolean;
  isSaving: boolean;
  setIsSaving: (saving: boolean) => void;
  addSubscriber: (subscriber: SubscriberItem) => Promise<boolean>;
  recordSubscriberPayment: (
    subscriberId: string,
    payment: Record<string, unknown>,
  ) => Promise<unknown>;
  /** Several items saved whole or not at all. */
  recordSubscriberReceipt: (
    subscriberId: string,
    payments: Record<string, unknown>[],
  ) => Promise<unknown>;
  reloadLeads: (opts?: { only?: string[] }) => Promise<unknown>;
  reloadSubscribers: () => Promise<unknown>;
}

interface UnifiedClientBooking {
  paidEGP: number;
  expectedEGP?: number;
  discount?: number;
}

const today = () => cairoDateOnly();

function persistenceError(field: string, error: unknown) {
  window.dispatchEvent(new CustomEvent('site-persist-error', {
    detail: {
      field,
      name: error instanceof Error ? error.message : 'تعذر حفظ العملية',
      reason: arabicReason(error),
    },
  }));
}

export function useUnifiedClientPayments(params: Params) {
  const {
    lead, subscriber, subscribers, currentStaff, courses, bundles,
    canSeePlans, isSaving, setIsSaving, addSubscriber, recordSubscriberPayment, recordSubscriberReceipt,
    reloadLeads,
  } = params;
  const settlementCurrency = currencyForBranch(subscriber?.branch || lead?.branch);
  const settlementLabel = currencyLabel(settlementCurrency);
  const [showLeadPayForm, setShowLeadPayForm] = useState(false);
  const [leadPayDraft, setLeadPayDraft] = useState<PaymentDraft>(() => createClientPaymentDraft({
    courseId: lead?.enrolledCourseId || '',
    currency: currencyForBranch(lead?.branch),
    branch: lead?.branch || '',
    email: lead?.email || '',
  }));
  const [showSubPayForm, setShowSubPayForm] = useState(false);
  const [payModalDraft, setPayModalDraft] = useState<PaymentDraft>(() => createClientPaymentDraft({
    branch: subscriber?.branch,
    email: subscriber?.email,
  }));
  const [showPayDetailModal, setShowPayDetailModal] = useState(false);
  const [serverInstallmentPlans, setServerInstallmentPlans] = useState<InstallmentPlan[]>([]);

  useEffect(() => {
    setLeadPayDraft(current => ({
      ...current,
      currency: currencyForBranch(lead?.branch),
      courseId: lead?.enrolledCourseId || '',
    }));
  }, [lead?.id, lead?.branch, lead?.enrolledCourseId]);

  // Another client starts a draft of their own. The same client whose record was filled in meanwhile (a branch, an e-mail) keeps the one that is open: it was
  // replaced, so a payment opened for a certificate (?pay=cert:…) turned into a course booking.
  const draftOf = useRef(subscriber?.id);
  useEffect(() => {
    const fresh = createClientPaymentDraft({ branch: subscriber?.branch, email: subscriber?.email });
    const sameClient = draftOf.current === subscriber?.id;
    draftOf.current = subscriber?.id;
    setPayModalDraft(current => (sameClient ? { ...current, branch: fresh.branch, email: fresh.email, currency: fresh.currency } : fresh));
  }, [subscriber?.id, subscriber?.branch, subscriber?.email]);

  const refreshInstallmentPlans = useCallback(async () => {
    if (!subscriber?.id || !canSeePlans) {
      setServerInstallmentPlans([]);
      return;
    }
    try {
      const rows = await mysqlAdmin.adminGet<unknown[]>(
        `/admin/subscribers/${subscriber.id}/installment-plans`,
      );
      setServerInstallmentPlans((rows || []).map(mapServerInstallmentPlan));
    } catch {
      setServerInstallmentPlans([]);
    }
  }, [subscriber?.id, canSeePlans]);
  useEffect(() => { void refreshInstallmentPlans(); }, [refreshInstallmentPlans]);

  const leadPayments = lead?.paymentRecords ?? [];
  const leadPaidEGP = leadPayments.reduce(
    (sum, payment) => payment.currency === settlementCurrency ? sum + payment.amount : sum,
    0,
  );
  const enrolledCourse = lead?.enrolledCourseId
    ? courses.find(course => course.id === lead.enrolledCourseId)
    : undefined;
  // No «متبقي» for a lead (QA 32): the list price less what was paid, worked out here, left out the cash discount and the offers, so a lead who paid in
  // full in cash showed 15% owing in red. What a client still owes is the server's (moneyItems), once the lead is a client.
  const subHistory = subscriber?.paymentHistory ?? [];
  const confirmedHistory = subHistory.filter(payment => !payment.status || payment.status === 'paid');
  // One figure for the client's money everywhere on this page (8 Oct 2026:
  // «شوية ظاهر ان المدفوع 700 وشوية 1400 … مينفعش نغلط ابدا في الفلوس»): what
  // each course or track was paid — its payments and «مدفوع قبل السيستم» — and
  // what it still owes, exactly as the online table reads it (the server's moneyItems). The
  // top line used to add up the payment rows alone, certificates and books
  // among them, against the courses' prices; the course lines below counted
  // «مدفوع قبل السيستم» too. Money for anything else is its own line.
  const items = moneyItemsOf(subscriber);
  const subPaidTotals = { EGP: 0, SAR: 0, USD: 0 };
  items.forEach(item => {
    if (item.currency in subPaidTotals) subPaidTotals[item.currency as keyof typeof subPaidTotals] += item.paid;
  });
  const otherPaidTotals = { EGP: 0, SAR: 0, USD: 0 };
  confirmedHistory.filter(payment => !isCoursePayment(payment)).forEach(payment => {
    if (payment.currency in otherPaidTotals) otherPaidTotals[payment.currency] += payment.amount;
  });

  const bookingMap: Record<string, UnifiedClientBooking> = {};
  confirmedHistory.forEach(payment => {
    if (!payment.courseId || payment.currency !== settlementCurrency || !isCoursePayment(payment)) return;
    const booking = bookingMap[payment.courseId] ?? (bookingMap[payment.courseId] = { paidEGP: 0 });
    booking.paidEGP += payment.amount;
    if (payment.isInstallment === false && payment.courseExpected) booking.expectedEGP = payment.courseExpected;
    if (payment.isInstallment === false && payment.discount) booking.discount = payment.discount;
  });
  const settled = items.filter(item => item.currency === settlementCurrency);
  const subExpectedEGP = settled.reduce((sum, item) => sum + item.expected, 0);
  const subRemainingEGP = settled.reduce((sum, item) => sum + item.remaining, 0);
  const todayStr = today();
  const soon3Str = cairoDaysAhead(3);
  const instOverdueCount = serverInstallmentPlans
    .flatMap(plan => plan.entries.filter(entry => !entry.paidAt && entry.dueDate < todayStr)).length;
  const instSoonCount = serverInstallmentPlans
    .flatMap(plan => plan.entries.filter(
      entry => !entry.paidAt && entry.dueDate >= todayStr && entry.dueDate <= soon3Str,
    )).length;

  const handleAddLeadPayment = async (draft: PaymentDraft = leadPayDraft) => {
    const amount = Number(draft.amount);
    if (!lead || !Number.isFinite(amount) || amount <= 0 || isSaving) return;
    setIsSaving(true);
    try {
      const existingSubscriber = subscribers.find(item =>
        item.leadId === lead.id
        || (lead.phone && item.phone === lead.phone)
        || (lead.email && item.email?.toLowerCase() === lead.email.toLowerCase())
      );
      const subscriberId = existingSubscriber?.id || `sub-${Date.now()}`;
      if (!existingSubscriber) {
        const added = await addSubscriber({
          id: subscriberId,
          clientCode: lead.clientCode,
          leadId: lead.id,
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          branch: lead.branch,
          enrolledCourseIds: [],
          courseAccess: {},
          paymentHistory: [],
          status: 'active',
          createdAt: new Date().toISOString(),
        });
        if (!added) throw new Error('يوجد مشترك بنفس الهاتف أو البريد. حدّث الصفحة ثم أعد المحاولة.');
      }
      // Who recorded it. staffMembers is empty for the ten roles that cannot
      // read the staff list — every payment they took was stamped with nobody.
      const recorder = currentStaff;
      await recordSubscriberPayment(subscriberId, {
        id: `pay-${Date.now()}`,
        amount,
        currency: draft.currency,
        paymentType: draft.paymentType || (draft.courseId ? 'course' : 'other'),
        courseId: draft.courseId?.startsWith('bundle:') ? undefined : (draft.courseId || undefined),
        note: draft.note || undefined,
        at: draft.date,
        status: 'paid',
        source: 'staff',
        staffId: recorder?.id,
        staffName: recorder?.name,
      });
      // recordSubscriberPayment already reloaded the clients; of the leads only
      // this one changed (the payment converts it).
      await reloadLeads({ only: [lead.id] });
      setShowLeadPayForm(false);
      setLeadPayDraft(createClientPaymentDraft({
        courseId: lead.enrolledCourseId || '',
        currency: currencyForBranch(lead.branch),
        branch: lead.branch || '',
        email: lead.email || '',
      }));
    } catch (error) {
      persistenceError('payment', error);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePayModalSubmit = async (draft: PaymentDraft) => {
    const amount = Number(draft.amount);
    if (!amount || amount <= 0 || !subscriber) return;
    const isBundle = draft.courseId?.startsWith('bundle:');
    const bundleId = isBundle ? draft.courseId.replace('bundle:', '') : undefined;
    const bundle = bundleId ? bundles.find(item => item.id === bundleId) : undefined;
    const course = !isBundle && draft.courseId
      ? courses.find(item => item.id === draft.courseId)
      : undefined;
    const catalogPrice = bundle
      ? (bundle.price[draft.currency] || 0)
      : course ? (course.price[draft.currency] || 0) : 0;
    const customExpected = Number(draft.customExpected) || 0;
    const discount = draft.discountPct && catalogPrice
      ? Math.round(catalogPrice * Number(draft.discountPct) / 100)
      : 0;
    const expected = customExpected > 0 ? customExpected : Math.max(0, catalogPrice - discount);
    if (draft.bookingType === 'new_booking' && draft.paymentType === 'course' && expected <= 0) {
      persistenceError('payment', new Error(`سعر ${draft.currency} غير مُعرّف للكورس/الباقة؛ عرّف السعر قبل الحفظ.`));
      return;
    }
    const entry: PaymentHistoryEntry = {
      id: `pay-${Date.now()}`,
      amount,
      currency: draft.currency,
      paymentType: draft.paymentType,
      isInstallment: draft.bookingType === 'installment',
      courseId: isBundle ? undefined : (draft.courseId || undefined),
      bundleId,
      // An instalment carries a price only when the desk changed it in the dialog, as on the dashboard; otherwise the server takes
      // the one agreed (api/lib/agreedPrice.js). It was dropped here, so a changed instalment price never reached the server (QA item 7).
      courseExpected: draft.bookingType === 'installment'
        ? (customExpected > 0 ? customExpected : undefined)
        : (expected > 0 ? expected : undefined),
      ...(draft.customPriceOn && customExpected > 0 ? { customPrice: true } : {}),
      // Where the money was taken: the branch the dialog shows (the client's own unless the desk changed it). The server files the
      // payment under the client's branch when none is sent (QA item 7).
      branch: draft.branch || undefined,
      discount: discount || undefined,
      certId: draft.certReqId || undefined,
      certType: draft.certType || undefined,
      ...(draft.paymentType === 'certificate' ? certificateRequestFields(draft) : {}),
      itemTitle: draft.itemTitle || undefined,
      paymentMethod: draft.paymentMethod || undefined,
      fromAccountNumber: draft.fromAccountNumber || undefined,
      senderName: draft.senderName || undefined,
      // The number the desk typed in «رقم العملية» is the payment's transaction number, not text in its note: it
      // used to be joined into the note, so payments.transaction_id stayed empty and the number never appeared
      // as one — not in the payments lists, not in the search, not in the duplicate check, not in the matching
      // against incoming transfers. The column is unique, so only this main payment carries it; the rows added
      // below name it in their notes.
      transactionId: draft.transactionId || undefined,
      source: 'staff',
      note: [
        draft.note || undefined,
        bundle ? `مسار تعليمي: ${bundle.title}` : undefined,
        draft.certType ? certificateTypeWords(draft.certType) : undefined,
      ].filter(Boolean).join(' | ') || undefined,
      at: draft.date,
    };
    // The branch tier and the client's real name (lib/bookingIdentity.ts); the server prices it.
    const tierFields = draft.bookingType === 'new_booking' ? bookingTierFields(draft) : {};
    try {
      // The added rows (a second course, a carnet, a certificate…) are built BEFORE
      // any money is recorded, so a missing price stops the whole save rather than
      // leaving the main payment in and the rest out.
      const extras = extraPaymentEntries(draft, {
        courses, bundles, staff: currentStaff,
        noteParts: [draft.note, draft.transactionId ? `رقم العملية: ${draft.transactionId}` : undefined].filter(Boolean) as string[],
      }).map(extra => ({ ...extra, ...(draft.branch ? { branch: draft.branch } : {}) }));
      const main = { ...entry, ...tierFields } as unknown as Record<string, unknown>;
      // The main payment and its added rows are one receipt, saved whole or not at all (13 Dec 2026, the owner: «خلي كل الإيصال
      // مع بعضه»). A refusal is thrown to the dialog, which shows it and prints no receipt, with nothing recorded (QA item 7).
      if (extras.length) {
        await recordSubscriberReceipt(subscriber.id, [main, ...extras as unknown as Record<string, unknown>[]]);
      } else {
        await recordSubscriberPayment(subscriber.id, main);
      }
      setShowSubPayForm(false);
      setPayModalDraft(createClientPaymentDraft({
        branch: subscriber.branch,
        email: subscriber.email,
      }));
    } catch (error) {
      persistenceError('payment', error);
      // The payment dialog waits on this: swallowed, it printed a receipt for a refused payment.
      throw error;
    }
  };


  const openSubscriberPaymentForm = (opts?: { note?: string; draft?: Partial<PaymentDraft> }) => {
    setPayModalDraft({
      ...createClientPaymentDraft({
        branch: subscriber?.branch,
        email: subscriber?.email,
      }),
      ...(opts?.note ? { note: opts.note } : {}),
      ...(opts?.draft || {}),
    });
    setShowSubPayForm(true);
  };

  // «مدفوع قديم» — a payment made before this system existed. It is a
  // subscriber payment with an older date, so it is the same screen with the
  // note filled in. Its own dialog recorded no payment method at all and
  // stamped today as the date, for a payment that by definition was not made
  // today; the shared screen asks for both.
  const openLegacyPaymentForm = () => openSubscriberPaymentForm({ note: 'مدفوع قديماً' });

  const openLeadPaymentForm = () => {
    setLeadPayDraft(createClientPaymentDraft({
      courseId: lead?.enrolledCourseId || '',
      currency: currencyForBranch(lead?.branch),
      branch: lead?.branch || '',
      email: lead?.email || '',
    }));
    setShowLeadPayForm(true);
  };

  return {
    showLeadPayForm, setShowLeadPayForm, leadPayDraft, setLeadPayDraft,
    showSubPayForm, setShowSubPayForm, payModalDraft, setPayModalDraft,
    showPayDetailModal, setShowPayDetailModal,
    subInstallmentPlans: serverInstallmentPlans,
    todayStr, soon3Str, instOverdueCount, instSoonCount,
    leadPayments, leadPaidEGP, enrolledCourse,
    subHistory, confirmedHistory, subPaidTotals, otherPaidTotals, bookingMap,
    subExpectedEGP, subRemainingEGP,
    settlementCurrency, settlementLabel,
    handleAddLeadPayment, handlePayModalSubmit, openLegacyPaymentForm,
    openSubscriberPaymentForm,
    openLeadPaymentForm,
  };
}
