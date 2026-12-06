import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, Users, X } from 'lucide-react';
import { adminAuthHeaders } from '../../lib/adminAuthHeaders';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { useVisibleInterval } from '../../../shared/useVisibleInterval';
import { CAIRO_TIME_ZONE } from '../../../shared/cairoDate';
import { StaffMessageScopeSelect, sentLabel, useStaffMessageTargets } from '../../components/StaffMessageScopeSelect';
import { AskedPaymentEdit } from '../../components/AskedPaymentEdit';

type Notify = (kind: 'success' | 'error' | 'warning' | 'info', message: string) => void;

type StaffMessage = {
  id: string; author_name: string | null;
  direction?: 'to_staff' | 'from_staff' | 'peer_broadcast';
  broadcast_label?: string | null; body: string; created_at: string;
  staff_name?: string | null; staff_id?: string;
  /** A message about a payment (migration 468): an «edit» ask lets its recorder correct it while it waits. */
  payment_id?: string | null; inquiry_kind?: 'question' | 'edit' | null;
};
type Latest = { id: string; author_name: string | null; broadcast_label: string | null; body: string } | null;

const json = <T,>(url: string): Promise<T | null> =>
  fetch(url, { credentials: 'include', headers: adminAuthHeaders() })
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);

/**
 * Messages icon for the header, next to the notifications bell.
 *
 * `mode="staff"` shows the employee their own thread with management and their
 * team, and lets them reply. `mode="management"` shows one feed of everything
 * employees have sent in — previously that only existed one employee at a time,
 * buried inside each staff profile, so an incoming message went unnoticed until
 * someone happened to open that person's page.
 */
export default function MessagesBell({
  mode, notify,
}: { mode: 'staff' | 'management'; notify: Notify }) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState<StaffMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [scope, setScope] = useState('management');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const targets = useStaffMessageTargets(mode === 'staff');
  const lastUnread = useRef<number | null>(null);

  // «عاوز الرسايل تظهر اسرع بدون ريفريش» (8 Oct 2026): the count every 15
  // seconds instead of every two minutes, and a new message announced the
  // moment it lands — who wrote, and the start of it.
  const refreshCount = useCallback(async () => {
    if (mode === 'staff') {
      const r = await json<{ unread: number; latest?: Latest }>('/api/staff/me/messages/unread-count');
      const count = r?.unread || 0;
      if (lastUnread.current !== null && count > lastUnread.current && r?.latest && !open) {
        notify('info', `📩 ${r.latest.author_name || 'رسالة جديدة'}${r.latest.broadcast_label ? ` · ${r.latest.broadcast_label}` : ''}: ${r.latest.body}`);
      }
      lastUnread.current = count;
      setUnread(count);
    } else {
      const r = await mysqlAdmin.adminGet<{ unread: number }>('/admin/hr/staff-messages/inbox?countOnly=1').catch(() => null);
      setUnread(r?.unread || 0);
    }
  }, [mode, notify, open]);

  useVisibleInterval(() => { void refreshCount(); }, 15_000);

  // Click-away, same behaviour as the notifications dropdown beside it.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Marking read is a write (it lands in the activity log), so it is done when
  // the box opens, not on each refresh while it stays open.
  const load = useCallback(async (markRead = true) => {
    if (mode === 'staff') {
      const rows = await json<StaffMessage[]>('/api/staff/me/messages');
      setMessages(rows || []);
    } else {
      const r = await mysqlAdmin.adminGet<{ messages: StaffMessage[] }>('/admin/hr/staff-messages/inbox').catch(() => null);
      setMessages(r?.messages || []);
      if (markRead) {
        await fetch('/api/admin/hr/staff-messages/mark-read', {
          method: 'POST', credentials: 'include', headers: adminAuthHeaders(true),
        }).catch(() => {});
      }
    }
    setUnread(0);
    lastUnread.current = 0;
  }, [mode]);
  // While it is open the conversation keeps up by itself.
  useVisibleInterval(() => { void load(false); }, 5_000, open);

  const toggle = async () => {
    const opening = !open;
    setOpen(opening);
    if (opening) await load();
  };

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    try {
      const r = await fetch('/api/staff/me/messages', {
        method: 'POST', credentials: 'include', headers: adminAuthHeaders(true),
        body: JSON.stringify({ body, scope: replyTo ? `reply:${replyTo}` : scope }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'تعذر الإرسال');
      setDraft('');
      await load();
      notify('success', replyTo ? 'وصل ردك' : sentLabel(scope, targets));
      setReplyTo(null);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally { setSending(false); }
  };

  return (
    <div className="relative flex-shrink-0" ref={boxRef}>
      <button type="button" onClick={toggle} title="المراسلات"
        className="relative w-10 h-10 md:w-8 md:h-8 rounded-xl bg-gray-100 hover:bg-sky-50 hover:text-sky-600 text-gray-500 grid place-items-center transition">
        <MessageSquare size={15} />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 rounded-full bg-red-500 text-white font-bold grid place-items-center leading-none w-4 h-4 text-[9px]">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute top-10 left-0 z-[200] w-[22rem] bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-hidden" dir="rtl">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
            <span className="font-bold text-gray-800 text-sm">
              {mode === 'staff' ? 'مراسلاتي' : 'رسائل الموظفين'}
            </span>
            <button type="button" onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600">
              <X size={14} />
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto p-3 space-y-2">
            {messages.length === 0 ? (
              <div className="text-center py-8 text-gray-400 text-sm">لا توجد رسائل</div>
            ) : mode === 'management' ? (
              messages.map(m => (
                <div key={m.id} className="rounded-xl border border-gray-100 bg-gray-50/60 p-2.5">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="text-xs font-bold text-gray-800">{m.staff_name || m.author_name || 'موظف'}</span>
                    <span className="text-[10px] text-gray-400">{new Date(m.created_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })}</span>
                  </div>
                  {m.broadcast_label && <p className="text-[10px] font-bold text-violet-600 mb-0.5">← {m.broadcast_label}</p>}
                  <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{m.body}</p>
                  {m.staff_id && (
                    <a href={`/staff/${m.staff_id}`} className="text-[11px] font-bold text-indigo-600 hover:underline">
                      فتح ملفه والرد
                    </a>
                  )}
                </div>
              ))
            ) : (
              messages.map(m => {
                const mine = m.direction === 'from_staff';
                const peer = m.direction === 'peer_broadcast';
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
                    <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                      mine ? 'bg-indigo-600 text-white'
                        : peer ? 'bg-violet-50 text-violet-900 border border-violet-200'
                          : 'bg-gray-100 text-gray-800'}`}>
                      <div className={`text-[10px] mb-0.5 ${mine ? 'text-indigo-200' : 'text-gray-500'}`}>
                        {mine ? 'أنا' : (m.author_name || 'الإدارة')}
                        {m.broadcast_label && ` · ${m.broadcast_label}`}
                        {' · '}{new Date(m.created_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })}
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                      {!mine && (
                        <button type="button" onClick={() => { if (peer) setReplyTo(m.id); else { setReplyTo(null); setScope('management'); } }}
                          className="mt-1 text-[10px] font-bold text-sky-700 hover:underline">↩ رد</button>
                      )}
                      {peer && m.inquiry_kind === 'edit' && m.payment_id && (
                        <AskedPaymentEdit paymentId={m.payment_id} notify={(type, text) => notify(type, text)} />
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {mode === 'staff' && (
            <div className="border-t border-gray-100 p-3 space-y-2">
              {replyTo ? (
                <div className="flex items-center justify-between rounded-xl bg-sky-50 border border-sky-200 px-2.5 py-1.5 text-xs font-bold text-sky-800">
                  <span>↩ رد على {messages.find(item => item.id === replyTo)?.author_name || 'الرسالة'}</span>
                  <button type="button" onClick={() => setReplyTo(null)} className="text-sky-500 hover:text-sky-700"><X size={12} /></button>
                </div>
              ) : (
                <StaffMessageScopeSelect value={scope} onChange={setScope} targets={targets}
                  className="w-full border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs bg-white font-bold" />
              )}
              <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2}
                placeholder="اكتب رسالتك…"
                className="w-full border border-gray-200 rounded-xl px-2.5 py-2 text-sm resize-y" />
              <button type="button" disabled={sending || !draft.trim()} onClick={send}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-sky-600 text-white rounded-xl font-bold text-sm hover:bg-sky-700 disabled:opacity-60 transition">
                {!replyTo && scope !== 'management' && !scope.startsWith('manager:') ? <Users size={14} /> : <Send size={14} />} إرسال
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
