import React, { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, Send, User } from 'lucide-react';
import { useSiteData } from '../context/SiteDataContext';
import { trackLead } from '../lib/tracking';
import { instituteWhatsApp } from '../../shared/links/whatsappLink';
import {
  ENQUIRY_TOKEN_KEY, askAssistant, greeting, sendEnquiry,
  type ChatMessage, type EnquiryForm, type Handoff,
} from '../lib/inquiryChat';

// «استفسر الآن» is the site's one contact button (23 Nov 2026, the owner; the separate chat button is gone). A visitor fills the form, which files his question with the team
// (a routed ticket) and counts as a lead (trackLead); the same panel then turns into the customer assistant, which greets him by name and answers the question he just sent.
// A signed-in client goes straight to the assistant.

const HANDOFF_NOTE: Record<Handoff['kind'], string> = {
  lead: '✅ سؤالك وصل لفريق المعهد وهيتواصلوا معاك على رقمك.',
  ticket: '✅ اتفتحلك طلب لخدمة العملاء — تقدر تتابعه من «حسابي > الدعم».',
  enquiry: '✅ طلبك اتضاف لاستفسارك، وفريق المعهد هيرد عليك على رقمك.',
};
const SUGGESTIONS = ['إيه الكورسات المتاحة وأسعارها؟', 'إزاي أحجز وأدفع؟', 'إيه مواعيد الدورات الحضورية؟', 'إيه سياسة الاسترجاع؟'];
const FIELD = 'w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none';

const readToken = (): string => { try { return localStorage.getItem(ENQUIRY_TOKEN_KEY) || ''; } catch { return ''; } };
const writeToken = (token: string) => { try { if (token) localStorage.setItem(ENQUIRY_TOKEN_KEY, token); else localStorage.removeItem(ENQUIRY_TOKEN_KEY); } catch { /* private mode */ } };

export const LeadCaptureWidget: React.FC<{ initialOpen?: boolean }> = ({ initialOpen = false }) => {
  const { isAdmin, isStaff, authUser, content } = useSiteData();
  const [open, setOpen] = useState(initialOpen);
  const [form, setForm] = useState<EnquiryForm>({ name: '', phone: '', email: '', message: '', department: 'support' });
  // The enquiry this browser opened, if any: with it the panel is the chat, without it (and signed out) the form.
  const [enquiryToken, setEnquiryToken] = useState<string>(readToken);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const whatsapp = instituteWhatsApp(content);
  const signedName = authUser?.displayName || authUser?.email?.split('@')[0] || '';
  const inChat = Boolean(authUser) || Boolean(enquiryToken);

  useEffect(() => { if (open) endRef.current?.scrollIntoView?.({ behavior: 'smooth' }); }, [messages, loading, open]);

  // Whoever opens the chat is greeted once. A returning visitor also sees what the team has answered on his enquiry.
  useEffect(() => {
    if (!open || !inChat || messages.length) return;
    setMessages([{ id: 'welcome', role: 'assistant', content: authUser ? greeting(signedName, { filed: false }) : 'أهلًا بيك من تاني 👋 تقدر تكمّل معايا هنا، أو تسأل عن أي حاجة تانية.' }]);
  }, [open, inChat, authUser, messages.length, signedName]);

  // The team's answers on the enquiry this browser opened on an earlier visit. (After the form was just sent there is nothing to read yet.)
  useEffect(() => {
    if (!open || authUser || !enquiryToken) return;
    let cancelled = false;
    fetch(`/api/public/enquiry/${encodeURIComponent(enquiryToken)}`)
      .then(response => (response.ok ? response.json() : null))
      .then(data => {
        if (cancelled) return;
        if (!data?.ok) { setEnquiryToken(''); writeToken(''); return; }
        const answers = (data.messages as { from: string; body: string }[]).filter(message => message.from === 'staff');
        if (answers.length) setMessages(previous => [...previous.filter(message => !message.id.startsWith('staff-')), ...answers.map((message, index) => ({ id: `staff-${index}`, role: 'note' as const, content: `رد من المعهد: ${message.body}` }))]);
      })
      .catch(() => { /* the chat still works */ });
    return () => { cancelled = true; };
  }, [open, authUser, enquiryToken]);

  const add = (message: Omit<ChatMessage, 'id'>) => setMessages(previous => [...previous, { ...message, id: `${Date.now()}-${previous.length}` }]);

  const ask = async (raw: string, token = enquiryToken, history = messages) => {
    const text = raw.trim();
    if (!text || loading) return;
    add({ role: 'user', content: text });
    setInput('');
    setLoading(true);
    try {
      const authToken = authUser ? localStorage.getItem('mahad-token') : null;
      const { reply, handoff } = await askAssistant({ history, text, enquiryToken: token, authToken });
      add({ role: 'assistant', content: reply });
      if (handoff) add({ role: 'note', content: HANDOFF_NOTE[handoff.kind] || HANDOFF_NOTE.lead });
    } catch (cause) {
      add({ role: 'assistant', content: cause instanceof Error ? cause.message : 'تعذر الاتصال بالمساعد حاليًا.' });
    } finally {
      setLoading(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || !form.phone.trim() || !form.message.trim()) return;
    setBusy(true);
    setSubmitError('');
    try {
      const { token } = await sendEnquiry(form);
      // Kept so a returning visitor finds the conversation; the token proves nothing except that this browser opened this one enquiry.
      writeToken(token);
      // Only a sales enquiry is a Lead for the ads (QA 53): a complaint or a job question counted as one taught the ads to bring more of them.
      if (form.department === 'sales') trackLead({ source: 'enquiry:sales' });
      const opening: ChatMessage[] = [{ id: 'welcome', role: 'assistant', content: greeting(form.name, { filed: true }) }];
      setMessages(opening);
      setEnquiryToken(token);
      // The question he just sent is the first thing the assistant is asked.
      void ask(form.message, token, opening);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'تعذر إرسال طلبك حاليًا. حاول مرة أخرى أو تواصل معنا عبر واتساب.');
    } finally { setBusy(false); }
  };

  const startNew = () => { writeToken(''); setEnquiryToken(''); setMessages([]); setForm({ name: '', phone: '', email: '', message: '', department: 'support' }); };

  // Visibility decided after every hook has run (a return above them breaks login with React error #300): staff and admins do not see it.
  if (isAdmin || isStaff) return null;

  const set = (key: keyof EnquiryForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm(previous => ({ ...previous, [key]: event.target.value }));

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-label="استفسر الآن"
        className="floating-action floating-inquiry fixed bottom-6 right-4 md:right-6 z-50 flex items-center gap-2 px-4 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-full shadow-2xl font-bold text-sm transition-transform hover:scale-105">
        💬 استفسر الآن
      </button>

      {open && (
        <div className="fixed bottom-20 right-4 md:right-6 z-50 w-[min(22rem,calc(100vw-2rem))] bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden" dir="rtl">
          <div className="bg-gradient-to-r from-primary-600 to-primary-500 px-4 py-3 flex items-center justify-between">
            {inChat
              ? <div className="flex items-center gap-2 text-white"><Bot size={20} /><div><p className="text-sm font-bold">خدمة العملاء</p><p className="text-xs text-primary-100">مساعد ذكي — بيحوّلك لفريقنا لو احتجت</p></div></div>
              : <p className="text-white font-bold text-sm">💬 هل لديك استفسار؟ ابعت لنا</p>}
            <div className="flex items-center gap-1">
              {inChat && whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold text-white hover:bg-white/25">واتساب</a>}
              <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق" className="text-white/70 hover:text-white text-lg leading-none px-1">×</button>
            </div>
          </div>

          {inChat ? (
            <div className="flex h-[min(26rem,70vh)] flex-col">
              <div className="flex-1 space-y-3 overflow-y-auto bg-gray-50 p-4">
                {messages.map(message => (message.role === 'note' ? (
                  <p key={message.id} className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-700">{message.content}</p>
                ) : (
                  <div key={message.id} className={`flex items-start gap-2 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}>
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${message.role === 'user' ? 'bg-primary-100 text-primary-700' : 'bg-blue-100 text-blue-700'}`}>{message.role === 'user' ? <User size={15} /> : <Bot size={15} />}</span>
                    <p className={`max-w-[78%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-relaxed ${message.role === 'user' ? 'rounded-tl-sm bg-primary-600 text-white' : 'rounded-tr-sm border border-gray-100 bg-white text-gray-700'}`}>{message.content}</p>
                  </div>
                )))}
                {authUser && messages.length === 1 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {SUGGESTIONS.map(suggestion => (
                      <button key={suggestion} type="button" onClick={() => { void ask(suggestion); }} className="rounded-full border border-primary-200 bg-white px-3 py-1.5 text-xs font-bold text-primary-700 hover:bg-primary-50">{suggestion}</button>
                    ))}
                  </div>
                )}
                {loading && <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={16} className="animate-spin text-primary-600" />جاري تجهيز الرد...</div>}
                <div ref={endRef} />
              </div>
              <form onSubmit={event => { event.preventDefault(); void ask(input); }} className="border-t border-gray-100 bg-white p-3">
                <div className="relative">
                  <input value={input} onChange={event => setInput(event.target.value)} disabled={loading} maxLength={1200} placeholder="اكتب سؤالك هنا…"
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-11 pr-4 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100 disabled:opacity-60" />
                  <button type="submit" disabled={!input.trim() || loading} aria-label="إرسال" className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg bg-primary-600 text-white disabled:opacity-50"><Send size={15} /></button>
                </div>
                {!authUser && <button type="button" onClick={startNew} className="mt-2 w-full text-xs text-gray-400 hover:text-primary-600">ابدأ استفسار جديد</button>}
              </form>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3 p-4">
              {submitError && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{submitError}</p>}
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1 block">الاسم *</label>
                <input required value={form.name} onChange={set('name')} placeholder="اسمك الكريم" className={FIELD} />
              </div>
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1 block">رقم الهاتف *</label>
                <input required value={form.phone} onChange={set('phone')} placeholder="01XXXXXXXXX" dir="ltr" className={FIELD} />
              </div>
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1 block">البريد الإلكتروني (اختياري)</label>
                <input type="email" value={form.email} onChange={set('email')} placeholder="name@example.com" dir="ltr" className={FIELD} />
              </div>
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1 block">استفسارك بخصوص</label>
                <select value={form.department} onChange={set('department')} className={`${FIELD} bg-white`}>
                  <option value="support">خدمة العملاء والدعم</option>
                  <option value="sales">المبيعات والاشتراك في الدورات</option>
                  <option value="hr">الموارد البشرية والتوظيف</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1 block">رسالتك *</label>
                <textarea required value={form.message} onChange={set('message')} rows={3} placeholder="اكتب استفسارك بالتفصيل..." className={`${FIELD} resize-none`} />
              </div>
              <button type="submit" disabled={busy} className="w-full bg-primary-600 text-white py-2.5 rounded-xl font-bold text-sm hover:bg-primary-700 transition disabled:opacity-60">
                {busy ? 'جاري الإرسال...' : 'أرسل استفساري'}
              </button>
            </form>
          )}
        </div>
      )}
    </>
  );
};
