import { itemTitle } from '../../lib/itemTitle';
import type {
  Bundle, Course,
  ExtraCertificateRequest, ExtraCertificateType,
  LeadItem, PaymentHistoryEntry, StaffMember, SubscriberItem,
} from '../../types';
import type { PaymentDraft } from '../../components/PaymentModal';
import type { TabKey } from './navigation';
import { normBranchId } from './dashboardShared';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { findLeadClient } from '../../lib/leadClients';
import { priceForCurrency } from './dashboardHelpers';
import { announceRoundsChanged, housingOutcome } from '../../lib/daqqiHousing';
import { bookingTierFields } from '../../lib/bookingIdentity';
import { branchNameAr } from '../../constants/branches';
import { certificateRequestFields, extraCertificateFields } from '../../components/payment-modal/certificateDetails';

type Notify = (type: 'success' | 'error' | 'info', msg: string) => void;

/** Each item's answer from a receipt saved whole (the first answer alone when the server sent no list). */
function receiptItems(answer: { status?: string; approvalRequired?: boolean; housed?: string; items?: Array<{ status?: string; approvalRequired?: boolean; housed?: string }> }) {
  const items = answer.items?.length ? answer.items : [answer];
  return items.map((item, index) => ({
    status: item.status || 'pending',
    approvalRequired: item.approvalRequired,
    // Seating is told once, for the whole receipt.
    housed: index === 0 ? (answer.housed ?? item.housed) : item.housed,
  }));
}

// ── handleSubPayment ─────────────────────────────────────────────────────────

interface HandleSubPaymentDeps {
  subPayRow: SubscriberItem | null;
  subscribers: SubscriberItem[];
  bundles: Bundle[];
  courses: Course[];
  recordSubscriberPayment: (
    subscriberId: string,
    payment: Record<string, unknown>,
  ) => Promise<{ status: string; approvalRequired?: boolean; housed?: string }>;
  /** Several items saved whole or not at all (api POST /admin/subscriber-payments/receipt). */
  recordSubscriberReceipt: (
    subscriberId: string,
    payments: Record<string, unknown>[],
  ) => Promise<Array<{ status: string; approvalRequired?: boolean; housed?: string }>>;
  reloadSubscribers: () => Promise<void>;
  notify: Notify;
  currentStaff: StaffMember | null;
}

export async function handleSubPaymentFn(draft: PaymentDraft, deps: HandleSubPaymentDeps): Promise<void> {
  const {
    subPayRow, subscribers, bundles, courses,
    recordSubscriberPayment, recordSubscriberReceipt, reloadSubscribers, notify, currentStaff,
  } = deps;
  if (!subPayRow) return;
  const courseItemsComputed = draft.paymentType === 'course'
    ? [
        { courseId: draft.courseId, amount: draft.amount, customExpected: draft.customExpected, discountPct: draft.discountPct, useDiscount: draft.useDiscount, tierDiscountPct: draft.tierDiscountPct || 0, newBooking: false },
        // The percentage buttons are the main course's; an added course is its tier's price or discount price.
        ...draft.extraItems.filter(i => i.type === 'course').map(i => ({
          courseId: i.courseId || '', amount: i.amount, customExpected: i.customExpected || '', discountPct: i.discountPct || '', useDiscount: i.useDiscount, tierDiscountPct: 0, newBooking: Boolean(i.newBooking),
        })),
      ].filter(item => item.courseId && item.amount)
    : [];
  const subPayDraft = {
    ...draft,
    courseItems: courseItemsComputed,
    transferRef: draft.fromAccountNumber,
    extraItems: draft.extraItems.filter(i => i.type !== 'course'),
  };
  const freshSub = subscribers.find(s => s.id === subPayRow.id) || subPayRow;
  // The transaction number and the transferring account are fields of the payment (payments.transaction_id,
  // payments.from_account), not text in its note: joined into the note they never showed as what they are. The
  // transaction number is unique, so the first payment of the save carries it and the others name it in their notes.
  // The national ID is the client's field, sent with the booking's identity (lib/bookingIdentity.ts), never text in the note: in the note it
  // printed on the receipt and went out with every export of payments (plan item 2.11).
  const noteParts = [subPayDraft.note].filter(Boolean);
  const txnNote = subPayDraft.transactionId ? `رقم العملية: ${subPayDraft.transactionId}` : '';
  const txnFields = { transactionId: subPayDraft.transactionId || undefined, fromAccountNumber: subPayDraft.transferRef || undefined, senderName: subPayDraft.senderName || undefined };
  const isMultiCourse = subPayDraft.paymentType === 'course' && subPayDraft.bookingType === 'new_booking';

  let updated = { ...freshSub };

  if (isMultiCourse) {
    const validItems = subPayDraft.courseItems.filter(item => item.courseId && item.amount);
    if (validItems.length === 0) return;
    const newEntries: PaymentHistoryEntry[] = [];
    for (const [itemIndex, item] of validItems.entries()) {
      const isBundleItem = item.courseId.startsWith('bundle:');
      const bId = isBundleItem ? item.courseId.replace('bundle:', '') : null;
      const bObj = bId ? bundles.find(b => b.id === bId) : null;
      const _bundleCatalog = isBundleItem && bObj ? priceForCurrency(bObj.price, subPayDraft.currency) : 0;
      const _courseCatalog = !isBundleItem && item.courseId ? (courses.find(c => c.id === item.courseId)?.price?.[subPayDraft.currency as 'EGP'|'SAR'|'USD'] || 0) : 0;
      const _catalogPx = isBundleItem ? _bundleCatalog : _courseCatalog;
      const _customExpSub = Number(item.customExpected) || 0;
      const _discPctSub = Number(item.discountPct) || 0;
      const _itemExpected = _customExpSub > 0 ? _customExpSub : (_discPctSub > 0 && _catalogPx > 0 ? Math.round(_catalogPx * (1 - _discPctSub / 100)) : _catalogPx);
      if (_itemExpected <= 0) {
        throw new Error(`سعر ${subPayDraft.currency} غير مُعرّف للكورس/الباقة؛ أدخل السعر النهائي قبل الحفظ.`);
      }
      const entry: PaymentHistoryEntry = {
        id: `pay-${Date.now()}-${item.courseId}`,
        amount: Number(item.amount),
        courseExpected: _itemExpected,
        currency: subPayDraft.currency,
        paymentType: subPayDraft.paymentType,
        isInstallment: false,
        courseId: isBundleItem ? undefined : (item.courseId || undefined),
        bundleId: isBundleItem ? (bId || undefined) : undefined,
        note: [noteParts.join(' | '), itemIndex > 0 ? txnNote : '', isBundleItem && bObj ? `مسار تعليمي: ${bObj.title}` : undefined].filter(Boolean).join(' | ') || undefined,
        // The operation number is unique, so only the first payment carries it; who sent the money and from where
        // is true of every one of them.
        ...(itemIndex === 0 ? txnFields : { fromAccountNumber: txnFields.fromAccountNumber, senderName: txnFields.senderName }),
        paymentMethod: subPayDraft.paymentMethod || undefined,
        at: subPayDraft.date,
        staffId: currentStaff?.id || undefined,
        staffName: currentStaff?.name || undefined,
        status: 'paid',
        ...(subPayDraft.daqqiRoundId ? { daqqiRoundId: subPayDraft.daqqiRoundId } : {}),
        // The branch tier and the client's real name (lib/bookingIdentity.ts); the server prices it.
        ...(subPayDraft.bookingType === 'new_booking' ? bookingTierFields({ ...draft, useDiscount: item.useDiscount, tierDiscountPct: item.tierDiscountPct, customPriceOn: draft.customPriceOn && item.courseId === draft.courseId, customExpected: item.customExpected }) : {}),
      } as PaymentHistoryEntry;
      newEntries.push(entry);
      if (isBundleItem && bObj) {
        const bundleCourseIds = bObj.courses.map((c: { id: string }) => c.id);
        const newIds = [...new Set([...(updated.enrolledCourseIds || []), ...bundleCourseIds])];
        updated = { ...updated, enrolledCourseIds: newIds };
      } else if (item.courseId && !(updated.enrolledCourseIds || []).includes(item.courseId)) {
        updated = { ...updated, enrolledCourseIds: [...(updated.enrolledCourseIds || []), item.courseId] };
      }
    }
    updated = { ...updated, paymentHistory: [...(updated.paymentHistory || []), ...newEntries] };
  } else {
    if (!subPayDraft.amount) return;
    const isBundleSelection = subPayDraft.courseId?.startsWith('bundle:');
    const bundleId = isBundleSelection ? subPayDraft.courseId.replace('bundle:', '') : null;
    const bundle = bundleId ? bundles.find(b => b.id === bundleId) : null;
    const _singleCatalog = isBundleSelection && bundle
      ? ((bundle.price as any)?.[subPayDraft.currency] || 0)
      : (!isBundleSelection && subPayDraft.courseId ? (courses.find(c => c.id === subPayDraft.courseId)?.price?.[subPayDraft.currency as 'EGP'|'SAR'|'USD'] || 0) : 0);
    // The price the desk agreed, as the multi-course path above computes it. This
    // path read the catalogue alone, so a booking at a special price was recorded
    // at list price and the client owed the difference from then on.
    const _singleCustom = Number(subPayDraft.customExpected) || 0;
    const _singleDiscount = Number(subPayDraft.discountPct) || 0;
    const _singleExpected = _singleCustom > 0
      ? _singleCustom
      : (_singleDiscount > 0 && _singleCatalog > 0 ? Math.round(_singleCatalog * (1 - _singleDiscount / 100)) : _singleCatalog);
    if (subPayDraft.bookingType === 'new_booking' && subPayDraft.paymentType === 'course' && _singleExpected <= 0) {
      throw new Error(`سعر ${subPayDraft.currency} غير مُعرّف للكورس/الباقة؛ عرّف السعر قبل الحفظ.`);
    }
    const entry: PaymentHistoryEntry = {
      id: `pay-${Date.now()}`,
      amount: Number(subPayDraft.amount),
      // An instalment carries a price only when the desk changed it in the
      // dialog; otherwise the server takes the one agreed (api/lib/agreedPrice.js).
      courseExpected: subPayDraft.bookingType === 'installment'
        ? (_singleCustom > 0 ? _singleCustom : undefined)
        : (_singleExpected > 0 ? _singleExpected : undefined),
      currency: subPayDraft.currency,
      paymentType: subPayDraft.paymentType,
      // Only a course is paid in instalments. A carnet or a book picked while
      // the dialog stood on «قسط» was recorded as one, and counted as a
      // course instalment: «الفلوس بتتسجل علي انها قسط للكورس».
      isInstallment: subPayDraft.paymentType === 'course' && subPayDraft.bookingType === 'installment',
      courseId: isBundleSelection ? undefined : (subPayDraft.courseId || undefined),
      bundleId: bundleId || undefined,
      certId: subPayDraft.certReqId || undefined,
      certType: subPayDraft.certType || undefined,
      ...(subPayDraft.paymentType === 'certificate' ? certificateRequestFields(subPayDraft) : {}),
      itemTitle: subPayDraft.itemTitle || undefined,
      note: [noteParts.join(' | '), isBundleSelection && bundle ? `مسار تعليمي: ${bundle.title}` : undefined].filter(Boolean).join(' | ') || undefined,
      ...txnFields,
      paymentMethod: subPayDraft.paymentMethod || undefined,
      at: subPayDraft.date,
      staffId: currentStaff?.id || undefined,
      staffName: currentStaff?.name || undefined,
      status: 'paid',
      ...(subPayDraft.customPriceOn && Number(subPayDraft.customExpected) > 0 ? { customPrice: true } : {}),
      ...(subPayDraft.daqqiRoundId ? { daqqiRoundId: subPayDraft.daqqiRoundId } : {}),
    } as PaymentHistoryEntry;
    updated = { ...updated, paymentHistory: [...(updated.paymentHistory || []), entry] };

    // One instalment that covers several courses: each added course its own
    // instalment of what the desk put on it — «لما التحصيل بيحاول يرفع دفع كبيرة
    // تكون مثلا قسط في 3 كورسات … نحدد المبلغ لكام كورس». The added courses
    // were dropped here and only the first was recorded.
    if (subPayDraft.paymentType === 'course' && subPayDraft.bookingType === 'installment') {
      const added = subPayDraft.courseItems.filter(item => item.courseId !== subPayDraft.courseId);
      const addedEntries = added.map((item, index) => {
        const isBundleItem = item.courseId.startsWith('bundle:');
        const itemBundle = isBundleItem ? bundles.find(row => row.id === item.courseId.replace('bundle:', '')) : null;
        const custom = Number(item.customExpected) || 0;
        // A course the client does not hold is BOOKED, with its price — not paid as
        // an instalment on a course they never booked («هيحجز كورس جديد»).
        const bookedPrice = item.newBooking
          ? (custom > 0 ? custom : (() => {
            const catalogue = isBundleItem
              ? priceForCurrency(itemBundle?.price, subPayDraft.currency)
              : (courses.find(c => c.id === item.courseId)?.price?.[subPayDraft.currency as 'EGP' | 'SAR' | 'USD'] || 0);
            const pct = Number(item.discountPct) || 0;
            return pct > 0 && catalogue > 0 ? Math.round(catalogue * (1 - pct / 100)) : catalogue;
          })())
          : 0;
        if (item.newBooking && bookedPrice <= 0) {
          throw new Error(`سعر ${subPayDraft.currency} غير مُعرّف للكورس الجديد؛ اكتب «السعر المتفق عليه» قبل الحفظ.`);
        }
        return {
          id: `pay-${Date.now()}-inst-${index}`,
          amount: Number(item.amount),
          // Its own price only when the desk changed it; otherwise the agreed one (api/lib/agreedPrice.js).
          courseExpected: item.newBooking ? bookedPrice : (custom > 0 ? custom : undefined),
          currency: subPayDraft.currency,
          paymentType: 'course',
          isInstallment: !item.newBooking,
          courseId: isBundleItem ? undefined : item.courseId,
          bundleId: isBundleItem ? item.courseId.replace('bundle:', '') : undefined,
          note: [noteParts.join(' | '), txnNote, itemBundle ? `مسار تعليمي: ${itemBundle.title}` : undefined].filter(Boolean).join(' | ') || undefined,
          paymentMethod: subPayDraft.paymentMethod || undefined,
          at: subPayDraft.date,
          staffId: currentStaff?.id || undefined,
          staffName: currentStaff?.name || undefined,
          status: 'paid',
        } as PaymentHistoryEntry;
      });
      updated = { ...updated, paymentHistory: [...(updated.paymentHistory || []), ...addedEntries] };
      // A course booked new inside the instalment is the client's from now on.
      for (const item of added.filter(row => row.newBooking)) {
        const bundleRow = item.courseId.startsWith('bundle:') ? bundles.find(row => row.id === item.courseId.slice(7)) : null;
        const ids = bundleRow ? bundleRow.courses.map((c: { id: string }) => c.id) : [item.courseId];
        updated = { ...updated, enrolledCourseIds: [...new Set([...(updated.enrolledCourseIds || []), ...ids])] };
      }
    }

    if (subPayDraft.paymentType === 'course') {
      if (isBundleSelection && bundle) {
        const bundleCourseIds = bundle.courses.map((c: { id: string }) => c.id);
        const newIds = [...new Set([...(updated.enrolledCourseIds || []), ...bundleCourseIds])];
        updated = { ...updated, enrolledCourseIds: newIds };
      } else if (!isBundleSelection && subPayDraft.courseId && !(updated.enrolledCourseIds || []).includes(subPayDraft.courseId)) {
        updated = { ...updated, enrolledCourseIds: [...(updated.enrolledCourseIds || []), subPayDraft.courseId] };
      }
    }

    if (subPayDraft.paymentType === 'certificate' && subPayDraft.certReqId) {
      updated = {
        ...updated,
        extraCertificateRequests: (updated.extraCertificateRequests || []).map(req =>
          req.id === subPayDraft.certReqId
            ? { ...req, paidAmount: (req.paidAmount || 0) + Number(subPayDraft.amount) }
            : req
        ),
      };
    }

    if (subPayDraft.paymentType === 'certificate' && subPayDraft.bookingType === 'new_booking' && subPayDraft.certType) {
      const newCertReq: ExtraCertificateRequest = {
        id: `certreq-${Date.now()}`,
        type: subPayDraft.certType as ExtraCertificateType,
        courseId: subPayDraft.courseId || undefined,
        status: 'priced',
        // The certificate's price, not this payment (api/lib/certificatePayments.js).
        price: Number(subPayDraft.customExpected) || Number(subPayDraft.amount),
        paidAmount: Number(subPayDraft.amount),
        currency: subPayDraft.currency,
        requestedAt: subPayDraft.date,
        note: [noteParts.join(' | '), txnNote].filter(Boolean).join(' | ') || undefined,
      };
      updated = {
        ...updated,
        extraCertificateRequests: [...(updated.extraCertificateRequests || []), newCertReq],
      };
    }
  }

  const subExtraEntries: PaymentHistoryEntry[] = (subPayDraft.extraItems || [])
    .filter(i => i.amount && Number(i.amount) > 0)
    .map((i, ix) => ({
      id: `pay-${Date.now()}-xtra-${ix}`,
      amount: Number(i.amount),
      currency: subPayDraft.currency,
      paymentType: i.type,
      ...(i.type === 'certificate' && i.certType ? { certType: i.certType, ...extraCertificateFields(subPayDraft) } : {}),
      isInstallment: false,
      note: [i.label, ...noteParts].filter(Boolean).join(' | ') || undefined,
      paymentMethod: subPayDraft.paymentMethod || undefined,
      at: subPayDraft.date,
    }));
  if (subExtraEntries.length > 0) {
    updated = { ...updated, paymentHistory: [...(updated.paymentHistory || []), ...subExtraEntries] };
  }
  const existingIds = new Set((freshSub.paymentHistory || []).map(payment => payment.id));
  const newEntries = (updated.paymentHistory || []).filter(payment => !existingIds.has(payment.id));
  if (!newEntries.length) throw new Error('No valid payment entries were produced');
  try {
    // Where the money was taken: the branch the dialog shows (the client's own unless the desk changed it). Without it the
    // server files every payment under the client's branch, whatever the desk chose (as the client's page did before QA item 7).
    const placed = newEntries.map(entry => (draft.branch ? { ...entry, branch: draft.branch } : entry) as unknown as Record<string, unknown>);
    // A receipt of several items is saved whole or not at all (13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه»): one item
    // saved one at a time left the first booked when the second was refused.
    const results: Array<{ status: string; approvalRequired?: boolean; housed?: string }> = placed.length > 1
      ? await recordSubscriberReceipt(freshSub.id, placed)
      : [await recordSubscriberPayment(freshSub.id, placed[0])];
    await reloadSubscribers();
    const housing = housingOutcome(results);
    if (housing.changed) announceRoundsChanged();
    notify(
      housing.warning ? 'info' : 'success',
      (results.some(result => result.approvalRequired)
        ? 'تم تسجيل الدفعة كمعلّقة وتنتظر اعتماد الإدارة المالية.'
        : 'تم تسجيل الدفعة والقيد المحاسبي وتحديث الاشتراك بنجاح.') + housing.text,
    );
  } catch (error) {
    notify('error', error instanceof Error ? error.message : 'تعذر تسجيل الدفعة.');
    throw error;
  }
}

// ── handleLeadPayment ────────────────────────────────────────────────────────

interface HandleLeadPaymentDeps {
  leadPayRow: LeadItem | null;
  bundles: Bundle[];
  courses: Course[];
  branchLabelMap: Record<string, string>;
  recordSubscriberPayment: (
    subscriberId: string,
    payment: Record<string, unknown>,
  ) => Promise<{ status: string; approvalRequired?: boolean; housed?: string }>;
  /** Several items saved whole or not at all (api POST /admin/subscriber-payments/receipt). */
  recordSubscriberReceipt: (
    subscriberId: string,
    payments: Record<string, unknown>[],
  ) => Promise<Array<{ status: string; approvalRequired?: boolean; housed?: string }>>;
  reloadLeads: (opts?: { only?: string[] }) => Promise<void>;
  reloadSubscribers: () => Promise<void>;
  notify: Notify;
  currentStaff: StaffMember | null;
  isAdmin: boolean;
  isSalesOnly: boolean;
  isDaqqiManager: boolean;
  isReceptionDaqqi: boolean;
  fetchSalesData: () => Promise<void>;
  setActiveTab: (tab: TabKey) => void;
}
export async function handleLeadPaymentFn(draft: PaymentDraft, deps: HandleLeadPaymentDeps): Promise<void> {
  const {
    leadPayRow, bundles, courses,
    branchLabelMap, recordSubscriberPayment, recordSubscriberReceipt,
    reloadLeads, reloadSubscribers, notify, currentStaff, isAdmin,
    isSalesOnly, isDaqqiManager, isReceptionDaqqi, fetchSalesData, setActiveTab,
  } = deps;
  if (!leadPayRow) return;
  const courseItemsComputed = draft.paymentType === 'course'
    ? [
        { courseId: draft.courseId, amount: draft.amount, customExpected: draft.customExpected, discountPct: draft.discountPct, useDiscount: draft.useDiscount, tierDiscountPct: draft.tierDiscountPct || 0, newBooking: false },
        // The percentage buttons are the main course's; an added course is its tier's price or discount price.
        ...draft.extraItems.filter(i => i.type === 'course').map(i => ({
          courseId: i.courseId || '', amount: i.amount, customExpected: i.customExpected || '', discountPct: i.discountPct || '', useDiscount: i.useDiscount, tierDiscountPct: 0, newBooking: Boolean(i.newBooking),
        })),
      ].filter(item => item.courseId && item.amount)
    : [];
  const leadPayDraft = {
    ...draft,
    courseItems: courseItemsComputed,
    transferRef: draft.fromAccountNumber,
    extraItems: draft.extraItems.filter(i => i.type !== 'course'),
    discountPct: draft.discountPct,
    discountCustom: draft.customExpected,
  };
  const freshLead = leadPayRow;
  const noteParts = [
    leadPayDraft.note,
    leadPayDraft.transactionId,
    leadPayDraft.transferRef ? `تحويل: ${leadPayDraft.transferRef}` : '',
    leadPayDraft.branch ? `فرع: ${branchLabelMap[leadPayDraft.branch] || branchNameAr(leadPayDraft.branch)}` : '',
  ].filter(Boolean);

  // Whether the lead already is a client is asked of the server, not looked up in a list of every client the
  // browser holds (admin/lib/leadClients.ts).
  const existingSub = await findLeadClient(freshLead.id).catch(() => null);
  const now = Date.now();
  const payEntries: Array<Record<string, unknown>> = [];
  if (leadPayDraft.paymentType === 'course') {
    const validItems = leadPayDraft.courseItems.filter(item => item.courseId && Number(item.amount) > 0);
    if (!validItems.length) throw new Error('اختر كورسًا أو باقة وأدخل مبلغًا صحيحًا.');
    validItems.forEach((item, index) => {
      const isBundle = item.courseId.startsWith('bundle:');
      const bundleId = isBundle ? item.courseId.replace('bundle:', '') : '';
      const bundle = bundleId ? bundles.find(row => row.id === bundleId) : null;
      const course = !isBundle ? courses.find(row => row.id === item.courseId) : null;
      const catalogPrice = bundle
        ? ((bundle.price as unknown as Record<string, number>)?.[leadPayDraft.currency] || 0)
        : (course?.price?.[leadPayDraft.currency as 'EGP' | 'SAR' | 'USD'] || 0);
      const customExpected = Number(item.customExpected) || 0;
      const discountPct = Number(item.discountPct) || 0;
      const expected = customExpected > 0
        ? customExpected
        : (discountPct > 0 && catalogPrice > 0 ? Math.round(catalogPrice * (1 - discountPct / 100)) : catalogPrice);
      if (expected <= 0) {
        throw new Error(`سعر ${leadPayDraft.currency} غير مُعرّف للكورس/الباقة؛ أدخل السعر النهائي قبل الحفظ.`);
      }
      const discountNote = discountPct > 0
        ? `خصم ${discountPct}%`
        : (customExpected > 0 && catalogPrice > 0 ? `سعر نهائي: ${customExpected}` : '');
      payEntries.push({
        id: `pay-${now}-${index}`,
        amount: Number(item.amount),
        currency: leadPayDraft.currency,
        paymentType: 'course',
        courseId: isBundle ? undefined : item.courseId,
        bundleId: isBundle ? bundleId : undefined,
        courseExpected: expected,
        isInstallment: leadPayDraft.bookingType === 'installment',
        note: [noteParts.join(' | '), discountNote].filter(Boolean).join(' | ') || undefined,
        paymentMethod: leadPayDraft.paymentMethod || undefined,
        transactionId: leadPayDraft.transactionId || undefined,
        fromAccountNumber: leadPayDraft.transferRef || undefined,
        senderName: leadPayDraft.senderName || undefined,
        at: leadPayDraft.date,
        status: 'paid',
        source: isReceptionDaqqi ? 'reception' : 'staff',
        staffId: currentStaff?.id,
        staffName: currentStaff?.name,
        ...(leadPayDraft.daqqiRoundId ? { daqqiRoundId: leadPayDraft.daqqiRoundId } : {}),
        ...(leadPayDraft.bookingType === 'new_booking' ? bookingTierFields({ ...draft, useDiscount: item.useDiscount, tierDiscountPct: item.tierDiscountPct, customPriceOn: draft.customPriceOn && item.courseId === draft.courseId, customExpected: item.customExpected }) : {}),
      });
    });
  } else {
    const amount = Number(leadPayDraft.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('أدخل مبلغًا صحيحًا أكبر من صفر.');
    payEntries.push({
      id: `pay-${now}`,
      amount,
      currency: leadPayDraft.currency,
      paymentType: leadPayDraft.paymentType,
      courseId: leadPayDraft.courseId || undefined,
      ...(leadPayDraft.paymentType === 'certificate' ? { certType: leadPayDraft.certType || undefined, ...certificateRequestFields(leadPayDraft) } : {}),
      itemTitle: leadPayDraft.itemTitle || undefined,
      isInstallment: false,
      note: noteParts.join(' | ') || undefined,
      paymentMethod: leadPayDraft.paymentMethod || undefined,
      transactionId: leadPayDraft.transactionId || undefined,
      fromAccountNumber: leadPayDraft.transferRef || undefined,
      senderName: leadPayDraft.senderName || undefined,
      at: leadPayDraft.date,
      status: 'paid',
      source: isReceptionDaqqi ? 'reception' : 'staff',
      staffId: currentStaff?.id,
      staffName: currentStaff?.name,
      ...(leadPayDraft.daqqiRoundId ? { daqqiRoundId: leadPayDraft.daqqiRoundId } : {}),
    });
  }
  (leadPayDraft.extraItems || [])
    .filter(item => Number(item.amount) > 0)
    .forEach((item, index) => payEntries.push({
      id: `pay-${now}-extra-${index}`,
      amount: Number(item.amount),
      currency: leadPayDraft.currency,
      paymentType: item.type,
      ...(item.type === 'certificate' && item.certType ? { certType: item.certType, ...extraCertificateFields(leadPayDraft) } : {}),
      note: [item.label, ...noteParts].filter(Boolean).join(' | ') || undefined,
      paymentMethod: leadPayDraft.paymentMethod || undefined,
      transactionId: leadPayDraft.transactionId || undefined,
      fromAccountNumber: leadPayDraft.transferRef || undefined,
      senderName: leadPayDraft.senderName || undefined,
      at: leadPayDraft.date,
      status: 'paid',
      source: isReceptionDaqqi ? 'reception' : 'staff',
      staffId: currentStaff?.id,
      staffName: currentStaff?.name,
    }));

  // The operation number is unique across all payments, so only the first payment of the save carries it, as the
  // client's own payment does (handleSubPaymentFn); the others name it in their notes (noteParts). Every item
  // carried it, so the second was refused and saving again was refused as a duplicate.
  payEntries.forEach((entry, index) => { if (index > 0) delete entry.transactionId; });
  // A lead who already is a client gets no new file, so the ID typed for them rides on the first payment as its own field; the server keeps it
  // on the client (plan item 2.11). A new client gets it with their file (leadDetails below).
  if (leadPayDraft.nationalId && payEntries[0]) payEntries[0].nationalId = leadPayDraft.nationalId;

  const results: Array<{ status: string; approvalRequired?: boolean; housed?: string }> = [];
  try {
    // The first item makes the client; the rest — a carnet, a book, another
    // course — are each a payment of their own on that client. A booking with
    // more than one item was refused outright («تسجيل أكثر من بند دفع في
    // عملية واحدة متوقف مؤقتًا»), so a carnet could not be booked with its course.
    // Every item goes in one receipt, saved whole or not at all (13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه»).
    const leadDetails = {
      email: leadPayDraft.email || freshLead.email,
      nationalId: leadPayDraft.nationalId || undefined,
    };
    if (existingSub) {
      results.push(...(payEntries.length > 1
        ? await recordSubscriberReceipt(existingSub.id, payEntries as unknown as Record<string, unknown>[])
        : [await recordSubscriberPayment(existingSub.id, payEntries[0])]));
    } else if (payEntries.length > 1) {
      const answer = await mysqlAdmin.saveReceipt(
        { lead_id: freshLead.id, subscriber: leadDetails },
        payEntries as unknown as Record<string, unknown>[],
      );
      results.push(...receiptItems(answer));
      // A collection officer's new client waits for review, and the whole receipt with it: every item is booked when the manager approves.
      if (answer.waitingWithRequest) notify('info', 'الإيصال كله اتبعت للمسئول يراجعه — كل البنود هتتسجل على العميل لما يعتمده');
      else if (answer.notSaved) notify('info', 'الحجز اتبعت للمسئول يراجعه — سجّل باقي البنود على العميل بعد ما يتضاف');
    } else {
      results.push(await mysqlAdmin.saveLeadPayment(freshLead.id, payEntries[0], leadDetails) as { status: string; approvalRequired?: boolean; housed?: string });
    }
    // The payment converts this one lead, so only it is fetched again — this
    // downloaded all 27k leads after every payment. recordSubscriberPayment and
    // recordSubscriberReceipt reload the clients themselves; a booking that made a new client needs it here.
    await Promise.all([existingSub ? Promise.resolve() : reloadSubscribers(), reloadLeads({ only: [freshLead.id] })]);
  } catch (error) {
    await Promise.allSettled([reloadSubscribers(), reloadLeads({ only: [freshLead.id] })]);
    notify('error', error instanceof Error ? error.message : 'تعذر تسجيل الدفعة.');
    throw error;
  }

  const _notifCourse = leadPayDraft.paymentType === 'course'
    ? leadPayDraft.courseItems.filter(i => i.courseId && i.amount).map(i => {
        if (i.courseId.startsWith('bundle:')) return bundles.find(b => b.id === i.courseId.replace('bundle:', ''))?.title || '';
        return courses.find(c => c.id === i.courseId)?.title || '';
      }).filter(Boolean).join(' + ')
    : '';
  const _notifAmt = leadPayDraft.paymentType === 'course'
    ? leadPayDraft.courseItems.reduce((s, i) => s + (Number(i.amount) || 0), 0)
    : Number(leadPayDraft.amount);
  const isPendingApproval = results.some(result => result.approvalRequired || result.status === 'pending');
  // A collection account's new customer is not added yet — only asked for.
  const sentForReview = results.some(result => result.status === 'pending_review');
  const housing = housingOutcome(results);
  if (housing.changed) announceRoundsChanged();
  notify(
    housing.warning ? 'info' : 'success',
    (sentForReview
      ? `اتبعت حجز ${freshLead.name} للمسئول — العميل هيتضاف ويتسكّن بعد ما يراجع التحويل ويعتمده.`
      : isPendingApproval
      ? `تم تسجيل دفعة ${freshLead.name} كمعلّقة وتنتظر اعتماد الإدارة المالية.`
      : `تم تسجيل دفعة ${freshLead.name}${_notifCourse ? ' — ' + _notifCourse : ''} | ${_notifAmt.toLocaleString('ar-EG-u-nu-latn')} ${leadPayDraft.currency}`) + housing.text,
  );
  if (leadPayDraft.paymentType === 'course' && !isPendingApproval) {
    const _welcomeEmail = leadPayDraft.email || freshLead.email;
    if (_welcomeEmail && _welcomeEmail.includes('@')) {
      const _courseTitles = leadPayDraft.courseItems
        .filter(i => i.courseId)
        .map(i => itemTitle(i.courseId, null, courses, bundles))
        .filter(Boolean);
      void mysqlAdmin.enrollmentWelcome({
        email: _welcomeEmail,
        name: freshLead.name,
        courseTitle: _courseTitles.join(' + ') || 'الكورس',
        branch: leadPayDraft.branch || freshLead.branch || '',
        courseIds: leadPayDraft.courseItems.filter(i => i.courseId).map(i => i.courseId),
        phone: freshLead.phone || undefined,
      }).catch(() => {});
    }
  }
  if (isSalesOnly || isDaqqiManager || isReceptionDaqqi) void fetchSalesData();
  if (normBranchId(leadPayDraft.branch || freshLead.branch || '') === 'DAQQI' && (isDaqqiManager || isReceptionDaqqi || isAdmin)) {
    setActiveTab('daqqi_clients');
  }
}
