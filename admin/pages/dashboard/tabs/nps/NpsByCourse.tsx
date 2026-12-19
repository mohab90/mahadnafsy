import { Award } from 'lucide-react';
import { barColor, barWidth, type courseBreakdown } from './npsRules';

/** The courses with answers, best first, each a bar on the −100…100 scale. */
export function NpsByCourse({ rows }: { rows: ReturnType<typeof courseBreakdown<{ id: string; title: string }>> }) {
  return (
          <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
          <h3 className="font-bold text-gray-800 mb-1 flex items-center gap-2"><Award size={16} className="text-indigo-500" /> NPS حسب الكورس</h3>
          <p className="mb-3 text-[11px] text-gray-500">أكتر الكورسات مشتركين في الفترة. المشترك اللي في أكتر من كورس بيتحسب في كل كورس، والمشترك من غير كورس مش هنا — فالمجموع مش لازم يساوي الإجمالي فوق.</p>
          <div className="space-y-3">
            {rows.map((b, i) => {
              const npsCol = barColor(b.nps);
              return (
                <div key={b.course.id} className="flex items-center gap-3">
                  <span className="text-sm font-bold text-gray-400 w-5">{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between mb-0.5">
                      <span className="text-sm font-medium text-gray-800 truncate">{b.course.title}</span>
                      <span className="text-xs text-gray-400 shrink-0 mr-2">{b.count} مشترك</span>
                    </div>
                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${barWidth(b.nps)}%`, background: npsCol }} />
                    </div>
                  </div>
                  <span className="text-sm font-black w-10 text-right" style={{ color: npsCol }}>{b.nps}</span>
                </div>
              );
            })}
          </div>
        </div>
  );
}
