import { cairoDaysAgo } from '../../../shared/cairoDate';
import StaffDailyBars from './StaffDailyBars';
import { fmtPlain as fmt, type StaffActivity } from './types';

type Props = { perf: StaffActivity; commissionPct: number };

/** The conversion rate over every lead the employee holds, a whole percent. */
export const conversionRate = (perf: Pick<StaffActivity, 'total' | 'converted'>) => (perf.total > 0 ? Math.round((perf.converted / perf.total) * 100) : 0);

/** REPORTS TAB — the period cards, the totals, the lead statuses and the last seven days. */
export default function StaffReportsTab({ perf, commissionPct }: Props) {
  const convRate = conversionRate(perf);
  const days = Array.from({ length: 7 }, (_, i) => cairoDaysAgo(6 - i));
  return (
    <div className="space-y-6">
      {/* Period cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'اليوم', leadsN: perf.today, calls: perf.callsToday, rev: perf.revToday },
          { label: 'بالأمس', leadsN: perf.yesterday, calls: perf.callsYest, rev: perf.revYest },
          { label: 'الأسبوع', leadsN: perf.week, calls: perf.callsWeek, rev: perf.revWeek },
          { label: 'الشهر', leadsN: perf.month, calls: perf.callsMonth, rev: perf.revMonth },
          { label: 'الإجمالي', leadsN: perf.total, calls: null, rev: perf.revTotal },
        ].map(p => (
          <div key={p.label} className="bg-white border border-gray-200 rounded-2xl p-4 text-center shadow-sm">
            <div className="text-xs font-bold text-gray-500 mb-1">{p.label}</div>
            <div className="text-3xl font-bold text-indigo-700">{p.leadsN}</div>
            <div className="text-[11px] text-gray-400 mb-1">ليد</div>
            {p.calls !== null && (
              <div className="text-[11px] text-blue-600 font-bold">📞 {p.calls} مكالمة</div>
            )}
            {p.rev > 0 && <div className="text-[11px] text-emerald-700 font-bold mt-0.5">{fmt(p.rev)} ج.م</div>}
            {p.rev > 0 && commissionPct > 0 && (
              <div className="text-[10px] text-orange-600 font-bold">
                عمولة: {fmt(Math.round(p.rev * commissionPct / 100))} ج
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <div className="bg-green-50 border border-green-200 rounded-2xl p-5 text-center">
          <div className="text-4xl font-bold text-green-700">{perf.converted}</div>
          <div className="text-sm text-green-600 mt-1">إجمالي تحوّل</div>
          <div className="text-2xl font-bold text-green-800 mt-2">{convRate}%</div>
          <div className="text-xs text-green-500">معدل التحويل</div>
        </div>
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 text-center">
          <div className="text-4xl font-bold text-blue-700">{perf.callsTotal.toLocaleString('ar-EG-u-nu-latn')}</div>
          <div className="text-sm text-blue-600 mt-1">إجمالي التواصل</div>
        </div>
        {perf.revTotal > 0 ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 text-center">
            <div className="text-3xl font-bold text-emerald-700">{fmt(perf.revTotal)}</div>
            <div className="text-sm text-emerald-600 mt-1">إيراد كلي (ج.م)</div>
            {commissionPct > 0 && (
              <>
                <div className="text-xl font-bold text-orange-700 mt-2">{fmt(perf.commission)}</div>
                <div className="text-xs text-orange-500">عمولة إجمالية</div>
              </>
            )}
          </div>
        ) : (
          <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 text-center">
            <div className="text-4xl font-bold text-gray-300">—</div>
            <div className="text-sm text-gray-500 mt-1">لا يوجد إيراد مسجل</div>
          </div>
        )}
      </div>

      {/* Status distribution */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
        <h4 className="text-sm font-bold text-gray-700 mb-3">توزيع حالات الليدز</h4>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
          {[
            { label: 'جديد', val: perf.pending, color: 'bg-gray-100 text-gray-700' },
            { label: 'تم التواصل', val: perf.contacted, color: 'bg-amber-50 text-amber-700' },
            { label: 'مهتم', val: perf.interested, color: 'bg-emerald-50 text-emerald-700' },
            { label: 'تحوّل', val: perf.converted, color: 'bg-green-50 text-green-700' },
            { label: 'لا يرد', val: perf.noAnswer, color: 'bg-orange-50 text-orange-700' },
            { label: 'غير مهتم / خسارة', val: perf.notInterested + perf.lost, color: 'bg-red-50 text-red-700' },
          ].map(st => (
            <div key={st.label} className={`${st.color} rounded-xl p-3 text-center`}>
              <div className="text-2xl font-bold">{st.val}</div>
              <div className="text-xs leading-tight mt-0.5">{st.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Charts: daily calls + conversions for the last 7 days */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <StaffDailyBars title="📞 المكالمات — آخر 7 أيام" titleClass="text-blue-700" days={days} values={perf.callsByDay} barColor="#6366f1" valueColor="#4f46e5" />
        <StaffDailyBars title="✅ التحويلات لحجوزات — آخر 7 أيام" titleClass="text-green-700" days={days} values={perf.conversionsByDay} barColor="#22c55e" valueColor="#16a34a" />
      </div>
    </div>
  );
}
