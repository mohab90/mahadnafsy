import { Star, TrendingUp } from 'lucide-react';
import { barHeight, percentOf, trendBars } from './npsRules';

/** The six-month trend bars and the satisfaction score with the three groups' shares. */
export function NpsTrendAndSatisfaction({ trend, satisfaction, promoters, passives, detractors, total }: {
  trend: ReturnType<typeof trendBars>; satisfaction: number; promoters: number; passives: number; detractors: number; total: number;
}) {
  const trendMax = Math.max(...trend.map(t => Math.abs(t.nps)), 1);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 6-Month Trend */}
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
          <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2"><TrendingUp size={16} className="text-indigo-500" /> اتجاه NPS (6 أشهر)</h3>
          <div className="flex items-end gap-2" style={{ height: 120 }}>
            {trend.map((t, i) => {
              const height = barHeight(t.nps, trendMax);
              const isPositive = t.nps >= 0;
              return (
                <div key={i} className="flex-1 flex flex-col items-center gap-1">
                  <div className="text-xs font-bold" style={{ color: isPositive ? '#22c55e' : '#ef4444' }}>{t.nps}</div>
                  <div className="w-full rounded-t relative" style={{ height: `${height}%`, background: isPositive ? '#22c55e' : '#ef4444', minHeight: 4 }} />
                  <div className="text-xs text-gray-400">{t.label}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Satisfaction breakdown */}
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
          <h3 className="font-bold text-gray-800 mb-3 flex items-center gap-2"><Star size={16} className="text-amber-500" /> معدل الرضا: {satisfaction}/5 <span className="text-[11px] font-normal text-gray-400">(تقدير من حالة الاشتراك)</span></h3>
          <div className="flex items-center gap-2 mb-4">
            {[1,2,3,4,5].map(s => (
              <Star key={s} size={28} fill={s <= satisfaction ? '#f59e0b' : 'none'} color={s <= satisfaction ? '#f59e0b' : '#d1d5db'} />
            ))}
            <span className="text-2xl font-black text-amber-600 mr-1">{satisfaction}</span>
          </div>
          <div className="space-y-2">
            {[
              { label: 'محبون', value: promoters, total, color: 'bg-green-500', textColor: 'text-green-700' },
              { label: 'محايدون', value: passives, total, color: 'bg-yellow-400', textColor: 'text-yellow-700' },
              { label: 'ناقدون', value: detractors, total, color: 'bg-red-400', textColor: 'text-red-700' },
            ].map(row => (
              <div key={row.label} className="flex items-center gap-2">
                <span className="text-xs w-20 text-gray-500">{row.label}</span>
                <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${row.color}`} style={{ width: `${percentOf(row.value, row.total)}%` }} />
                </div>
                <span className={`text-xs font-bold w-16 text-right ${row.textColor}`}>
                  {row.value} ({percentOf(row.value, row.total)}%)
                </span>
              </div>
            ))}
          </div>
        </div>
    </div>
  );
}
