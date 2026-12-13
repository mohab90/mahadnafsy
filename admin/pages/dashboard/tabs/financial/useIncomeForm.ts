import { useCallback, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { SubscriberItem } from '../../../../types';
import { useSiteData } from '../../../../context/SiteDataContext';
import { fetchClientsByIds } from '../../useClientsByIds';
import { pickClients, pickedClient } from './clientPicker';
import { blankPaymentDraft, type PaymentDraft } from '../../../../components/PaymentModal';
import { clientPaymentEntries } from '../../../../lib/clientPaymentEntries';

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
  const { isAdmin, authUser, courses, bundles, recordSubscriberReceipt } = useSiteData();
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
    const entries = clientPaymentEntries(draft, { courses, bundles, idPrefix: 'inc' }) as unknown as Record<string, unknown>[];
    // The whole receipt is saved at once or not at all (13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه»): a refused item
    // saves nothing, and the server's message names the item to fix before saving again.
    const results = entries.length > 1
      ? await recordSubscriberReceipt(sub.id, entries)
      : [await recordSubscriberPayment(sub.id, entries[0])];
    const pending = results.some(result => Boolean(result.approvalRequired));
    notify(
      pending ? 'info' : 'success',
      pending
        ? 'تم تسجيل الدفعة كمعلّقة وتنتظر اعتماد الإدارة المالية.'
        : 'تم تسجيل الدخل وحفظ القيد المحاسبي بنجاح.',
    );
  };

  const openIncomeForm = () => { setIsIncomeFormOpen(true); setIncomeSubjectId(''); setIncomeClient(null); setIncomeDraft(blankPaymentDraft()); };
  const closeIncomeForm = () => { setIsIncomeFormOpen(false); setIncomeSubjectId(''); setIncomeDraft(blankPaymentDraft()); };

  return { isIncomeFormOpen, incomeSubject, incomeDraft, setIncomeDraft, searchIncomeClients, pickIncomeClient, handleAddIncome, openIncomeForm, closeIncomeForm };
}
