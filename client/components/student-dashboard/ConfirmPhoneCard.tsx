import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { mysqlClient } from '../../lib/mysqlapi';
import { phoneShown } from '../../../shared/phoneDisplay';

// «أكّد رقمك» (25 Nov 2026, the owner: «خليه فعلا يتاكد ان هو الرقم بتاعه بكود واتس»). An account whose WhatsApp number is not proven
// is tied to no old client record, so somebody who typed a client's number does not see their courses or payments. The card shows
// only to such an account that holds no client record yet (on «لم تنضم بعد», pages/UserDashboard.tsx); a code sent to that number proves it, and the account is linked straight away.

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : 'حصلت مشكلة — جرب تاني');

export function ConfirmPhoneCard() {
  const [phone, setPhone] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    mysqlClient.getMyPhone()
      .then(status => { if (alive && status.phone && !status.verified && !status.hasClientRecord) { setPhone(status.phone); setShow(true); } })
      // the card is an offer: when the status cannot be read it stays away rather than ask a client who may be proven already
      .catch(() => { if (alive) setShow(false); });
    return () => { alive = false; };
  }, []);

  if (!show) return null;

  const send = async () => {
    setBusy(true); setMessage('');
    try {
      const result = await mysqlClient.requestPhoneCode();
      if (result.verified) { setDone(true); return; }
      setSent(true);
      setMessage('بعتنالك كود على واتساب — اكتبه هنا');
    } catch (error) { setMessage(errorText(error)); } finally { setBusy(false); }
  };

  const verify = async () => {
    setBusy(true); setMessage('');
    try {
      const result = await mysqlClient.verifyPhoneCode(code);
      setDone(true);
      // Linked to their client record: the portal reloads to show the courses and payments it now holds.
      if (result.linked) window.location.reload();
    } catch (error) { setMessage(errorText(error)); } finally { setBusy(false); }
  };

  if (done) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-800">
        تمام، رقمك اتأكد ✅
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4" dir="rtl">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 shrink-0 text-amber-700" size={22} />
        <div className="min-w-0 flex-1">
          <h3 className="font-extrabold text-amber-900">أكّد رقم الواتساب بتاعك</h3>
          <p className="mt-1 text-sm text-amber-800">
            لو كنت مشترك معانا قبل كده، أكّد رقمك <span dir="ltr" className="font-bold">{phoneShown(phone)}</span> بكود هيوصلك على واتساب، وكورساتك ومدفوعاتك وشهاداتك هتظهر هنا.
          </p>
          {!sent ? (
            <button type="button" onClick={() => { void send(); }} disabled={busy}
              className="mt-3 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-60">
              {busy ? 'بنبعت…' : 'ابعتلي الكود'}
            </button>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric" autoComplete="one-time-code" placeholder="الكود (6 أرقام)" aria-label="كود التأكيد"
                className="w-40 rounded-xl border border-amber-300 bg-white px-3 py-2 text-center text-sm tracking-widest" dir="ltr" />
              <button type="button" onClick={() => { void verify(); }} disabled={busy || code.length !== 6}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-60">
                {busy ? 'بنتأكد…' : 'تأكيد'}
              </button>
              <button type="button" onClick={() => { void send(); }} disabled={busy} className="text-sm font-bold text-amber-800 underline disabled:opacity-60">
                ابعت كود تاني
              </button>
            </div>
          )}
          {message && <p className="mt-2 text-sm font-bold text-amber-900" role="status">{message}</p>}
          <p className="mt-2 text-xs text-amber-700">الرقم غلط؟ كلّم خدمة العملاء يعدّلوه.</p>
        </div>
      </div>
    </div>
  );
}
