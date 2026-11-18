import { useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import Modal from '../../../../../shared/ui/Modal';

/**
 * A short message to one employee (18 Nov 2026): it lands in their thread with the management and rings their notification bell.
 * The caller says how it is sent — the HR card uses the staff thread (manage_hr), the order and payment screens their own route — and may prefill the text.
 */
export default function StaffMessageDialog({ name, initialText = '', send, onClose, notify }: {
  name: string;
  initialText?: string;
  send: (body: string) => Promise<unknown>;
  onClose: () => void;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [body, setBody] = useState(initialText);
  const [sending, setSending] = useState(false);
  const submit = async () => {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await send(text);
      notify('success', 'الرسالة اتبعتت ووصله إشعار');
      onClose();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر إرسال الرسالة');
      setSending(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`رسالة إلى ${name}`} size="sm"
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-xl bg-gray-100 px-4 py-2 text-xs font-bold text-gray-600">إلغاء</button>
          <button type="button" onClick={() => void submit()} disabled={sending || !body.trim()}
            className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            {sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} إرسال
          </button>
        </>
      )}>
      <textarea value={body} onChange={event => setBody(event.target.value)} rows={5} maxLength={2000} autoFocus placeholder="اكتب رسالتك…" aria-label="نص الرسالة"
        className="w-full resize-none rounded-xl border border-gray-200 p-3 text-sm outline-none focus:border-indigo-400" />
    </Modal>
  );
}
