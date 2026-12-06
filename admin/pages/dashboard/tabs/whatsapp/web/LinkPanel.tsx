import { Loader2, Smartphone } from 'lucide-react';
import type { WaState } from './waTypes';

/** The page a rep sees until the phone is linked: the steps, and the QR code to scan. */
export default function LinkPanel({ state, busy, onConnect }: { state: WaState; busy: boolean; onConnect: () => void }) {
  const waiting = state.status === 'connecting' || (state.status === 'linking' && !state.qr);
  return (
    <div className="grid gap-6 rounded-2xl border border-gray-100 bg-white p-6 shadow-sm md:grid-cols-2">
      <div className="space-y-3 text-sm text-gray-700">
        <h3 className="text-lg font-bold text-gray-800">اربط الواتساب بتاعك بالسيستم</h3>
        <ol className="list-decimal space-y-2 pr-5">
          <li>اضغط «اعرض كود الربط».</li>
          <li>افتح واتساب على موبايلك.</li>
          <li>ادخل على <b>الإعدادات</b> ← <b>الأجهزة المرتبطة</b> ← <b>ربط جهاز</b>.</li>
          <li>وجّه الكاميرا على الكود اللي هيظهر هنا.</li>
        </ol>
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
          الموبايل مش لازم يفضل فاتح بعد الربط. السيستم بيبعت بهدوء وبحد يومي، لأن الإرسال الجماعي السريع ممكن يخلّي واتساب يقفل الرقم.
        </p>
        {state.status === 'logged_out' && <p className="text-xs text-red-600">الربط اتشال من الموبايل — اربط تاني.</p>}
        {state.status === 'disconnected' && state.lastError && <p className="rounded-xl bg-red-50 p-3 text-xs text-red-700" data-testid="wa-link-error">{state.lastError}</p>}
      </div>
      <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 rounded-2xl bg-gray-50 p-4">
        {state.status === 'linking' && state.qr ? (
          <>
            <img src={state.qr} alt="كود ربط واتساب" className="h-[280px] w-[280px] rounded-xl bg-white p-2" />
            <span className="text-xs text-gray-500">الكود بيتغيّر لوحده كل شوية — امسحه وهو ظاهر</span>
          </>
        ) : waiting ? (
          <><Loader2 className="animate-spin text-green-600" size={28} /><span className="text-sm text-gray-500">بيجهّز الكود…</span></>
        ) : (
          <button type="button" onClick={onConnect} disabled={busy}
            className="flex items-center gap-2 rounded-xl bg-green-600 px-5 py-3 font-bold text-white hover:bg-green-700 disabled:opacity-50">
            <Smartphone size={18} /> اعرض كود الربط
          </button>
        )}
      </div>
    </div>
  );
}
