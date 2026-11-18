import { npsLook, scalePosition } from './npsRules';

/** The −100…100 scale with an arrow where this score stands. */
export function NpsScale({ nps }: { nps: number }) {
  const look = npsLook(nps);
  return (
      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
        <h3 className="font-bold text-gray-800 mb-3">مقياس NPS</h3>
        <div className="relative h-8 rounded-full overflow-hidden flex">
          <div className="bg-red-400" style={{ width: '30%' }} />
          <div className="bg-orange-300" style={{ width: '20%' }} />
          <div className="bg-yellow-300" style={{ width: '20%' }} />
          <div className="bg-lime-400" style={{ width: '15%' }} />
          <div className="bg-green-500" style={{ width: '15%' }} />
        </div>
        <div className="flex justify-between text-xs text-gray-500 mt-1">
          <span>-100</span><span className="text-red-500 font-bold">-50</span><span>0</span><span className="text-yellow-600 font-bold">30</span><span className="text-green-600 font-bold">50</span><span>100</span>
        </div>
        {/* Indicator */}
        <div className="relative mt-1" style={{ height: '16px' }}>
          <div className="absolute transform -translate-x-1/2" style={{ left: `${scalePosition(nps)}%`, top: 0 }}>
            <div className="w-0 h-0 border-l-4 border-r-4 border-b-8 border-l-transparent border-r-transparent border-b-gray-800 mx-auto" />
            <div className={`text-xs font-black text-center mt-0.5 ${look.text}`}>{nps}</div>
          </div>
        </div>
        <div className="flex justify-between text-xs text-gray-400 mt-2">
          <span className="text-red-500">سيء جداً</span>
          <span className="text-orange-500">سيء</span>
          <span className="text-yellow-600">مقبول</span>
          <span className="text-lime-600">جيد</span>
          <span className="text-green-600">ممتاز</span>
        </div>
      </div>
  );
}
