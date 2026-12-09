import { useCallback, useEffect, useState } from 'react';
import { Target, Trophy } from 'lucide-react';
import { mysqlAdmin, type MyTarget, type TargetPeriod } from '../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../lib/crmChanged';
import { useVisibleInterval } from '../../../../shared/useVisibleInterval';

/**
 * The employee's own target (8 Dec 2026): «لازم يبقى في لاين للتارجيت»، «عاوز كل روند يظهر للسيلز حقق كام»، and «هدف الشهر … يكون مشجع جداً على التارجيت».
 * One card, one source (GET /api/staff/my-target → api/lib/myTarget.js, the target the bonus is paid on), shown on «إحصائياتي» and on «أدائي» alike:
 * the line of the target with what is done, what is left and what a day needs, the milestone reached (50% / 80% / 100%), the bonus at the target and the
 * next step, and every round with what was done in it — this month's and last month's.
 */

const fmt = (value: number) => (Math.round(value * 10) / 10).toLocaleString('ar-EG-u-nu-latn');
const amountOf = (unit: 'bookings' | 'egp', value: number) => (unit === 'egp' ? `${fmt(value)} ج.م` : `${fmt(value)} حجز`);
const egp = (value: number) => `${Math.round(value).toLocaleString('ar-EG-u-nu-latn')} ج.م`;
const day = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

/** What the employee is told about where they stand — the milestone first, then what is left. */
export function cheerOf(period: TargetPeriod, unit: 'bookings' | 'egp'): { emoji: string; title: string; line: string } {
  if (period.milestone === 100) return { emoji: '🏆', title: 'حققت التارجيت!', line: `إنت بطل ${period.label} — كل ${unit === 'egp' ? 'جنيه' : 'حجز'} بعد كده زيادة ليك` };
  const left = `فاضلك ${amountOf(unit, period.remaining)}${period.daysLeft > 0 ? ` في ${fmt(period.daysLeft)} يوم — يعني ${amountOf(unit, period.perDay)} في اليوم` : ''}`;
  if (period.milestone === 80) return { emoji: '🥇', title: 'وصلت 80% من التارجيت!', line: `خط النهاية قدامك. ${left}` };
  if (period.milestone === 50) return { emoji: '🥈', title: 'عدّيت نص التارجيت!', line: `كمّل على نفس السرعة. ${left}` };
  return { emoji: '💪', title: period.achieved > 0 ? 'إنت ماشي، كمّل' : 'يلا نبدأ', line: left };
}

export function useMyTarget() {
  const [target, setTarget] = useState<MyTarget | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    mysqlAdmin.getMyTarget().then(answer => { setTarget(answer); setFailed(false); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  useVisibleInterval(load, 60_000);
  useEffect(() => {
    window.addEventListener(CRM_CHANGED_EVENT, load);
    return () => window.removeEventListener(CRM_CHANGED_EVENT, load);
  }, [load]);
  return { target, failed };
}

function Row({ period, unit, last }: { period: TargetPeriod; unit: 'bookings' | 'egp'; last?: boolean }) {
  const state = period.state === 'current' ? 'شغّال دلوقتي' : period.state === 'upcoming' ? 'لسه' : period.pct !== null && period.pct >= 100 ? 'اتقفل ✓' : 'خلص';
  return (
    <tr className={`border-t border-gray-100 ${period.state === 'current' ? 'bg-indigo-50/60 font-bold' : ''}`}>
      <td className="p-2">{last ? `${period.label} · الشهر اللي فات` : period.label}<div className="text-[10px] font-normal text-gray-400">{day(period.from)} – {day(period.to)}</div></td>
      <td className="p-2 tabular-nums">{amountOf(unit, period.target)}</td>
      <td className="p-2 tabular-nums">{amountOf(unit, period.achieved)}</td>
      <td className="p-2 tabular-nums">{period.pct === null ? '—' : `${period.pct}%`}</td>
      <td className="p-2 tabular-nums text-emerald-700">{period.bonus > 0 ? egp(period.bonus) : '—'}</td>
      <td className="p-2 text-[11px] text-gray-500">{state}</td>
    </tr>
  );
}

export default function MyTargetCard() {
  const { target, failed } = useMyTarget();
  if (!target) return failed ? <p className="rounded-2xl border border-gray-100 bg-white p-4 text-center text-sm text-gray-400">تعذّر تحميل التارجيت — هنحاول تاني بعد شوية</p> : null;
  if (!target.hasTarget) {
    return (
      <section className="rounded-2xl border border-gray-200 bg-white p-5 text-center shadow-sm" dir="rtl">
        <Target className="mx-auto mb-2 text-gray-300" />
        <p className="font-extrabold text-gray-700">مفيش تارجيت متحدد ليك لسه</p>
        <p className="mt-1 text-xs text-gray-400">التارجيت بيتحدد من نظام المكافآت في الموارد البشرية — اسأل مديرك.</p>
      </section>
    );
  }
  const { current, unit } = target;
  const pct = current.pct ?? 0;
  const pace = current.dayIn ? Math.min(100, Math.round((current.dayIn / current.days) * 100)) : 100;
  const cheer = cheerOf(current, unit);
  const bar = pct >= 100 ? 'bg-amber-400' : pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-sky-500' : 'bg-violet-500';
  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <Target size={17} className="text-emerald-600" />
        <h3 className="font-extrabold text-gray-900">{target.periods.length > 1 ? `تارجيت ${current.label}` : 'تارجيت الشهر'}</h3>
        <span className="mr-auto text-xs text-gray-400">{day(current.from)} – {day(current.to)}</span>
      </div>

      <div>
        <div className="mb-1.5 flex flex-wrap justify-between gap-2 text-sm">
          <span>حققت <b className="text-gray-900">{amountOf(unit, current.achieved)}</b> من <b className="text-gray-900">{amountOf(unit, current.target)}</b></span>
          <b className="text-lg text-gray-900">{pct}%</b>
        </div>
        <div className="relative h-5 overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="التارجيت">
          <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.min(100, pct)}%`, transition: 'width 1s ease-out' }} />
          {[50, 80].map(step => <div key={step} className="absolute top-0 bottom-0 w-px bg-white" style={{ right: `${step}%` }} />)}
          {current.state === 'current' && <div className="absolute top-0 bottom-0 w-0.5 bg-black/50" style={{ right: `${pace}%` }} title="المفروض تكون هنا النهارده" />}
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-gray-400"><span>0</span><span>50%</span><span>80%</span><span>100%</span></div>
        {current.state === 'current' && <p className="mt-1 text-[11px] text-gray-500">الخط الأسود = المفروض توصل له النهارده ({amountOf(unit, (current.target * pace) / 100)})</p>}
      </div>

      {/* What was recorded this month and does not count yet (api/lib/myTarget.js notCountedYet): a booking counts once the accounts desk confirms its payment. */}
      {target.notCounted && (target.notCounted.waiting > 0 || target.notCounted.refused > 0) && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          {target.notCounted.waiting > 0 && (
            <p>⏳ <b>{fmt(target.notCounted.waiting)}</b> {unit === 'bookings' ? 'حجز' : 'دفعة'} مستني تأكيد المحاسب{target.notCounted.waitingEgp > 0 ? ` (${fmt(target.notCounted.waitingEgp)} ج)` : ''} — هيتحسب في التارجيت أول ما يتأكد.</p>
          )}
          {target.notCounted.refused > 0 && (
            <p className="font-bold text-red-700">✗ {fmt(target.notCounted.refused)} دفعة رجعت من المحاسب الشهر ده — شوف السبب في «مدفوعاتي» وسجّلها تاني صح.</p>
          )}
        </div>
      )}

      <div className={`rounded-xl px-4 py-3 ${current.milestone === 100 ? 'bg-amber-50 text-amber-900' : 'bg-indigo-50 text-indigo-900'}`}>
        <p className="font-extrabold">{cheer.emoji} {cheer.title}</p>
        <p className="mt-0.5 text-sm">{cheer.line}</p>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1"><Trophy size={13} className="text-amber-500" />
            {current.milestone === 100 ? <>مكافأتك لحد دلوقتي <b>{egp(current.bonus)}</b></> : <>لو وصلت للتارجيت هتاخد <b>{egp(current.bonusAtTarget)}</b></>}
          </span>
          {target.next && current.milestone === 100 && <span>الخطوة الجاية: {amountOf(unit, target.next.at)} ← <b>{egp(target.next.bonus)}</b> (فاضلك {amountOf(unit, target.next.left)})</span>}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-right text-xs">
          <thead className="text-[11px] text-gray-500"><tr><th className="p-2">{unit === 'egp' ? 'الشهر' : 'الروند'}</th><th className="p-2">التارجيت</th><th className="p-2">حققت</th><th className="p-2">النسبة</th><th className="p-2">المكافأة</th><th className="p-2">الحالة</th></tr></thead>
          <tbody>
            {target.periods.map(period => <Row key={`n-${period.from}`} period={period} unit={unit} />)}
            {target.previous.map(period => <Row key={`p-${period.from}`} period={period} unit={unit} last />)}
          </tbody>
        </table>
      </div>
      {unit === 'bookings' && <p className="text-[10px] text-gray-400">الحجوزات متحسوبة زي المكافأة بالظبط: الكورس الغالي بيتحسب بأكتر من حجز.</p>}
    </section>
  );
}
