import { useState } from 'react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDaysAhead } from '../../../../../shared/cairoDate';
import { NEXT, OUTCOMES, channelTitle, contactReady, effectiveNextOf, firstOutcome, wasReached, type Channel, type Next } from './ticketContactRules';

export type ContactValues = { outcome: string; cause: string; said: string; next: Next; nextDate: string; kind: 'critical' | 'repeated' };

const field = 'mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm';

/** «حصل إيه؟»: what happened, the real cause, what was said or done and what comes next. It keeps its own answers; it hands the finished ones to onSubmit. */
export function TicketContactForm({ channel, saving, onSubmit, onClose }: {
  channel: Channel; saving: boolean; onSubmit: (values: ContactValues) => void; onClose: () => void;
}) {
  const [outcome, setOutcome] = useState(firstOutcome(channel));
  const [cause, setCause] = useState('');
  const [said, setSaid] = useState('');
  const [next, setNext] = useState<Next | ''>('');
  const [nextDate, setNextDate] = useState(cairoDaysAhead(1));
  const [kind, setKind] = useState<'critical' | 'repeated'>('critical');
  const reached = wasReached(outcome);
  const effectiveNext = effectiveNextOf(reached, next);
  const ready = contactReady({ said, cause, reached, effectiveNext, nextDate });
  return (
    <Modal open onClose={onClose} title={channelTitle(channel)} layer="over" size="md">
      <div className="space-y-3 p-5" dir="rtl">
        <label className="block text-xs font-bold text-slate-600">
          حصل إيه؟
          <select value={outcome} onChange={e => setOutcome(e.target.value)} className={field}>
            {OUTCOMES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            {channel === 'whatsapp' && <option value="read">بعت ومستني الرد</option>}
            {channel === 'email' && <option value="sent">اتبعت</option>}
          </select>
        </label>
        {reached && (
          <label className="block text-xs font-bold text-slate-600">
            كان إيه سبب المشكلة الحقيقي؟ <span className="text-red-500">*</span>
            <textarea value={cause} onChange={e => setCause(e.target.value)} rows={2} placeholder="مثلاً: المحاضر اتغيّر من غير ما العميل يتبلّغ" className={`${field} resize-none`} />
          </label>
        )}
        <label className="block text-xs font-bold text-slate-600">
          {reached ? 'عملنا إيه / قلت للعميل إيه؟' : 'اللي حصل'} <span className="text-red-500">*</span>
          <textarea value={said} onChange={e => setSaid(e.target.value)} rows={3} autoFocus
            placeholder={reached ? 'مثلاً: اعتذرت له ووعدته إن المحاضر الجديد يبدأ الأسبوع الجاي' : 'مثلاً: اتصلت مرتين ومردش'} className={`${field} resize-none`} />
        </label>

        {reached ? (
          <div>
            <p className="mb-1 text-xs font-bold text-slate-600">وإيه اللي هيحصل بعد كده؟ <span className="text-red-500">*</span></p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="الخطوة الجاية">
              {NEXT.map(([key, label, hint, tone]) => (
                <button key={key} type="button" role="radio" aria-checked={next === key} onClick={() => setNext(key)}
                  className={`rounded-xl border-2 p-2.5 text-right transition ${next === key ? `${tone} ring-2 ring-offset-1 ring-sky-300` : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  <span className="block text-sm font-extrabold">{label}</span>
                  <span className="mt-0.5 block text-[10px] font-normal leading-snug opacity-80">{hint}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="rounded-lg bg-sky-50 px-3 py-2 text-[11px] font-bold text-sky-800">📞 العميل ما اتكلمش — هتتحدد محاولة تانية وهتظهر في متابعاتك.</p>
        )}

        {effectiveNext === 'follow_up' && (
          <label className="block text-xs font-bold text-slate-600">
            نكلّمه تاني يوم
            <input type="date" value={nextDate} min={cairoDaysAhead(0)} onChange={e => setNextDate(e.target.value)} className={field} />
          </label>
        )}
        {effectiveNext === 'escalate' && (
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="نوع التصعيد">
            {([['critical', '🚨 مهم جدا'], ['repeated', '🔁 متكررة']] as const).map(([key, label]) => (
              <button key={key} type="button" role="radio" aria-checked={kind === key} onClick={() => setKind(key)}
                className={`rounded-lg border-2 px-3 py-1.5 text-xs font-bold ${kind === key ? 'border-purple-500 bg-purple-50 text-purple-800' : 'border-slate-200 text-slate-600'}`}>{label}</button>
            ))}
          </div>
        )}

        <p className="text-[11px] text-slate-500">بيتسجل على المشكلة وفي ملف العميل باسمك.</p>
        <div className="flex gap-2">
          <button type="button" disabled={saving || !ready} onClick={() => onSubmit({ outcome, cause: cause.trim(), said: said.trim(), next: effectiveNext as Next, nextDate, kind })}
            className="flex-1 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
            {saving ? 'جارى الحفظ…' : 'سجّل ونفّذ'}
          </button>
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">إلغاء</button>
        </div>
      </div>
    </Modal>
  );
}
