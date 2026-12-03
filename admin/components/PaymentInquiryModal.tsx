import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import { mysqlAdmin } from '../lib/mysqlapi';

type Kind = 'question' | 'edit';

/**
 * «استفسار / طلب تعديل» on a payment (3 Dec 2026): a private message to the employee who recorded it (POST /admin/payments/:id/inquiry). It shows in the employee's
 * messages, and the employee's reply comes back to the sender's messages.
 */
export function PaymentInquiryModal({ paymentId, clientName, onClose, notify }: {
  paymentId: string;
  clientName?: string;
  onClose: () => void;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [kind, setKind] = useState<Kind>('question');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      const answer = await mysqlAdmin.adminPost<{ to: string }>(`/admin/payments/${encodeURIComponent(paymentId)}/inquiry`, { kind, body: text.trim() });
      notify('success', `اتبعت لـ ${answer.to} — الرد هيوصلك في الرسايل`);
      onClose();
    } catch (error) {
      notify('error', (error as Error).message || 'ماتبعتش — حاول تاني');
    } finally { setSending(false); }
  };

  return (
    <Modal open onClose={onClose} size="sm" tone="indigo" closeOnBackdrop={false} icon={<MessageCircle size={16} />}
      title="استفسار عن الدفعة" subtitle={clientName || undefined}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl px-3 py-2 text-xs font-bold text-gray-500 hover:bg-gray-100">إلغاء</button>
          <button type="button" onClick={() => void send()} disabled={sending || !text.trim()}
            className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50">{sending ? 'بيتبعت…' : 'ابعت'}</button>
        </div>
      )}>
      <div dir="rtl">
        <div className="mb-3 flex gap-2">
          {([['question', 'استفسار'], ['edit', 'طلب تعديل']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${kind === value ? 'border-sky-600 bg-sky-600 text-white' : 'border-gray-200 bg-gray-50 text-gray-600'}`}>{label}</button>
          ))}
        </div>
        <textarea autoFocus value={text} onChange={event => setText(event.target.value)} rows={4} maxLength={2000}
          placeholder={kind === 'edit' ? 'اكتب المطلوب يتعدّل في الدفعة…' : 'اكتب سؤالك عن الدفعة…'}
          className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-sky-400 focus:outline-none" />
        <p className="mt-1 text-[11px] text-gray-500">بتوصل للموظف اللي سجّل الدفعة في رسايله، ورده بيرجعلك في رسايلك.</p>
      </div>
    </Modal>
  );
}
