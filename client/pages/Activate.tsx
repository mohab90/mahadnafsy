import React, { useEffect, useState } from 'react';
import { CheckCircle, KeyRound, Loader2, RefreshCw } from 'lucide-react';
import { setCanonical } from '../lib/useSeo';

// «تفعيل حساب عملاء الأونلاين»: the online client's own page, apart from the site's sign-in and sign-up. The WhatsApp welcome sent when their payment is
// confirmed (api/lib/paymentConfirmedWhatsApp.js) carries a link and a six-digit code; here the client writes the code, an email and a password, the account
// opens, and the page sends them straight to their course. Opened from the link, the link names the client; opened bare, the client gives the number the
// message came to (api/routes/auth/siteActivation.js).
const Card: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-14 sm:py-20" dir="rtl">
    <div className="w-full max-w-md rounded-[28px] border border-line bg-white p-6 text-center shadow-[0_40px_80px_-50px_rgba(26,15,18,.45)] sm:p-8">{children}</div>
  </div>
);

type Info = { name: string; phone: string; email: string; courses: string[]; hasAccount: boolean; landing?: string | null; needsCode?: boolean; codeLocked?: boolean };
/** The course page the link was sent for, only as a path of this site; else the account page. */
const pageOf = (landing: unknown) => (typeof landing === 'string' && /^\/(course|bundle)\/[\w-]+$/.test(landing) ? landing : '/my-account');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const inputClass = 'mt-1 w-full rounded-xl border border-line px-3 py-2';

async function postJson(url: string, payload: unknown) {
  try {
    const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, body };
  } catch {
    return { ok: false, body: { error: 'النت فاصل — جرّب تاني' } };
  }
}

const Activate: React.FC = () => {
  // index.html has already moved the key out of the address (before the ad tags start); the address is read only when that could not be done.
  const [token] = useState(() => {
    const fromAddress = new URLSearchParams(window.location.search).get('t');
    try { return sessionStorage.getItem('activation-key') || fromAddress || ''; } catch { return fromAddress || ''; }
  });
  const [info, setInfo] = useState<Info | null>(null);
  const [gone, setGone] = useState('');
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
    document.title = 'تفعيل حساب عملاء الأونلاين | معهد الدراسات النفسية';
    setCanonical('/activate', true);
    if (!token) return;
    fetch(`/api/auth/activation/${encodeURIComponent(token)}`)
      .then(async res => { const body = await res.json().catch(() => ({})); if (!res.ok) throw new Error(body.error || 'الرابط مش شغال'); return body as Info; })
      .then(body => { setInfo(body); setEmail(body.email || ''); setLocked(Boolean(body.codeLocked)); })
      .catch(err => setGone(err instanceof Error ? err.message : 'الرابط مش شغال'));
  }, [token]);

  // A link sent before the code existed opens without one.
  const needsCode = !token || info?.needsCode !== false;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const digits = code.replace(/[\s-]/g, '');
    if (!token && phone.replace(/\D/g, '').length < 10) { setError('اكتب رقم الموبايل اللي جالك عليه الواتساب'); return; }
    if (needsCode && !/^[0-9٠-٩]{6}$/.test(digits)) { setError('اكتب كود التفعيل اللي في رسالة الواتساب (6 أرقام)'); return; }
    if (!EMAIL_RE.test(email.trim())) { setError('اكتب إيميل صحيح — هتدخل بيه على الموقع بعد كده'); return; }
    if (password.length < 8) { setError('كلمة السر لازم تكون 8 حروف أو أرقام على الأقل'); return; }
    if (password !== again) { setError('كلمتين السر مش زي بعض'); return; }
    setBusy(true); setError(''); setNote('');
    const form = { code: digits, email: email.trim(), password };
    const { ok, body } = token
      ? await postJson(`/api/auth/activation/${encodeURIComponent(token)}`, form)
      : await postJson('/api/auth/activation-by-phone', { ...form, phone });
    if (!ok) {
      if (body.code === 'CODE_LOCKED') setLocked(true);
      setError(body.error || 'تعذّر فتح الحساب');
      setBusy(false);
      return;
    }
    try { sessionStorage.removeItem('activation-key'); } catch { /* storage unavailable */ }
    // A full load, so the whole site reads the new session.
    window.location.assign(body.signedIn ? pageOf(body.landing) : `/auth?redirect=${encodeURIComponent(pageOf(body.landing))}`);
  };

  const resend = async () => {
    setBusy(true); setError(''); setNote('');
    if (!token && phone.replace(/\D/g, '').length < 10) { setBusy(false); setError('اكتب رقم الموبايل اللي جالك عليه الواتساب'); return; }
    const { ok, body } = token
      ? await postJson(`/api/auth/activation/${encodeURIComponent(token)}/resend`, {})
      : await postJson('/api/auth/activation-by-phone/resend', { phone });
    setBusy(false);
    if (!ok) { setError(body.error || 'تعذّر إرسال كود جديد'); return; }
    setLocked(false); setCode('');
    setNote('بعتنالك كود جديد على الواتساب — اكتبه هنا.');
  };

  if (gone) return <Card><p className="text-lg font-bold text-ink">{gone}</p><a href="/auth" className="mt-4 inline-block font-bold text-primary-600">الدخول للموقع</a></Card>;
  if (token && !info) return <Card><Loader2 className="mx-auto animate-spin text-primary-600" /></Card>;
  if (info?.hasAccount) return <Card><p className="text-lg font-bold text-ink">عندك حساب بالفعل يا {info.name}</p><a href={`/auth?redirect=${encodeURIComponent(pageOf(info.landing))}`} className="mt-4 inline-block font-bold text-primary-600">ادخل لحسابك</a></Card>;
  return (
    <Card>
      <CheckCircle className="mx-auto mb-3 text-emerald-600" size={40} />
      <h1 className="text-xl font-black text-ink">تفعيل حساب عملاء الأونلاين</h1>
      <p className="mt-1 text-sm text-ink/70">
        {info ? `أهلاً ${info.name} — دفعتك اتأكدت. ` : ''}اكتب كود التفعيل اللي جالك على الواتساب، وإيميلك وكلمة سر، وهندخلك على الكورس بتاعك على طول.
      </p>
      {info && info.courses.length > 0 && (
        <div className="mt-4 rounded-2xl bg-paper p-3 text-right text-sm">
          <p className="mb-1 font-bold text-ink">اللي هتلاقيه في حسابك:</p>
          <ul className="list-inside list-disc text-ink/80">{info.courses.map(title => <li key={title}>{title}</li>)}</ul>
        </div>
      )}
      <form onSubmit={submit} className="mt-4 space-y-3 text-right" noValidate>
        {!token && (
          <label className="block text-sm font-bold text-ink">رقم الموبايل اللي جالك عليه الواتساب
            <input type="tel" dir="ltr" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} className={inputClass} />
          </label>
        )}
        {needsCode && (
          <label className="block text-sm font-bold text-ink">كود التفعيل
            <input inputMode="numeric" dir="ltr" autoComplete="one-time-code" maxLength={9} value={code} onChange={event => setCode(event.target.value)}
              className={`${inputClass} text-center text-lg tracking-[0.4em]`} placeholder="••••••" />
          </label>
        )}
        <label className="block text-sm font-bold text-ink">الإيميل
          <input type="email" dir="ltr" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className={inputClass} />
        </label>
        <label className="block text-sm font-bold text-ink">كلمة السر
          <input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} className={inputClass} />
        </label>
        <label className="block text-sm font-bold text-ink">اكتبها تاني
          <input type="password" autoComplete="new-password" value={again} onChange={event => setAgain(event.target.value)} className={inputClass} />
        </label>
        <p className="text-xs text-ink/60">بعد كده هتدخل على الموقع بالإيميل ده وكلمة السر دي.</p>
        {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
        {note && <p className="text-sm font-bold text-emerald-700">{note}</p>}
        <button type="submit" disabled={busy || locked} className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 py-2.5 font-bold text-white disabled:opacity-60">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} فعّل حسابي وادخل الكورس
        </button>
        {needsCode && (
          <button type="button" onClick={resend} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl border border-line py-2 text-sm font-bold text-primary-600 disabled:opacity-60">
            <RefreshCw size={14} /> ابعتلي كود جديد على الواتساب
          </button>
        )}
      </form>
    </Card>
  );
};

export default Activate;
