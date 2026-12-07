import React, { useEffect, useState } from 'react';
import { CheckCircle, KeyRound, Loader2, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import { setCanonical } from '../lib/useSeo';

// «تفعيل حساب عملاء الأونلاين»: the online client's own page, apart from the site's sign-in and sign-up (api/routes/auth/siteActivation.js).
// From the link in the WhatsApp welcome (7 Dec 2026, the owner: «لينك تفعيل وليس لينك دخول ... دخل ايميلك هنا ,,, يدخله ويجيله الكود ,, يدخل الكود ,, بعدها يدخل
// باسورد ... وبعدها اتوماتك يتنقل لحسابه»): the page is tied to the client's account; three steps — the email, the code mailed to it, the password they keep —
// then they land on their own dashboard with their courses. A client who already has an account opens that same account. Opened bare (no link), the client
// gives the number the message came to and the code that came on WhatsApp.
const Card: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-14 sm:py-20" dir="rtl">
    <div className="w-full max-w-md rounded-[28px] border border-line bg-white p-6 text-center shadow-[0_40px_80px_-50px_rgba(26,15,18,.45)] sm:p-8">{children}</div>
  </div>
);

type Info = {
  name: string; phone: string; email: string; courses: string[]; hasAccount: boolean; landing?: string | null;
  needsCode?: boolean; codeLocked?: boolean; emailSent?: boolean; emailVerified?: boolean; pendingEmail?: string;
};
type Step = 'email' | 'code' | 'password';
/** Where the page sends the client: a course page or their account page, only as a path of this site. */
const pageOf = (landing: unknown) => (typeof landing === 'string' && /^\/(course|bundle)\/[\w-]+$/.test(landing) ? landing : '/my-account');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const inputClass = 'mt-1 w-full rounded-xl border border-line px-3 py-2';
const codeClass = `${inputClass} text-center text-lg tracking-[0.4em]`;
const primaryButton = 'flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 py-2.5 font-bold text-white disabled:opacity-60';
const quietButton = 'flex w-full items-center justify-center gap-2 rounded-xl border border-line py-2 text-sm font-bold text-primary-600 disabled:opacity-60';
const cleanDigits = (value: string) => value.replace(/[\s-]/g, '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

async function postJson(url: string, payload: unknown) {
  try {
    const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, body };
  } catch {
    return { ok: false, body: { error: 'النت فاصل — جرّب تاني' } };
  }
}

const STEPS: Array<[Step, string]> = [['email', 'الإيميل'], ['code', 'الكود'], ['password', 'كلمة السر']];
const Steps: React.FC<{ step: Step }> = ({ step }) => {
  const at = STEPS.findIndex(([key]) => key === step);
  return (
    <ol className="mt-4 flex items-center justify-center gap-2 text-xs font-bold">
      {STEPS.map(([key, label], index) => (
        <li key={key} className={`flex items-center gap-1 rounded-full px-3 py-1 ${index === at ? 'bg-primary-600 text-white' : index < at ? 'bg-emerald-100 text-emerald-800' : 'bg-paper text-ink/50'}`}>
          {index < at ? '✓' : index + 1} {label}
        </li>
      ))}
    </ol>
  );
};

const Activate: React.FC = () => {
  // index.html has already moved the key out of the address (before the ad tags start); the address is read only when that could not be done.
  const [token] = useState(() => {
    const fromAddress = new URLSearchParams(window.location.search).get('t');
    try { return sessionStorage.getItem('activation-key') || fromAddress || ''; } catch { return fromAddress || ''; }
  });
  const [info, setInfo] = useState<Info | null>(null);
  const [gone, setGone] = useState('');
  const [step, setStep] = useState<Step>('email');
  const [sentTo, setSentTo] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    document.title = 'تفعيل حسابك | معهد الدراسات النفسية';
    setCanonical('/activate', true);
    if (!token) return;
    fetch(`/api/auth/activation/${encodeURIComponent(token)}`)
      .then(async res => { const body = await res.json().catch(() => ({})); if (!res.ok) throw new Error(body.error || 'الرابط مش شغال'); return body as Info; })
      .then(body => {
        setInfo(body);
        setEmail(body.email || '');
        // A page opened again picks up where the client stopped.
        if (body.emailVerified) setStep('password');
        else if (body.emailSent) { setStep('code'); setSentTo(body.pendingEmail || ''); setLocked(Boolean(body.codeLocked)); }
      })
      .catch(err => setGone(err instanceof Error ? err.message : 'الرابط مش شغال'));
  }, [token]);

  const base = `/api/auth/activation/${encodeURIComponent(token)}`;
  const start = () => { setBusy(true); setError(''); setNote(''); };

  // Step 1: the email gets a code.
  const sendCode = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!EMAIL_RE.test(email.trim())) { setError('اكتب إيميل صحيح — هتدخل بيه على الموقع بعد كده'); return; }
    start();
    const { ok, body } = await postJson(`${base}/email`, { email: email.trim() });
    setBusy(false);
    if (!ok) { setError(body.error || 'تعذّر إرسال الكود'); return; }
    setSentTo(body.sentTo || email.trim()); setCode(''); setLocked(false); setStep('code');
    setNote('بعتنالك كود على إيميلك — لو مش لاقيه بُص في الـ Spam.');
  };

  // Step 2: the code from the email.
  const checkCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const digits = cleanDigits(code);
    if (!/^\d{6}$/.test(digits)) { setError('اكتب الكود اللي وصلك على الإيميل (6 أرقام)'); return; }
    start();
    const { ok, body } = await postJson(`${base}/verify`, { code: digits });
    setBusy(false);
    if (!ok) { if (body.code === 'CODE_LOCKED') setLocked(true); setError(body.error || 'الكود مش مظبوط'); return; }
    setStep('password');
  };

  // Step 3: the password they keep; then their account.
  const finish = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password.length < 8) { setError('كلمة السر لازم تكون 8 حروف أو أرقام على الأقل'); return; }
    if (password !== again) { setError('كلمتين السر مش زي بعض'); return; }
    start();
    const { ok, body } = await postJson(base, { password });
    if (!ok) { setError(body.error || 'تعذّر فتح الحساب'); setBusy(false); if (body.code === 'EMAIL_FIRST') setStep('email'); return; }
    try { sessionStorage.removeItem('activation-key'); } catch { /* storage unavailable */ }
    // A full load, so the whole site reads the new session.
    window.location.assign(body.signedIn ? pageOf(body.landing) : `/auth?redirect=${encodeURIComponent(pageOf(body.landing))}`);
  };

  // Opened bare: the number, the code that came on WhatsApp, an email and a password.
  const byPhone = async (event: React.FormEvent) => {
    event.preventDefault();
    const digits = cleanDigits(code);
    if (phone.replace(/\D/g, '').length < 10) { setError('اكتب رقم الموبايل اللي جالك عليه الواتساب'); return; }
    if (!/^\d{6}$/.test(digits)) { setError('اكتب كود التفعيل اللي في رسالة الواتساب (6 أرقام)'); return; }
    if (!EMAIL_RE.test(email.trim())) { setError('اكتب إيميل صحيح — هتدخل بيه على الموقع بعد كده'); return; }
    if (password.length < 8) { setError('كلمة السر لازم تكون 8 حروف أو أرقام على الأقل'); return; }
    if (password !== again) { setError('كلمتين السر مش زي بعض'); return; }
    start();
    const { ok, body } = await postJson('/api/auth/activation-by-phone', { phone, code: digits, email: email.trim(), password });
    if (!ok) { if (body.code === 'CODE_LOCKED') setLocked(true); setError(body.error || 'تعذّر فتح الحساب'); setBusy(false); return; }
    window.location.assign(body.signedIn ? pageOf(body.landing) : `/auth?redirect=${encodeURIComponent(pageOf(body.landing))}`);
  };
  const resendByPhone = async () => {
    if (phone.replace(/\D/g, '').length < 10) { setError('اكتب رقم الموبايل اللي جالك عليه الواتساب'); return; }
    start();
    const { ok, body } = await postJson('/api/auth/activation-by-phone/resend', { phone });
    setBusy(false);
    if (!ok) { setError(body.error || 'تعذّر إرسال كود جديد'); return; }
    setLocked(false); setCode('');
    setNote('بعتنالك كود جديد على الواتساب — اكتبه هنا.');
  };

  const messages = (
    <>
      {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
      {note && <p className="text-sm font-bold text-emerald-700">{note}</p>}
    </>
  );
  const passwordFields = (
    <>
      <label className="block text-sm font-bold text-ink">كلمة السر
        <input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} className={inputClass} />
      </label>
      <label className="block text-sm font-bold text-ink">اكتبها تاني
        <input type="password" autoComplete="new-password" value={again} onChange={event => setAgain(event.target.value)} className={inputClass} />
      </label>
    </>
  );

  if (gone) return <Card><p className="text-lg font-bold text-ink">{gone}</p><a href="/auth" className="mt-4 inline-block font-bold text-primary-600">الدخول للموقع</a></Card>;
  if (token && !info) return <Card><Loader2 className="mx-auto animate-spin text-primary-600" /></Card>;

  if (!token) {
    return (
      <Card>
        <CheckCircle className="mx-auto mb-3 text-emerald-600" size={40} />
        <h1 className="text-xl font-black text-ink">تفعيل حسابك</h1>
        <p className="mt-1 text-sm text-ink/70">اكتب رقمك وكود التفعيل اللي جالك على الواتساب، وإيميلك وكلمة سر، وهندخلك على حسابك على طول.</p>
        <form onSubmit={byPhone} className="mt-4 space-y-3 text-right" noValidate>
          <label className="block text-sm font-bold text-ink">رقم الموبايل اللي جالك عليه الواتساب
            <input type="tel" dir="ltr" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} className={inputClass} />
          </label>
          <label className="block text-sm font-bold text-ink">كود التفعيل
            <input inputMode="numeric" dir="ltr" autoComplete="one-time-code" maxLength={9} value={code} onChange={event => setCode(event.target.value)} className={codeClass} placeholder="••••••" />
          </label>
          <label className="block text-sm font-bold text-ink">الإيميل
            <input type="email" dir="ltr" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className={inputClass} />
          </label>
          {passwordFields}
          {messages}
          <button type="submit" disabled={busy || locked} className={primaryButton}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} فعّل حسابي
          </button>
          <button type="button" onClick={resendByPhone} disabled={busy} className={quietButton}><RefreshCw size={14} /> ابعتلي كود جديد على الواتساب</button>
        </form>
      </Card>
    );
  }

  return (
    <Card>
      <CheckCircle className="mx-auto mb-3 text-emerald-600" size={40} />
      <h1 className="text-xl font-black text-ink">أهلاً {info?.name} — فعّل حسابك</h1>
      <p className="mt-1 text-sm text-ink/70">
        {info?.hasAccount ? 'الرابط ده مربوط بحسابك على الموقع بنفس كورساتك. ' : 'الرابط ده مربوط بحسابك عندنا. '}
        3 خطوات وهتلاقي نفسك جوه حسابك.
      </p>
      {info && info.courses.length > 0 && (
        <div className="mt-4 rounded-2xl bg-paper p-3 text-right text-sm">
          <p className="mb-1 font-bold text-ink">اللي هتلاقيه في حسابك:</p>
          <ul className="list-inside list-disc text-ink/80">{info.courses.map(title => <li key={title}>{title}</li>)}</ul>
        </div>
      )}
      <Steps step={step} />

      {step === 'email' && (
        <form onSubmit={sendCode} className="mt-4 space-y-3 text-right" noValidate>
          <label className="block text-sm font-bold text-ink">اكتب إيميلك
            <input type="email" dir="ltr" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className={inputClass} autoFocus />
          </label>
          <p className="text-xs text-ink/60">هنبعتلك عليه كود تأكيد، وهتدخل بيه على الموقع بعد كده.</p>
          {messages}
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />} ابعتلي الكود على إيميلي
          </button>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={checkCode} className="mt-4 space-y-3 text-right" noValidate>
          <p className="text-sm text-ink/80">بعتنا كود من 6 أرقام على <b dir="ltr">{sentTo}</b></p>
          <label className="block text-sm font-bold text-ink">الكود
            <input inputMode="numeric" dir="ltr" autoComplete="one-time-code" maxLength={9} value={code} onChange={event => setCode(event.target.value)} className={codeClass} placeholder="••••••" autoFocus />
          </label>
          {messages}
          <button type="submit" disabled={busy || locked} className={primaryButton}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />} تأكيد الكود
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={() => sendCode()} disabled={busy} className={quietButton}><RefreshCw size={14} /> ابعت الكود تاني</button>
            <button type="button" onClick={() => { setStep('email'); setError(''); setNote(''); }} disabled={busy} className={quietButton}>غيّر الإيميل</button>
          </div>
        </form>
      )}

      {step === 'password' && (
        <form onSubmit={finish} className="mt-4 space-y-3 text-right" noValidate>
          <p className="text-sm font-bold text-emerald-700">✓ إيميلك اتأكد</p>
          {passwordFields}
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-3 text-sm font-bold text-amber-900">
            🔐 دي كلمة السر بتاعتك — خليك فاكرها كويس.<br />
            هتدخل بيها على حسابك بعد كده مع إيميلك.
          </div>
          {messages}
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} احفظ كلمة السر وادخل حسابي
          </button>
        </form>
      )}
    </Card>
  );
};

export default Activate;
