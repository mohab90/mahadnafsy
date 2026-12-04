import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { mysqlAdmin } from '../lib/mysqlapi';
import { PaymentCorrectionModal } from './PaymentCorrectionModal';

type StaffPayment = {
  id: string; amount: number; currency: string | null; course_id: string | null; bundle_id: string | null; payment_method: string | null;
  date: string | null; note: string | null; transaction_id: string | null; status: string | null; branch: string | null; client_name: string | null;
};

/**
 * «طلب تعديل» answered by the employee who recorded the payment (4 Dec 2026, the owner): while the payment waits for review they correct it themselves;
 * once it is confirmed the server refuses (CONFIRMED_LOCKED) and the button says so.
 */
export function AskedPaymentEdit({ paymentId, notify }: {
  paymentId: string;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [payment, setPayment] = useState<StaffPayment | null>(null);
  const [loading, setLoading] = useState(false);

  const open = async () => {
    setLoading(true);
    try {
      const answer = await mysqlAdmin.adminGet<{ payment: StaffPayment }>(`/staff/me/payments/${encodeURIComponent(paymentId)}`);
      if (String(answer.payment.status || '').toLowerCase() !== 'pending') {
        notify('info', 'الدفعة دي اتأكدت — التعديل عليها اتقفل');
        return;
      }
      setPayment(answer.payment);
    } catch (error) {
      notify('error', (error as Error).message || 'مش قادر أفتح الدفعة');
    } finally { setLoading(false); }
  };

  return (
    <>
      <button type="button" onClick={() => void open()} disabled={loading}
        className="mt-1 mr-2 inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 hover:underline disabled:opacity-50">
        <Pencil size={10} /> {loading ? 'بيفتح…' : 'عدّل الدفعة'}
      </button>
      {payment && (
        <PaymentCorrectionModal mode="edit" notify={notify} onClose={() => setPayment(null)}
          onDone={() => { setPayment(null); notify('success', 'اتعدّلت الدفعة — المحاسب هيشوف التعديل'); }}
          payment={{
            id: payment.id, amount: Number(payment.amount), currency: payment.currency || 'EGP',
            courseId: payment.course_id || undefined, bundleId: payment.bundle_id || undefined,
            paymentMethod: payment.payment_method || undefined, branch: payment.branch, transactionId: payment.transaction_id || undefined,
            note: payment.note || undefined, at: payment.date || undefined, clientName: payment.client_name || undefined,
          }} />
      )}
    </>
  );
}
