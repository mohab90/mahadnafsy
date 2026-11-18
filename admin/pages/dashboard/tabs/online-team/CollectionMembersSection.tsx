// «فريق التحصيل»: one card per collection officer — their clients, what is overdue on them, what they collected, and their monthly target (money) with the commission it earns.
import { AlertCircle, Award, Trophy, Wallet } from 'lucide-react';
import { ProgressBar } from './TeamBits';
import {
  fmtMoney, formatCurrencyAmounts, medal, motivationOf, MOTIVATE_COLLECTION, pct, progressTone,
  type CollectionStat, type CurrencyAmounts, type TeamMember,
} from './onlineTeamModel';

const TONE: Record<ReturnType<typeof progressTone>, string> = { done: 'text-green-600 font-bold', ok: 'text-yellow-600', behind: 'text-red-500' };

type Props = { team: TeamMember[]; stats: CollectionStat<TeamMember>[]; overdueInstallments: number; overdueByCurrency: CurrencyAmounts };

export function CollectionMembersSection({ team, stats, overdueInstallments, overdueByCurrency }: Props) {
  return (
    <div className="space-y-4">
      {/* Urgent alert */}
      {overdueInstallments > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertCircle size={20} className="text-red-500 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-red-700">{overdueInstallments} قسط متأخر يحتاج متابعة</div>
            <div className="text-sm text-red-500 mt-0.5">
              المبالغ المتأخرة حسب العملة: <strong>{formatCurrencyAmounts(overdueByCurrency)}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Team summary bar */}
      <div className="bg-cyan-50 border border-cyan-200 rounded-2xl p-4 flex flex-wrap gap-4 items-center">
        <div className="flex items-center gap-2">
          <Wallet size={18} className="text-cyan-600" />
          <span className="font-bold text-cyan-700">فريق التحصيل ({team.length})</span>
        </div>
        <div className="flex gap-4 text-sm text-gray-600">
          <span>محصل: <strong className="text-green-600">{fmtMoney(stats.reduce((s, x) => s + x.collected, 0))} ج</strong></span>
          <span>متأخر مجمل: <strong className="text-red-500">{stats.reduce((s, x) => s + x.overdueCount, 0)}</strong></span>
        </div>
        <p className="text-xs text-cyan-600 italic mr-auto hidden sm:block">
          {motivationOf(MOTIVATE_COLLECTION, new Date().getDay())}
        </p>
      </div>

      {stats.length === 0 ? (
        <div className="py-16 text-center text-gray-400">
          <Wallet size={48} className="mx-auto mb-3 opacity-30" />
          <p>لا يوجد موظفين بدور "تحصيل" نشطين</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {stats.map((stat, idx) => {
            const hasTarget = stat.target > 0;
            const progress = hasTarget ? pct(stat.collected, stat.target) : 0;
            const achieved = hasTarget && progress >= 100;
            return (
              <div key={stat.staff.id}
                className={`bg-white border rounded-2xl shadow-sm overflow-hidden transition-all ${achieved ? 'border-green-300' : stat.overdueCount > 0 ? 'border-amber-200' : 'border-gray-200'}`}>
                {achieved && (
                  <div className="bg-green-500 text-white text-xs font-bold py-1 text-center flex items-center justify-center gap-1">
                    <Trophy size={11} /> حقق الهدف! 🎉
                  </div>
                )}
                {!achieved && stat.overdueCount > 0 && (
                  <div className="bg-amber-400 text-white text-xs font-bold py-1 text-center">
                    ⚠️ {stat.overdueCount} قسط متأخر
                  </div>
                )}
                <div className="p-4">
                  <div className="flex items-start gap-3">
                    <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${idx === 0 ? 'from-yellow-400 to-amber-500' : idx === 1 ? 'from-gray-300 to-gray-400' : 'from-cyan-500 to-blue-500'} text-white flex items-center justify-center font-bold text-base shrink-0`}>
                      {stat.staff.name.slice(0, 2)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-gray-800">{stat.staff.name}</span>
                        <span className="text-base">{medal(idx)}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        <span className="text-xs bg-cyan-100 text-cyan-700 px-2 py-0.5 rounded-full">تحصيل</span>
                        {stat.staff.commissionRate && (
                          <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">{stat.staff.commissionRate}% عمولة</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* KPI grid */}
                  <div className="grid grid-cols-3 gap-2 mt-4">
                    <div className="bg-cyan-50 rounded-xl p-2 text-center">
                      <div className="text-lg font-black text-cyan-600">{stat.subsCount}</div>
                      <div className="text-xs text-cyan-400">عملاء</div>
                    </div>
                    <div className={`rounded-xl p-2 text-center ${stat.overdueCount > 0 ? 'bg-red-50' : 'bg-green-50'}`}>
                      <div className={`text-lg font-black ${stat.overdueCount > 0 ? 'text-red-600' : 'text-green-600'}`}>{stat.overdueCount}</div>
                      <div className="text-xs text-gray-400">متأخر</div>
                    </div>
                    <div className="bg-green-50 rounded-xl p-2 text-center">
                      <div className="text-sm font-black text-green-600">{fmtMoney(stat.collected)}</div>
                      <div className="text-xs text-green-400">ج محصل</div>
                    </div>
                  </div>

                  {/* Target progress */}
                  {hasTarget && (
                    <div className="mt-3">
                      <div className="flex justify-between text-xs text-gray-500 mb-1">
                        <span>الهدف: {fmtMoney(stat.target)} ج</span>
                        <span className={TONE[progressTone(progress)]}>{progress}%</span>
                      </div>
                      <ProgressBar value={stat.collected} max={stat.target} color="bg-cyan-400" height="h-3" />
                      {stat.staff.commissionRate && stat.commissionEarned > 0 && (
                        <div className="text-xs text-green-600 mt-0.5 flex items-center gap-1">
                          <Award size={10} /> عمولة متوقعة: {fmtMoney(stat.commissionEarned)} ج
                        </div>
                      )}
                    </div>
                  )}

                  {/* Overdue amount */}
                  {stat.overdueCount > 0 && (
                    <div className="mt-2 bg-red-50 rounded-xl px-3 py-2 text-xs text-red-600 flex items-center justify-between">
                      <span className="flex items-center gap-1"><AlertCircle size={10} /> مبلغ متأخر</span>
                      <strong>{formatCurrencyAmounts(stat.overdueByCurrency)}</strong>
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
