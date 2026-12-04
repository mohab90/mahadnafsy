import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import { mysqlAdmin } from '../lib/mysqlapi';
import { CAIRO_TIME_ZONE } from '../../shared/cairoDate';

type Kind = 'question' | 'edit';
type ThreadItem = { id: string; kind: 'question' | 'edit' | 'reply'; author: string; body: string; at: string };
const KIND_LABEL: Record<ThreadItem['kind'], string> = { question: 'استفسار', edit: 'طلب تعديل', reply: 'رد' };
const KIND_TONE: Record<ThreadItem['kind'], string> = { question: 'bg-sky-50 border-sky-100', edit: 'bg-amber-50 border-amber-100', reply: 'bg-emerald-50 border-emerald-100' };
const when = (at: string) => new Date(at).toLocaleString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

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
  // What was already asked about this payment and every answer (4 Dec 2026, the owner), above the new one.
  const [thread, setThread] = useState<ThreadItem[] | null>(null);
  useEffect(() => {
    let live = true;
    mysqlAdmin.adminGet<{ items: ThreadItem[] }>(`/admin/payments/${encodeURIComponent(paymentId)}/inquiries`)
      .then(answer => { if (live) setThread(answer?.items || []); })
      .catch(() => { if (live) setThread([]); });
    return () => { live = false; };
  }, [paymentId]);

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
        {thread === null
          ? <p className="mb-3 text-[11px] text-gray-400">بيحمّل الرسايل القديمة…</p>
          : thread.length > 0 && (
            <div className="mb-3 max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-gray-100 p-2">
              {thread.map(item => (
                <div key={item.id} className={`rounded-lg border px-2 py-1.5 text-xs ${KIND_TONE[item.kind]}`}>
                  <div className="mb-0.5 flex items-center gap-2 text-[10px] font-bold text-gray-500">
                    <span>{KIND_LABEL[item.kind]}</span><span>· {item.author}</span><span className="mr-auto">{when(item.at)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-gray-800">{item.body}</p>
                </div>
              ))}
            </div>
          )}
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
