import { cairoDay } from '../../../shared/cairoDate';
import StaffRoundProgress from './StaffRoundProgress';
import { fmtPlain as fmt, type StaffActivity } from './types';

type Props = { perf: StaffActivity; commissionPct: number; roundProgress: React.ComponentProps<typeof StaffRoundProgress>['progress'] | null | undefined };

/** BOOKINGS TAB — the payments the employee's clients made, by period, then the list. */
export default function StaffBookingsTab({ perf, commissionPct, roundProgress }: Props) {
  return (
    <div className="space-y-4">
      {roundProgress && <StaffRoundProgress progress={roundProgress} />}
      <div className="flex items-center gap-3">
        <h3 className="font-bold text-gray-800 text-lg">سجل الحجوزات والإيرادات</h3>
        <span className="bg-emerald-100 text-emerald-700 text-sm font-bold px-3 py-1 rounded-full">
          {perf.bookingsTotal.toLocaleString('ar-EG-u-nu-latn')} دفعة · {fmt(perf.revTotal)} ج.م
        </span>
      </div>
      {/* Revenue periods */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'اليوم', rev: perf.revToday, color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
          { label: 'بالأمس', rev: perf.revYest, color: 'bg-green-50 text-green-700 border-green-200' },
          { label: 'هذا الأسبوع', rev: perf.revWeek, color: 'bg-teal-50 text-teal-700 border-teal-200' },
          { label: 'الإجمالي', rev: perf.revTotal, color: 'bg-blue-50 text-blue-700 border-blue-200' },
        ].map(c => (
          <div key={c.label} className={`${c.color} border rounded-2xl p-4 text-center`}>
            <div className="text-2xl font-bold">{fmt(c.rev)}</div>
            <div className="text-xs mt-1 font-medium">ج.م — {c.label}</div>
            {c.rev > 0 && commissionPct > 0 && (
              <div className="text-[11px] text-orange-600 font-bold mt-0.5">
                عمولة: {fmt(Math.round(c.rev * commissionPct / 100))} ج
              </div>
            )}
          </div>
        ))}
      </div>
      {perf.bookings.length === 0 ? (
        <p className="text-center text-gray-400 py-10 bg-white rounded-2xl border border-gray-200">لا توجد حجوزات مسجلة بعد</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden divide-y divide-gray-100">
          {perf.bookings.map((b, idx) => (
            <div key={b.id ?? idx} className="px-5 py-3 flex items-center gap-4 hover:bg-gray-50 transition">
              <div className="flex-1 min-w-0">
                <p className="font-bold text-gray-800 text-sm">{b.subName}</p>
                {b.note && <p className="text-xs text-gray-500 mt-0.5">{b.note}</p>}
                {b.paymentType && (
                  <span className="text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded mt-0.5 inline-block">{b.paymentType}</span>
                )}
              </div>
              <div className="text-right flex-shrink-0">
                <div className="text-sm font-bold text-emerald-700">{fmt(b.amount)} {b.currency}</div>
                <div className="text-xs text-gray-400">{cairoDay(b.at)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
