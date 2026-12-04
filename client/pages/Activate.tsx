import React, { useEffect, useState } from 'react';
import { CheckCircle, KeyRound, Loader2 } from 'lucide-react';
import { setCanonical } from '../lib/useSeo';

// «فعّل حسابك»: the personal link a new online client gets on WhatsApp once their payment is confirmed
// (api/lib/paymentConfirmedWhatsApp.js). It shows who they are and what they hold; a password opens their account and
// «حسابي» shows their course.
const Card: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-14 sm:py-20" dir="rtl">
    <div className="w-full max-w-md rounded-[28px] border border-line bg-white p-6 text-center shadow-[0_40px_80px_-50px_rgba(26,15,18,.45)] sm:p-8">{children}</div>
  </div>
);

type Info = { name: string; phone: string; email: string; courses: string[]; hasAccount: boolean; landing?: string | null };
/** The course page the link was sent for, only as a path of this site; else the account page. */
const pageOf = (landing: unknown) => (typeof landing === 'string' && /^\/(course|bundle)\/[\w-]+$/.test(landing) ? landing : '/my-account');

const Activate: React.FC = () => {
  // index.html has already moved the key out of the address (before the ad tags start); the address is read only when that could not be done.
  const [token] = useState(() => {
    const fromAddress = new URLSearchParams(window.location.search).get('t');
    try { return sessionStorage.getItem('activation-key') || fromAddress || ''; } catch { return fromAddress || ''; }
  });
  const [info, setInfo] = useState<Info | null>(null);
  const [gone, setGone] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'فعّل حسابك | معهد الدراسات النفسية';
    setCanonical('/activate', true);
    if (!token) { setGone('الرابط ناقص — افتحه من رسالة الواتساب زي ما هو.'); return; }
    fetch(`/api/auth/activation/${encodeURIComponent(token)}`)
      .then(async res => { const body = await res.json().catch(() => ({})); if (!res.ok) throw new Error(body.error || 'الرابط مش شغال'); return body as Info; })
      .then(setInfo)
      .catch(err => setGone(err instanceof Error ? err.message : 'الرابط مش شغال'));
  }, [token]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password.length < 8) { setError('كلمة السر لازم تكون 8 حروف أو أرقام على الأقل'); return; }
    if (password !== again) { setError('كلمتين السر مش زي بعض'); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch(`/api/auth/activation/${encodeURIComponent(token)}`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'تعذّر فتح الحساب');
      try { sessionStorage.removeItem('activation-key'); } catch { /* storage unavailable */ }
      // A full load, so the whole site reads the new session.
      window.location.assign(body.signedIn ? pageOf(body.landing) : `/auth?redirect=${encodeURIComponent(pageOf(body.landing))}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر فتح الحساب');
      setBusy(false);
    }
  };

  if (gone) return <Card><p className="text-lg font-bold text-ink">{gone}</p><a href="/auth" className="mt-4 inline-block font-bold text-primary-600">الدخول للموقع</a></Card>;
  if (!info) return <Card><Loader2 className="mx-auto animate-spin text-primary-600" /></Card>;
  if (info.hasAccount) return <Card><p className="text-lg font-bold text-ink">عندك حساب بالفعل يا {info.name}</p><a href={`/auth?redirect=${encodeURIComponent(pageOf(info.landing))}`} className="mt-4 inline-block font-bold text-primary-600">ادخل لحسابك</a></Card>;
  return (
    <Card>
      <CheckCircle className="mx-auto mb-3 text-emerald-600" size={40} />
      <h1 className="text-xl font-black text-ink">أهلاً {info.name}</h1>
      <p className="mt-1 text-sm text-ink/70">دفعتك اتأكدت. اختار كلمة سر وحسابك هيتفتح على طول.</p>
      {info.courses.length > 0 && (
        <div className="mt-4 rounded-2xl bg-paper p-3 text-right text-sm">
          <p className="mb-1 font-bold text-ink">اللي هتلاقيه في حسابك:</p>
          <ul className="list-inside list-disc text-ink/80">{info.courses.map(title => <li key={title}>{title}</li>)}</ul>
        </div>
      )}
      <form onSubmit={submit} className="mt-4 space-y-3 text-right">
        {info.phone && <p className="text-xs text-ink/60">هتدخل بعد كده برقمك <span dir="ltr">{info.phone}</span>{info.email ? ` أو إيميلك ${info.email}` : ''} وكلمة السر دي.</p>}
        <label className="block text-sm font-bold text-ink">كلمة السر
          <input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)}
            className="mt-1 w-full rounded-xl border border-line px-3 py-2" />
        </label>
        <label className="block text-sm font-bold text-ink">اكتبها تاني
          <input type="password" autoComplete="new-password" value={again} onChange={event => setAgain(event.target.value)}
            className="mt-1 w-full rounded-xl border border-line px-3 py-2" />
        </label>
        {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
        <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 py-2.5 font-bold text-white disabled:opacity-60">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} افتح حسابي
        </button>
      </form>
    </Card>
  );
};

export default Activate;
