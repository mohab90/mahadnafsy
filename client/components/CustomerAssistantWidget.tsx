import React, { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, MessageSquare, Send, User, X } from 'lucide-react';
import { useSiteData } from '../context/SiteDataContext';
import { instituteWhatsApp } from '../lib/whatsappLink';

// «مساعد خدمة العملاء» (15 Nov 2026, the owner): the site's customer-service button. Anyone may ask about the courses, their prices at the site version they browse, the schedule,
// booking and payment, certificates and the policies; a signed-in client also gets their own account. When it cannot answer it hands the conversation to people
// (api/routes/customer-assistant.js, api/lib/customerAiTools.js).
type ChatMessage = { id: string; role: 'user' | 'assistant' | 'note'; content: string };
type Handoff = { kind: 'lead' | 'ticket'; topic?: string };

const HANDOFF_NOTE: Record<Handoff['kind'], string> = {
  lead: '✅ سؤالك وصل لفريق المعهد وهيتواصلوا معاك على رقمك.',
  ticket: '✅ اتفتحلك طلب لخدمة العملاء — تقدر تتابعه من «حسابي > الدعم».',
};
const SUGGESTIONS = ['إيه الكورسات المتاحة وأسعارها؟', 'إزاي أحجز وأدفع؟', 'إيه مواعيد الدورات الحضورية؟', 'إيه سياسة الاسترجاع؟'];
const welcome: ChatMessage = { id: 'welcome', role: 'assistant', content: 'أهلًا بيك 👋 أنا مساعد خدمة العملاء في معهد الدراسات النفسية. اسألني عن الكورسات والأسعار والمواعيد والحجز والشهادات.' };

const CustomerAssistantWidget: React.FC = () => {
  const { authUser, isAdmin, isStaff, content } = useSiteData();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([welcome]);
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const whatsapp = instituteWhatsApp(content);

  useEffect(() => { if (open) endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, loading, open]);
  if (isAdmin || isStaff) return null;

  const add = (message: Omit<ChatMessage, 'id'>) => setMessages(previous => [...previous, { ...message, id: `${Date.now()}-${previous.length}` }]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || loading) return;
    const history = messages.filter(message => message.role !== 'note' && message.id !== 'welcome').slice(-8).map(({ role, content: body }) => ({ role, content: body }));
    add({ role: 'user', content: text });
    setInput('');
    setLoading(true);
    try {
      const token = authUser ? localStorage.getItem('mahad-token') : null;
      const response = await fetch('/api/customer-assistant/chat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ messages: [...history, { role: 'user', content: text }] }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'تعذر الاتصال بالمساعد حاليًا.');
      add({ role: 'assistant', content: data.reply || 'وصلني سؤالك.' });
      if (data.handoff) add({ role: 'note', content: HANDOFF_NOTE[data.handoff.kind as Handoff['kind']] || HANDOFF_NOTE.lead });
    } catch (cause) {
      add({ role: 'assistant', content: cause instanceof Error ? cause.message : 'تعذر الاتصال بالمساعد حاليًا.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="floating-action floating-chat fixed bottom-5 right-4 z-50 md:bottom-24 md:right-6" dir="rtl">
      {open && (
        <div className="absolute bottom-16 right-0 flex h-[520px] max-h-[78vh] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-primary-700 px-4 py-3 text-white">
            <div className="flex items-center gap-2"><Bot size={21} /><div><p className="text-sm font-bold">خدمة العملاء</p><p className="text-xs text-primary-100">مساعد ذكي — بيحوّلك لفريقنا لو احتجت</p></div></div>
            <div className="flex items-center gap-1">
              {whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold hover:bg-white/25">واتساب</a>}
              <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق المساعد" className="rounded-full p-1.5 hover:bg-white/15"><X size={19} /></button>
            </div>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto bg-gray-50 p-4">
            {messages.map(message => (message.role === 'note' ? (
              <p key={message.id} className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-700">{message.content}</p>
            ) : (
              <div key={message.id} className={`flex items-start gap-2 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${message.role === 'user' ? 'bg-primary-100 text-primary-700' : 'bg-blue-100 text-blue-700'}`}>{message.role === 'user' ? <User size={15} /> : <Bot size={15} />}</span>
                <p className={`max-w-[78%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-relaxed ${message.role === 'user' ? 'rounded-tl-sm bg-primary-600 text-white' : 'rounded-tr-sm border border-gray-100 bg-white text-gray-700'}`}>{message.content}</p>
              </div>
            )))}
            {messages.length === 1 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {SUGGESTIONS.map(suggestion => (
                  <button key={suggestion} type="button" onClick={() => { void send(suggestion); }} className="rounded-full border border-primary-200 bg-white px-3 py-1.5 text-xs font-bold text-primary-700 hover:bg-primary-50">{suggestion}</button>
                ))}
              </div>
            )}
            {loading && <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={16} className="animate-spin text-primary-600" />جاري تجهيز الرد...</div>}
            <div ref={endRef} />
          </div>
          <form onSubmit={event => { event.preventDefault(); void send(input); }} className="border-t border-gray-100 bg-white p-3">
            <div className="relative">
              <input value={input} onChange={event => setInput(event.target.value)} disabled={loading} maxLength={1200} placeholder="اكتب سؤالك هنا…"
                className="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-11 pr-4 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100 disabled:opacity-60" />
              <button type="submit" disabled={!input.trim() || loading} aria-label="إرسال" className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg bg-primary-600 text-white disabled:opacity-50"><Send size={15} /></button>
            </div>
          </form>
        </div>
      )}
      <button type="button" onClick={() => setOpen(value => !value)} aria-label={open ? 'إغلاق خدمة العملاء' : 'فتح خدمة العملاء'} className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-600 text-white shadow-xl transition hover:bg-primary-700">{open ? <X size={23} /> : <MessageSquare size={23} />}</button>
    </div>
  );
};

export default CustomerAssistantWidget;
