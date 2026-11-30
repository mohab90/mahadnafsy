import { useCallback, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { PaymentHistoryEntry, SubscriberItem } from '../../../../types';
import { useSiteData } from '../../../../context/SiteDataContext';
import { fetchClientsByIds } from '../../useClientsByIds';
import { pickClients, pickedClient } from './clientPicker';
import { blankPaymentDraft, type PaymentDraft } from '../../../../components/PaymentModal';
import { bookingTierFields } from '../../../../lib/bookingIdentity';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type RecordPayment = (subscriberId: string, entry: Record<string, unknown>) => Promise<{ approvalRequired?: boolean }>;

/**
 * «إضافة دخل»: a customer payment like any other, in the shared payment dialog. The client is searched on the server while the person types (any of the thousands, not the first 500 the screen held)
 * and the one picked is read; PaymentModal owns closing and the receipt, this only saves.
 */
export function useIncomeForm(branchFilter: string | undefined, recordSubscriberPayment: RecordPayment, notify: NotifyFn) {
  const [isIncomeFormOpen, setIsIncomeFormOpen] = useState(false);
  const [incomeSubjectId, setIncomeSubjectId] = useState('');
  const [incomeDraft, setIncomeDraft] = useState<PaymentDraft>(blankPaymentDraft);
  const [incomeClient, setIncomeClient] = useState<SubscriberItem | null>(null);

  // The accounts record the income without reading the clients' files: the id, the code and the name (clientPicker.ts). What the client holds and owes is the dialog's
  // own question (lib/clientMoney.ts).
  const { isAdmin, authUser } = useSiteData();
  const readsClients = isAdmin || authUser?.permissions === '*'
    || (Array.isArray(authUser?.permissions) && ['view_subscribers', 'manage_daqqi'].some(key => (authUser.permissions as string[]).includes(key)));

  const searchIncomeClients = useCallback(async (term: string) => {
    if (!readsClients) return pickClients(term, branchFilter);
    const query = new URLSearchParams({ limit: '30', branch: branchFilter || '' });
    if (term) query.set('q', term);
    const rows = await mysqlAdmin.adminGet<SubscriberItem[]>(`/staff/subscribers?${query.toString()}`);
    return rows.map(row => ({ id: row.id, name: row.name, clientCode: row.clientCode }));
  }, [branchFilter, readsClients]);
  const pickIncomeClient = (id: string) => {
    setIncomeSubjectId(id);
    setIncomeClient(null);
    if (id) (readsClients ? fetchClientsByIds([id]) : pickedClient(id)).then(rows => setIncomeClient(rows[0] ?? null)).catch(() => setIncomeClient(null));
  };
  const incomeSubject = (() => {
    const sub = incomeClient;
    if (!sub) return { id: incomeSubjectId, name: '' };
    return {
      id: sub.id, name: sub.name, phone: sub.phone, email: sub.email, branch: sub.branch,
      enrolledCourseIds: sub.enrolledCourseIds,
      paymentHistory: sub.paymentHistory,
      extraCertificateRequests: sub.extraCertificateRequests,
    };
  })();

  const handleAddIncome = async (draft: PaymentDraft) => {
    const sub = incomeClient;
    if (!sub) throw new Error('اختر العميل أولاً');
    const entry: PaymentHistoryEntry = {
      id: `inc-${Date.now()}`,
      amount: Number(draft.amount) || 0,
      currency: draft.currency,
      note: draft.note || undefined,
      // The transaction number is a field of the payment (unique), not note text.
      transactionId: draft.transactionId || undefined,
      paymentMethod: draft.paymentMethod || undefined,
      fromAccountNumber: draft.fromAccountNumber || undefined,
      senderName: draft.senderName || undefined,
      source: 'staff' as const,
      paymentType: draft.paymentType,
      courseId: draft.courseId?.startsWith('bundle:') ? undefined : (draft.courseId || undefined),
      bundleId: draft.courseId?.startsWith('bundle:') ? draft.courseId.slice(7) : undefined,
      courseExpected: Number(draft.customExpected) || undefined,
      isInstallment: draft.bookingType === 'installment',
      at: draft.date,
    };
    // The branch tier and the client's real name (lib/bookingIdentity.ts); the server prices it.
    const tierFields = draft.bookingType === 'new_booking' ? bookingTierFields(draft) : {};
    const result = await recordSubscriberPayment(sub.id, { ...entry, ...tierFields } as unknown as Record<string, unknown>);
    notify(
      result.approvalRequired ? 'info' : 'success',
      result.approvalRequired
        ? 'تم تسجيل الدفعة كمعلّقة وتنتظر اعتماد الإدارة المالية.'
        : 'تم تسجيل الدخل وحفظ القيد المحاسبي بنجاح.',
    );
  };

  const openIncomeForm = () => { setIsIncomeFormOpen(true); setIncomeSubjectId(''); setIncomeClient(null); setIncomeDraft(blankPaymentDraft()); };
  const closeIncomeForm = () => { setIsIncomeFormOpen(false); setIncomeSubjectId(''); setIncomeDraft(blankPaymentDraft()); };

  return { isIncomeFormOpen, incomeSubject, incomeDraft, setIncomeDraft, searchIncomeClients, pickIncomeClient, handleAddIncome, openIncomeForm, closeIncomeForm };
}
