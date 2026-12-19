import { Star } from 'lucide-react';
import { npsLook, percentOf } from './npsRules';

/** The coloured header: the score, its word, and the three groups with their share. */
export function NpsHeader({ nps, promoters, passives, detractors, total }: { nps: number; promoters: number; passives: number; detractors: number; total: number }) {
  const look = npsLook(nps);
  return (
      <div className={`bg-gradient-to-l ${look.gradient} rounded-2xl p-5 text-white`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2"><Star size={22} /> لوحة NPS - رضا العملاء</h2>
            <p className="text-white/80 text-sm mt-0.5">مؤشر ولاء العملاء — تقدير من حالة اشتراك اللي اشتركوا في الفترة</p>
            <p className="text-white/70 text-[11px] mt-0.5">خلّص الكورس = محب · بيتعلم أو موقف = محايد · استرد = ناقد. مش ردود العملاء — دي في صفحة «التقييمات».</p>
          </div>
          <div className="text-center bg-white/20 rounded-2xl px-8 py-3">
            <div className="text-6xl font-black">{nps}</div>
            <div className="text-sm text-white/80 mt-1">مؤشر رضا العملاء</div>
            <div className="text-xs bg-white/20 rounded-full px-3 py-0.5 mt-1">{total > 0 ? look.label : 'مفيش بيانات'}</div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3 mt-4">
          {[
            { label: 'محبون', value: promoters, pct: percentOf(promoters, total), icon: '😍', bg: 'bg-green-500/30' },
            { label: 'محايدون', value: passives, pct: percentOf(passives, total), icon: '😐', bg: 'bg-yellow-500/30' },
            { label: 'ناقدون', value: detractors, pct: percentOf(detractors, total), icon: '😞', bg: 'bg-red-500/30' },
          ].map(s => (
            <div key={s.label} className={`${s.bg} rounded-xl p-3 text-center`}>
              <div className="text-2xl font-black">{s.value} <span className="text-base font-bold">({s.pct}%)</span></div>
              <div className="text-xs text-white/80">{s.icon} {s.label}</div>
            </div>
          ))}
        </div>
      </div>
  );
}
