import { newSubscriberPrice } from '../../../../lib/newSubscriberPrice';
import { useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { blankPaymentDraft, type PaymentDraft } from '../../../../components/PaymentModal';
import { createClientWithPayment } from '../../../../lib/createClientWithPayment';
import { announceRoundsChanged, housingOutcome } from '../../../../lib/daqqiHousing';
import { blankNewSubscriber, type NewSubscriberDraft } from '../NewSubscriberModal';
import type { Bundle, Course } from '../../../../types';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/** «مشترك جديد» on the clients screens — one form for the management, the collection accounts and the Dokki desk: its draft, and the three ways it is saved (it was 110 lines in the 1,000-line screen). */
export function useNewClientForm({ notify, physicalBranchKey, newClientBranch, isCollectionStaff, isDaqqiClientsTab, courses, bundles, reloadSubscribers, reloadPage }: {
  notify: Notify;
  physicalBranchKey: string;
  newClientBranch: string;
  isCollectionStaff: boolean;
  isDaqqiClientsTab: boolean;
  courses: Course[];
  bundles: Bundle[];
  reloadSubscribers: () => Promise<unknown> | void;
  /** Reads the visible page again, when the screen is paged. */
  reloadPage: () => void;
}) {
  const [omNewSubOpen, setOmNewSubOpen] = useState(false);
  const [omNewSubDraft, setOmNewSubDraft] = useState<NewSubscriberDraft>(blankNewSubscriber);
  const [omNewSubSaving, setOmNewSubSaving] = useState(false);
  const omNewSubReset = () => setOmNewSubDraft(blankNewSubscriber());
  // Creating the customer and recording the money in one place, through the
  // endpoint that journals it. This screen used to post the payment itself and
  // the Daqqi desk wrote it onto the subscriber record — two spellings, one of
  // which never reached the books.
  const handleNewCollectionClient = async (draft: PaymentDraft) => {
    const result = await createClientWithPayment(draft, { branch: draft.branch || 'ONLINE_EGYPT', source: 'staff' });
    const housing = housingOutcome([result]);
    if (housing.changed) announceRoundsChanged();
    notify('info', (result.pendingReview
      ? `اتبعت حجز ${(draft.name || '').trim()} للمسئول — هيتضاف ويتسكّن بعد ما يراجع التحويل ويعتمده`
      : `✅ تم إضافة ${(draft.name || '').trim()}`) + housing.text);
  };
  const handleNewDaqqiClient = async (draft: PaymentDraft) => {
    const result = await createClientWithPayment(draft, { branch: draft.branch || physicalBranchKey, source: 'reception' });
    await reloadSubscribers();
    const housing = housingOutcome([result]);
    if (housing.changed) announceRoundsChanged();
    notify(result.approvalRequired || housing.warning ? 'info' : 'success',
      (result.approvalRequired
        ? `✅ تم إضافة ${(draft.name || '').trim()} والدفعة بانتظار اعتماد المالية`
        : `✅ تم إضافة ${(draft.name || '').trim()} بنجاح`) + housing.text);
  };
  // «مشترك جديد» from the management: a login account with its courses and first payment in one call.
  const submitNewAccount = async () => {
    const d = omNewSubDraft;
    if (!d.name.trim() || !d.email.trim() || !d.password.trim()) return;
    setOmNewSubSaving(true);
    try {
      const validCourses = d.courses.filter(c => c.courseId).map(c => ({
        courseId: c.courseId,
        accessType: c.accessType,
        ...(c.accessType === 'limited' && c.videoCount ? { videoCount: String(c.videoCount) } : {}),
        ...(c.customPrice ? { customPrice: Number(c.customPrice) } : {}),
        ...(c.discount ? { discount: Number(c.discount) } : {}),
      }));
      const firstCourse = validCourses[0];
      const firstPaymentAmount = Number(d.amount);
      const accountResult = await mysqlAdmin.createAccount({
        name: d.name.trim(),
        email: d.email.trim(),
        password: d.password,
        phone: d.phone.trim(),
        ...(validCourses.length > 0 ? { courses: validCourses } : {}),
        ...(d.referredBy.trim() ? { referredBy: d.referredBy.trim() } : {}),
        ...(firstPaymentAmount > 0 ? {
          firstPayment: {
            amount: firstPaymentAmount,
            currency: d.currency,
            paymentMethod: d.paymentMethod || undefined,
            date: d.date,
            transactionId: d.transactionId || undefined,
            note: d.note || undefined,
            courseId: firstCourse?.courseId || undefined,
            courseExpected: firstCourse?.customPrice ? Number(firstCourse.customPrice) : undefined,
          },
        } : {}),
      });
      setOmNewSubOpen(false);
      omNewSubReset();
      reloadPage();
      notify(
        'success',
        accountResult.approvalRequired
          ? `✅ تم إنشاء حساب ${d.name.trim()} والدفعة بانتظار اعتماد المالية`
          : `✅ تم إنشاء حساب ${d.name.trim()} بنجاح`
      );
    } catch (err: unknown) {
      notify('error', '❌ فشل إنشاء الحساب: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setOmNewSubSaving(false);
    }
  };
  // The same form from the collection accounts and the Dokki desk, without the login: the client and the
  // first booking go through the booking endpoint (a collection officer's customer still waits for the manager).
  const submitNewBooking = async () => {
    const d = omNewSubDraft;
    const first = d.courses[0];
    const lockedPrice = isCollectionStaff && !isDaqqiClientsTab;
    // The price the booking expects: the one typed, or the list price less the discount — never for a locked desk.
    // The same rule the form shows (lib/newSubscriberPrice.ts): with nothing typed the server takes the catalogue's price, so none is sent.
    let expected = 0;
    if (first?.courseId && !lockedPrice) {
      const item = first.courseId.startsWith('bundle:')
        ? bundles.find(b => b.id === first.courseId.slice(7)) : courses.find(c => c.id === first.courseId);
      const priced = newSubscriberPrice(item, d.currency, first);
      if (Number(first.discount) > 0 && priced.source === 'none') { notify('error', 'مفيش سعر للكورس ده بالعملة دي — اكتب السعر المخصص بدل الخصم.'); return; }
      if (priced.source === 'custom' || priced.source === 'discount') expected = priced.price;
    }
    const draft: PaymentDraft = {
      ...blankPaymentDraft({ branch: newClientBranch, currency: d.currency }),
      name: d.name.trim(), phone: d.phone.trim(),
      courseId: first?.courseId || '', customExpected: expected ? String(expected) : '',
      amount: d.amount, paymentMethod: d.paymentMethod, transactionId: d.transactionId, date: d.date,
      note: [d.note.trim(), d.referredBy.trim() ? `المحوِّل: ${d.referredBy.trim()}` : ''].filter(Boolean).join(' | '),
    };
    setOmNewSubSaving(true);
    try {
      if (isDaqqiClientsTab) await handleNewDaqqiClient(draft); else await handleNewCollectionClient(draft);
      setOmNewSubOpen(false);
      omNewSubReset();
    } catch (err: unknown) {
      notify('error', '❌ تعذر تسجيل المشترك: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setOmNewSubSaving(false);
    }
  };
  return { omNewSubOpen, setOmNewSubOpen, omNewSubDraft, setOmNewSubDraft, omNewSubSaving, omNewSubReset, submitNewAccount, submitNewBooking };
}
