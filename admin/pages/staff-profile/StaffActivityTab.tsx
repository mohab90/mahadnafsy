import { cairoDateTime } from '../../../shared/cairoDate';
import type { StaffActivity } from './types';

const TYPE_ICON: Record<string, string> = { call: '📞', whatsapp: '💬', email: '✉️', meeting: '🤝' };
const TYPE_LABEL: Record<string, string> = { call: 'مكالمة', whatsapp: 'واتساب', email: 'بريد', meeting: 'اجتماع' };

/** ACTIVITY TAB — the contacts the employee logged: today's, yesterday's, the week's and the month's count, then the list. */
export default function StaffActivityTab({ perf }: { perf: StaffActivity }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h3 className="font-bold text-gray-800 text-lg">سجل النشاط الكامل</h3>
        <span className="bg-blue-100 text-blue-700 text-sm font-bold px-3 py-1 rounded-full">{perf.callsTotal.toLocaleString('ar-EG-u-nu-latn')} إجراء</span>
      </div>
      {/* Calls summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'اليوم', count: perf.callsToday, color: 'bg-blue-50 text-blue-700 border-blue-200' },
          { label: 'بالأمس', count: perf.callsYest, color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
          { label: 'هذا الأسبوع', count: perf.callsWeek, color: 'bg-violet-50 text-violet-700 border-violet-200' },
          { label: 'هذا الشهر', count: perf.callsMonth, color: 'bg-purple-50 text-purple-700 border-purple-200' },
        ].map(c => (
          <div key={c.label} className={`${c.color} border rounded-2xl p-4 text-center`}>
            <div className="text-3xl font-bold">📞 {c.count}</div>
            <div className="text-xs mt-1 font-medium">{c.label}</div>
          </div>
        ))}
      </div>
      {/* Communications list */}
      {perf.comms.length === 0 ? (
        <p className="text-center text-gray-400 py-10 bg-white rounded-2xl border border-gray-200">
          لا يوجد سجل نشاط بعد
        </p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden divide-y divide-gray-100">
          {perf.comms.map((c, idx) => {
            const isStatusChange = c.notes?.startsWith('🔄 تغيير الحالة');
            return (
              <div key={c.id ?? idx} className="px-5 py-3 flex items-start gap-3 hover:bg-gray-50 transition">
                <span className="text-lg flex-shrink-0 mt-0.5">{TYPE_ICON[c.type] || '📝'}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-gray-800 text-sm capitalize">{TYPE_LABEL[c.type] || 'ملاحظة'}</span>
                    {isStatusChange && (
                      <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-bold">تغيير حالة</span>
                    )}
                  </div>
                  {c.notes && <p className="text-sm text-gray-600 mt-0.5">{c.notes}</p>}
                  {c.outcome && <p className="text-xs text-gray-400 mt-0.5">النتيجة: {c.outcome}</p>}
                </div>
                <span className="text-xs text-gray-400 flex-shrink-0 whitespace-nowrap">{cairoDateTime(c.date)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
