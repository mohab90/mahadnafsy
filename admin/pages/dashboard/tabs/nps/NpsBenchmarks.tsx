import { NPS_BANDS } from './npsRules';

/** The sector benchmarks card: static reference figures. */
export function NpsBenchmarks() {
  return (
      <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4">
        <h3 className="font-bold text-indigo-800 mb-3 text-sm">🏆 معايير NPS العالمية (قطاع التعليم)</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-sm">
          {NPS_BANDS.map(b => (
            <div key={b.range} className="bg-white rounded-xl p-2 shadow-sm">
              <div className={`text-lg font-black ${b.color}`}>{b.range}</div>
              <div className="text-xs text-gray-500">{b.label}</div>
            </div>
          ))}
        </div>
        <p className="text-xs text-indigo-600 mt-3">💡 متوسط NPS في قطاع التعليم الإلكتروني عالمياً: 45-55. الأفضل في الفئة: +70</p>
      </div>
  );
}
