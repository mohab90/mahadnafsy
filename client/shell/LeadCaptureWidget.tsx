import React, { useEffect, useState } from 'react';
import { useSiteData } from '../context/SiteDataContext';
import { trackLead } from '../lib/tracking';
import { useArabicValidation } from '../lib/useArabicValidation';

const ENQUIRY_TOKEN_KEY = 'mahad-enquiry-token';

type EnquiryThread = {
  subject: string;
  status: string;
  messages: { from: 'staff' | 'you'; author: string; body: string; at: string }[];
};

/** Lead Capture Widget — floating "استفسر الآن" form for public visitors */
export const LeadCaptureWidget: React.FC = () => {
  const { isAdmin, authUser } = useSiteData();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  // Which queue the question belongs in. Everything still shows in the unified
  // customer-service inbox; this only decides who owns it first.
  const [department, setDepartment] = useState<'support' | 'sales' | 'hr'>('support');
  const [routedTo, setRoutedTo] = useState('');
  const [sent, setSent] = useState(false);
  // An open conversation from a previous visit, if this browser has one.
  const [threadToken, setThreadToken] = useState<string>(() => {
    try { return localStorage.getItem(ENQUIRY_TOKEN_KEY) || ''; } catch { return ''; }
  });
  const [thread, setThread] = useState<EnquiryThread | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Every hook must run before the visibility check below. This effect was
  // added after it, so the moment a visitor signed in and `authUser` became
  // truthy the component returned early and React saw fewer hooks than on the
  // previous render — error #300, thrown on the first render after login.
  //
  // Load the existing conversation whenever the panel is opened with one.
  useEffect(() => {
    if (!open || !threadToken) return;
    let cancelled = false;
    fetch(`/api/public/enquiry/${encodeURIComponent(threadToken)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled) return;
        if (data?.ok) setThread(data as EnquiryThread);
        // A token the server no longer recognises (deleted ticket, rotated
        // secret) should not strand the visitor on a dead conversation.
        else { setThread(null); setThreadToken(''); try { localStorage.removeItem(ENQUIRY_TOKEN_KEY); } catch { /* ignore */ } }
      })
      .catch(() => { /* leave the form available */ });
    return () => { cancelled = true; };
  }, [open, threadToken, sent]);

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim() || !threadToken) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/public/enquiry/${encodeURIComponent(threadToken)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: reply.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'تعذر إرسال رسالتك');
      setReply('');
      setThread(prev => (prev
        ? { ...prev, messages: [...prev.messages, { from: 'you', author: 'أنت', body: reply.trim(), at: new Date().toISOString() }] }
        : prev));
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'تعذر إرسال رسالتك');
    } finally { setBusy(false); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim() || !msg.trim()) return;
    setBusy(true);
    setSubmitError('');
    try {
      const res = await fetch('/api/public/enquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(), phone: phone.trim(), email: email.trim(),
          message: msg.trim(), department,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'تعذر إرسال استفسارك حالياً.');
      setRoutedTo(String(data.department || ''));
      // Remember the conversation so a returning visitor sees the reply here
      // rather than only in an email. The token proves nothing except that this
      // browser opened this one enquiry.
      if (data.token) {
        try { localStorage.setItem(ENQUIRY_TOKEN_KEY, String(data.token)); } catch { /* private mode */ }
        setThreadToken(String(data.token));
      }
      trackLead({ source: `enquiry:${department}` });
      setSent(true);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'تعذر إرسال طلبك حاليًا. حاول مرة أخرى أو تواصل معنا عبر واتساب.');
    } finally { setBusy(false); }
  };

  // Visibility decided here, after every hook has run: this widget is for
  // visitors who are not signed in, and signing in flips the condition. Placing
  // it above the hooks is what broke login.
  if (isAdmin || authUser) return null;

  return (
    <>
      {/* Floating button */}
      <button
        onClick={() => setOpen(o => !o)}
        aria-label="استفسر الآن"
        className="floating-action floating-inquiry fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-full shadow-2xl font-bold text-sm transition-transform hover:scale-105">
        💬 استفسر الآن
      </button>

      {/* Slide-up card */}
      {open && (
        <div className="fixed bottom-20 right-6 z-50 w-80 bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden" dir="rtl">
          <div className="bg-gradient-to-r from-primary-600 to-primary-500 px-4 py-3 flex items-center justify-between">
            <p className="text-white font-bold text-sm">💬 هل لديك استفسار؟ ابعت لنا</p>
            <button onClick={() => setOpen(false)} className="text-white/70 hover:text-white text-lg leading-none">×</button>
          </div>
          <div className="p-4">
            {thread ? (
              /* An open conversation: the reply from the institute is read
                 here, not only in the email that also goes out. */
              <div className="space-y-3">
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                  <p className="text-[11px] text-gray-400 text-center">{thread.subject}</p>
                  {thread.messages.length === 0 && (
                    <p className="text-xs text-gray-500 text-center py-4">
                      وصلنا استفسارك وهيتم الرد قريباً — هيظهر الرد هنا وعلى واتساب.
                    </p>
                  )}
                  {thread.messages.map((m, i) => (
                    <div key={i} className={`flex ${m.from === 'staff' ? 'justify-start' : 'justify-end'}`}>
                      <div className={`max-w-[85%] rounded-xl px-3 py-2 ${m.from === 'staff' ? 'bg-primary-50 text-primary-900' : 'bg-gray-100 text-gray-800'}`}>
                        <p className="text-[10px] font-bold opacity-60 mb-0.5">{m.author}</p>
                        <p className="text-sm whitespace-pre-line">{m.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
                {submitError && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{submitError}</p>}
                <form onSubmit={sendReply} className="flex gap-2">
                  <input value={reply} onChange={e => setReply(e.target.value)}
                    placeholder="اكتب رسالتك..."
                    className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                  <button type="submit" disabled={busy || !reply.trim()}
                    className="bg-primary-600 text-white px-3 rounded-xl font-bold text-sm hover:bg-primary-700 disabled:opacity-50">
                    إرسال
                  </button>
                </form>
                <button type="button"
                  onClick={() => { setThread(null); setThreadToken(''); setSent(false); try { localStorage.removeItem(ENQUIRY_TOKEN_KEY); } catch { /* ignore */ } }}
                  className="w-full text-xs text-gray-400 hover:text-primary-600">ابدأ استفسار جديد</button>
              </div>
            ) : sent ? (
              <div className="text-center py-6">
                <p className="text-3xl mb-2">✅</p>
                <p className="font-bold text-gray-800 mb-1">تم استلام استفسارك</p>
                <p className="text-xs text-gray-500">
                  {routedTo ? `تم تحويله إلى قسم ${routedTo}. ` : ''}هيوصلك الرد على واتساب والبريد.
                </p>
                <button onClick={() => { setOpen(false); setSent(false); setName(''); setPhone(''); setEmail(''); setMsg(''); setRoutedTo(''); }}
                  className="mt-4 text-xs text-primary-600 hover:underline">إغلاق</button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-3">
                {submitError && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{submitError}</p>}
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">الاسم *</label>
                  <input required value={name} onChange={e => setName(e.target.value)}
                    placeholder="اسمك الكريم"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">رقم الهاتف *</label>
                  <input required value={phone} onChange={e => setPhone(e.target.value)}
                    placeholder="01XXXXXXXXX" dir="ltr"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">البريد الإلكتروني (اختياري)</label>
                  <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                    placeholder="name@example.com" dir="ltr"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">استفسارك بخصوص</label>
                  <select value={department} onChange={e => setDepartment(e.target.value as 'support' | 'sales' | 'hr')}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none bg-white">
                    <option value="support">خدمة العملاء والدعم</option>
                    <option value="sales">المبيعات والاشتراك في الدورات</option>
                    <option value="hr">الموارد البشرية والتوظيف</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">رسالتك *</label>
                  <textarea required value={msg} onChange={e => setMsg(e.target.value)}
                    rows={3} placeholder="اكتب استفسارك بالتفصيل..."
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm resize-none focus:border-primary-400 outline-none" />
                </div>
                <button type="submit" disabled={busy}
                  className="w-full bg-primary-600 text-white py-2.5 rounded-xl font-bold text-sm hover:bg-primary-700 transition disabled:opacity-60">
                  {busy ? 'جاري الإرسال...' : 'أرسل استفساري'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
};
