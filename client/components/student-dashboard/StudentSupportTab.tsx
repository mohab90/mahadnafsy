import React from 'react';
import { Camera, Image as ImageIcon, MessageSquare, X } from 'lucide-react';
import { compressImage } from '../../../shared/imageCompress';
import { CAIRO_TIME_ZONE } from '../../../shared/cairoDate';
import { useVisibleInterval } from '../../../shared/useVisibleInterval';

const API_SUPPORT = import.meta.env.VITE_API_URL || '/api';

type SupportTicket = {
  id: string;
  subject: string;
  status: string;
  created_at: string;
  reply_count?: number;
};

type TicketReply = {
  author_type: string;
  author_name: string;
  body: string;
  created_at: string;
};

type TicketThread = SupportTicket & { body: string; replies: TicketReply[]; attachments?: { id: string }[] };

// What the client picks as the kind of problem (16 Nov 2026 report, suggestion 16): it routes the ticket to the right desk (api/lib/ticketRouting.js CATEGORY_META).
const PROBLEM_TYPES = [
  { value: 'course_access', label: 'مش قادر أدخل الكورس' },
  { value: 'technical', label: 'مشكلة في الفيديو أو الموقع' },
  { value: 'billing', label: 'الدفع والأقساط' },
  { value: 'certificate', label: 'الشهادات' },
  { value: 'refund', label: 'استرداد فلوس' },
  { value: 'complaint', label: 'شكوى' },
  { value: 'general', label: 'حاجة تانية' },
] as const;
const field = 'w-full rounded-xl border border-line bg-paper px-4 py-2.5 text-sm text-ink outline-none focus:border-primary-600 focus:ring-2 focus:ring-primary-600/10';

// The reply the POST echoes back says CLIENT, the stored rows say CLIENT, and
// older rows said 'subscriber'. All three mean the person reading this page.
const isFromCustomer = (authorType: string) =>
  ['client', 'subscriber'].includes(String(authorType || '').toLowerCase());

const STATUS_LABELS: Record<string, string> = {
  open: 'مفتوحة',
  in_progress: 'قيد المعالجة',
  resolved: 'محلولة',
  closed: 'مغلقة',
};

const STATUS_COLORS: Record<string, string> = {
  open: 'bg-blue-100 text-blue-700',
  in_progress: 'bg-yellow-100 text-yellow-700',
  resolved: 'bg-green-100 text-green-700',
  closed: 'bg-gray-100 text-gray-600',
};

export function StudentSupportTab() {
  const [tickets, setTickets] = React.useState<SupportTicket[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [form, setForm] = React.useState<{ category: string; subject: string; body: string }>({ category: '', subject: '', body: '' });
  const [image, setImage] = React.useState('');
  const [shownImage, setShownImage] = React.useState('');
  const formBlock = !form.category ? 'اختار نوع المشكلة' : !form.subject.trim() ? 'اكتب موضوع المشكلة' : !form.body.trim() ? 'اكتب تفاصيل المشكلة' : '';
  const [submitting, setSubmitting] = React.useState(false);
  const [toast, setToast] = React.useState('');
  const [openId, setOpenId] = React.useState('');
  const [thread, setThread] = React.useState<TicketThread | null>(null);
  const [threadLoading, setThreadLoading] = React.useState(false);
  const [reply, setReply] = React.useState('');
  const [replying, setReplying] = React.useState(false);

  const headers = React.useMemo(() => ({ 'Content-Type': 'application/json' }), []);

  const showToast = React.useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3500);
  }, []);

  const loadTickets = React.useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_SUPPORT}/me/tickets`, { headers, credentials: 'include' });
      if (response.ok) setTickets(await response.json());
    } finally {
      setLoading(false);
    }
  }, [headers]);

  React.useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  // The list asks again while it is in front of the customer, so a reply the team has just written shows on its card without a refresh (16 Nov 2026 full test).
  const refreshTickets = React.useCallback(async () => {
    try {
      const response = await fetch(`${API_SUPPORT}/me/tickets`, { headers, credentials: 'include' });
      if (response.ok) setTickets(await response.json());
    } catch { /* the next tick tries again */ }
  }, [headers]);
  useVisibleInterval(() => { void refreshTickets(); }, 30_000, !openId);

  // The server has always served the thread and accepted a reply on it, both
  // ownership-checked. Nothing here ever called either, so a customer was shown
  // "3 ردود من الإدارة" on a card that did not open, and support was answering
  // into a page the customer could not read.
  const openThread = React.useCallback(async (id: string) => {
    setOpenId(id);
    setReply('');
    setThreadLoading(true);
    setThread(null);
    try {
      // ?live=1: this conversation is open on the screen — that is what tells customer service the
      // chat is open (see refreshThread).
      const response = await fetch(`${API_SUPPORT}/me/tickets/${encodeURIComponent(id)}?live=1`, {
        headers,
        credentials: 'include',
      });
      if (!response.ok) throw new Error(`Ticket fetch failed (${response.status})`);
      setThread(await response.json());
    } catch {
      showToast('تعذّر فتح المحادثة، يرجى المحاولة مرة أخرى');
    } finally {
      setThreadLoading(false);
    }
  }, [headers, showToast]);

  // While a conversation is open and in front of the customer it asks again every ten seconds. That one
  // call is two things at once: it brings the team's new replies onto the screen (it used to be read
  // once, so an answer never appeared until the page was reopened), and it tells customer service the
  // chat is open — the staff side opens its reply box only while the customer is actually here.
  const refreshThread = React.useCallback(async () => {
    if (!openId) return;
    try {
      const response = await fetch(`${API_SUPPORT}/me/tickets/${encodeURIComponent(openId)}?live=1`, { headers, credentials: 'include' });
      if (!response.ok) return;
      const fresh = (await response.json()) as TicketThread;
      setThread(current => (current && current.id === fresh.id && current.replies.length === fresh.replies.length && current.status === fresh.status ? current : fresh));
    } catch { /* the next tick tries again */ }
  }, [openId, headers]);
  useVisibleInterval(() => { void refreshThread(); }, 10_000, Boolean(openId && thread));

  const showAttachment = async (ticketId: string, attachmentId: string) => {
    try {
      const response = await fetch(`${API_SUPPORT}/me/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}`, { headers, credentials: 'include' });
      if (!response.ok) throw new Error('attachment');
      setShownImage((await response.json()).image || '');
    } catch { showToast('تعذّر فتح الصورة'); }
  };

  const sendReply = async () => {
    const body = reply.trim();
    if (!body || !thread) return;
    setReplying(true);
    try {
      const response = await fetch(`${API_SUPPORT}/me/tickets/${encodeURIComponent(thread.id)}/reply`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ body }),
      });
      if (!response.ok) throw new Error(`Reply failed (${response.status})`);
      const data = await response.json();
      setThread((current) => (current
        ? { ...current, status: 'open', replies: [...current.replies, data.reply] }
        : current));
      setReply('');
      await loadTickets();
    } catch {
      showToast('تعذّر إرسال الرد، يرجى المحاولة مرة أخرى');
    } finally {
      setReplying(false);
    }
  };

  const submit = async () => {
    if (formBlock) {
      showToast(formBlock);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`${API_SUPPORT}/me/tickets`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ ...form, ...(image ? { image } : {}) }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || '');
      }
      showToast('تم إرسال تذكرتك بنجاح');
      setForm({ category: '', subject: '', body: '' });
      setImage('');
      await loadTickets();
    } catch (error) {
      showToast(error instanceof Error && error.message ? error.message : 'حدث خطأ، يرجى المحاولة مرة أخرى');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      {shownImage && (
        <div role="dialog" aria-label="الصورة" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setShownImage('')}>
          <img src={shownImage} alt="الصورة المرفقة" className="max-h-full max-w-full rounded-xl" />
        </div>
      )}
      {toast && (
        <div className="fixed top-4 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-gray-200 bg-white px-6 py-3 text-sm font-medium shadow-lg">
          {toast}
        </div>
      )}

      <div className="space-y-4 rounded-2xl border border-line bg-white p-5 shadow-sm">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink">
          <MessageSquare size={18} className="text-primary-700" />
          فتح تذكرة دعم جديدة
        </h3>
        <div>
          <label className="mb-1 block text-xs font-bold text-muted">نوع المشكلة</label>
          <div className="flex flex-wrap gap-2">
            {PROBLEM_TYPES.map(type => (
              <button key={type.value} type="button" onClick={() => setForm(current => ({ ...current, category: type.value }))} aria-pressed={form.category === type.value}
                className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${form.category === type.value ? 'border-primary-700 bg-primary-700 text-white' : 'border-line bg-paper text-ink hover:border-primary-600'}`}>
                {type.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-muted">موضوع المشكلة</label>
          <input
            className={field}
            value={form.subject}
            onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))}
            placeholder="مثال: مشكلة في تشغيل الفيديو"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-muted">تفاصيل المشكلة</label>
          <textarea
            className={field}
            rows={4}
            value={form.body}
            onChange={(event) => setForm((current) => ({ ...current, body: event.target.value }))}
            placeholder="اشرح المشكلة بالتفصيل..."
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-muted">صورة للمشكلة <span className="font-normal">(اختياري — سكرين شوت مثلاً)</span></label>
          {image ? (
            <div className="flex items-center gap-3 rounded-xl border border-line bg-paper p-2">
              <img src={image} alt="الصورة المرفقة" className="h-20 w-20 rounded-lg object-cover" />
              <button type="button" onClick={() => setImage('')} className="flex items-center gap-1 text-xs font-bold text-red-600"><X size={14} /> شيل الصورة</button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-paper p-3 text-xs font-bold text-muted hover:border-primary-600">
              <input type="file" accept="image/*" className="hidden" onChange={async event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                try { setImage(await compressImage(file, 'receipt')); } catch { showToast('تعذّر قراءة الصورة — جرّب صورة تانية'); }
              }} />
              <Camera size={16} /> اضغط لإرفاق صورة
            </label>
          )}
        </div>
        {formBlock && <p role="status" className="text-xs font-bold text-red-600">{formBlock}</p>}
        <button
          onClick={submit}
          disabled={submitting || !!formBlock}
          title={formBlock || undefined}
          className="w-full rounded-xl bg-primary-700 py-2.5 text-sm font-bold text-white transition hover:bg-primary-800 disabled:opacity-50"
        >
          {submitting ? 'جاري الإرسال...' : 'إرسال التذكرة'}
        </button>
      </div>

      <div>
        <h3 className="mb-3 text-sm font-bold text-gray-700">تذاكرك السابقة</h3>
        {loading ? (
          <div className="py-8 text-center text-sm text-gray-400">جاري التحميل...</div>
        ) : tickets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50 py-8 text-center text-sm text-gray-400">
            لا توجد تذاكر سابقة
          </div>
        ) : (
          <div className="space-y-3">
            {tickets.map((ticket) => {
              const open = openId === ticket.id;
              return (
                <div
                  key={ticket.id}
                  className="glass-card-premium rounded-xl border border-white/50 bg-white/70 p-4 shadow-xl shadow-gray-200/50 backdrop-blur-xl"
                >
                  <button
                    type="button"
                    onClick={() => { if (open) { setOpenId(''); setThread(null); } else { openThread(ticket.id); } }}
                    className="flex w-full items-start justify-between gap-3 text-right"
                    aria-expanded={open}
                  >
                    <div>
                      <p className="text-sm font-medium text-gray-800">{ticket.subject}</p>
                      <p className="mt-0.5 text-xs text-gray-400">
                        {new Date(ticket.created_at).toLocaleDateString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })}
                      </p>
                      <p className="mt-0.5 text-xs text-primary-700">
                        {(ticket.reply_count || 0) > 0
                          ? `${ticket.reply_count} رد من الإدارة — ${open ? 'إخفاء' : 'اضغط للقراءة والرد'}`
                          : (open ? 'إخفاء المحادثة' : 'اضغط لعرض المحادثة والرد')}
                      </p>
                    </div>
                    <span className={`flex-shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_COLORS[ticket.status] || 'bg-gray-100 text-gray-600'}`}>
                      {STATUS_LABELS[ticket.status] || ticket.status}
                    </span>
                  </button>

                  {open && thread?.id === ticket.id && (
                    <div className="mt-4 space-y-3 border-t border-gray-100 pt-4">
                      <div className="rounded-xl bg-gray-50 p-3">
                        <p className="mb-1 text-xs font-medium text-gray-500">رسالتك</p>
                        <p className="whitespace-pre-wrap text-sm text-gray-700">{thread.body}</p>
                        {(thread.attachments || []).map(attachment => (
                          <button key={attachment.id} type="button" onClick={() => { void showAttachment(thread.id, attachment.id); }}
                            className="mt-2 flex items-center gap-1 text-xs font-bold text-primary-700"><ImageIcon size={14} /> الصورة اللي بعتها</button>
                        ))}
                      </div>

                      {thread.replies.map((item, index) => (
                        <div
                          key={`${thread.id}-${index}`}
                          className={`rounded-xl p-3 ${isFromCustomer(item.author_type) ? 'bg-gray-50' : 'bg-primary-50'}`}
                        >
                          <p className="mb-1 text-xs font-medium text-gray-500">
                            {isFromCustomer(item.author_type) ? 'أنت' : (item.author_name || 'الإدارة')}
                          </p>
                          <p className="whitespace-pre-wrap text-sm text-gray-700">{item.body}</p>
                        </div>
                      ))}

                      <textarea
                        className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary-600/20"
                        rows={3}
                        value={reply}
                        onChange={(event) => setReply(event.target.value)}
                        placeholder="اكتب ردك هنا..."
                      />
                      <button
                        type="button"
                        onClick={sendReply}
                        disabled={replying || !reply.trim()}
                        className="w-full rounded-xl bg-primary-700 py-2.5 text-sm font-bold text-white transition hover:bg-primary-800 disabled:opacity-50"
                      >
                        {replying ? 'جاري الإرسال...' : 'إرسال الرد'}
                      </button>
                    </div>
                  )}

                  {open && !thread && threadLoading && (
                    <p className="mt-3 text-center text-xs text-gray-400">جاري تحميل المحادثة...</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
