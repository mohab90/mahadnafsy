// «فريق الأونلاين»: one card per customer-service employee — their payments, clients and revenue in the period, and their monthly target (clients).
import { Calendar, Monitor, Phone, Trophy } from 'lucide-react';
import { ProgressBar } from './TeamBits';
import { fmtMoney, medal, motivationOf, MOTIVATE_ONLINE, pct, progressTone, type OnlineStat, type TeamMember } from './onlineTeamModel';

const TONE: Record<ReturnType<typeof progressTone>, string> = { done: 'text-green-600 font-bold', ok: 'text-yellow-600', behind: 'text-red-500' };

export function OnlineMembersSection({ team, stats }: { team: TeamMember[]; stats: OnlineStat<TeamMember>[] }) {
  return (
    <div className="space-y-4">
      {/* Team summary bar */}
      <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 flex flex-wrap gap-4 items-center">
        <div className="flex items-center gap-2">
          <Monitor size={18} className="text-teal-600" />
          <span className="font-bold text-teal-700">فريق الأونلاين ({team.length})</span>
        </div>
        <div className="flex gap-4 text-sm text-gray-600">
          <span>إجمالي الدفعات: <strong>{stats.reduce((s, x) => s + x.paymentsCount, 0)}</strong></span>
          <span>إجمالي العملاء: <strong>{stats.reduce((s, x) => s + x.subsCount, 0)}</strong></span>
          <span>إجمالي الإيراد: <strong>{fmtMoney(stats.reduce((s, x) => s + x.revenue, 0))} ج</strong></span>
        </div>
        <p className="text-xs text-teal-600 italic mr-auto hidden sm:block">
          {motivationOf(MOTIVATE_ONLINE, new Date().getDay())}
        </p>
      </div>

      {stats.length === 0 ? (
        <div className="py-16 text-center text-gray-400">
          <Monitor size={48} className="mx-auto mb-3 opacity-30" />
          <p>لا يوجد موظفين بدور "خدمة عملاء" نشطين</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {stats.map((stat, idx) => {
            const hasTarget = stat.target > 0;
            const progress = hasTarget ? pct(stat.subsCount, stat.target) : 0;
            const achieved = hasTarget && progress >= 100;
            return (
              <div key={stat.staff.id}
                className={`bg-white border rounded-2xl shadow-sm overflow-hidden transition-all ${achieved ? 'border-green-300' : 'border-gray-200'}`}>
                {achieved && (
                  <div className="bg-green-500 text-white text-xs font-bold py-1 text-center flex items-center justify-center gap-1">
                    <Trophy size={11} /> حقق الهدف! 🎉
                  </div>
                )}
                <div className="p-4">
                  <div className="flex items-start gap-3">
                    <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${idx === 0 ? 'from-yellow-400 to-amber-500' : idx === 1 ? 'from-gray-300 to-gray-400' : 'from-teal-500 to-cyan-500'} text-white flex items-center justify-center font-bold text-base shrink-0`}>
                      {stat.staff.name.slice(0, 2)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-gray-800">{stat.staff.name}</span>
                        <span className="text-base">{medal(idx)}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        <span className="text-xs bg-teal-100 text-teal-700 px-2 py-0.5 rounded-full">خدمة عملاء</span>
                        {stat.staff.phone && (
                          <a href={`tel:${stat.staff.phone}`} className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full flex items-center gap-0.5 hover:bg-gray-200">
                            <Phone size={9} /> {stat.staff.phone}
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* KPI grid */}
                  <div className="grid grid-cols-3 gap-2 mt-4">
                    <div className="bg-teal-50 rounded-xl p-2 text-center">
                      <div className="text-lg font-black text-teal-600">{stat.paymentsCount}</div>
                      <div className="text-xs text-teal-400">دفعات</div>
                    </div>
                    <div className="bg-cyan-50 rounded-xl p-2 text-center">
                      <div className="text-lg font-black text-cyan-600">{stat.subsCount}</div>
                      <div className="text-xs text-cyan-400">عملاء</div>
                    </div>
                    <div className="bg-indigo-50 rounded-xl p-2 text-center">
                      <div className="text-sm font-black text-indigo-600">{fmtMoney(stat.revenue)}</div>
                      <div className="text-xs text-indigo-400">ج</div>
                    </div>
                  </div>

                  {/* Target progress */}
                  {hasTarget && (
                    <div className="mt-3">
                      <div className="flex justify-between text-xs text-gray-500 mb-1">
                        <span>الهدف الشهري: {stat.target} عميل</span>
                        <span className={TONE[progressTone(progress)]}>{progress}%</span>
                      </div>
                      <ProgressBar value={stat.subsCount} max={stat.target} color="bg-teal-400" height="h-3" />
                      <div className="text-xs text-gray-400 mt-0.5 text-left">
                        {stat.target - stat.subsCount > 0 ? `متبقي ${stat.target - stat.subsCount} عميل` : 'تجاوز الهدف!'}
                      </div>
                    </div>
                  )}

                  {/* Join date */}
                  {stat.staff.joinedAt && (
                    <div className="mt-2 text-xs text-gray-400 flex items-center gap-1">
                      <Calendar size={10} /> انضم: {stat.staff.joinedAt}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
