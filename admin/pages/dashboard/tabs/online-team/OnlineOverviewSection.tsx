// «نظرة عامة»: the period's four figures, the two weekly charts, the two teams' short lists and the collection summary — currencies stay separate to avoid false totals.
import { AlertCircle, BarChart3, CreditCard, Monitor, Receipt, Users, Wallet } from 'lucide-react';
import { MiniBarChart, ProgressBar } from './TeamBits';
import {
  fmtMoney, formatCurrencyAmounts, medal,
  type CollectionStat, type CurrencyAmounts, type OnlineStat, type TeamMember,
} from './onlineTeamModel';

type Props = {
  paidThisPeriod: number; overdueInstallments: number; overdueByCurrency: CurrencyAmounts; paymentsInPeriod: number; activeClients: number;
  weeklyChartData: { label: string; value: number }[]; collectionChartData: { label: string; value: number }[];
  onlineTeam: TeamMember[]; collectionTeam: TeamMember[];
  onlineStats: OnlineStat<TeamMember>[]; collectionStats: CollectionStat<TeamMember>[];
};

const sum = (data: { value: number }[]) => data.reduce((s, d) => s + d.value, 0);

function WeekChart({ title, icon, data, color }: { title: string; icon: React.ReactNode; data: { label: string; value: number }[]; color: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-gray-800 flex items-center gap-1.5">{icon} {title}</h3>
        <span className="text-xs text-gray-400">{fmtMoney(sum(data))} ج</span>
      </div>
      <MiniBarChart data={data} color={color} height={60} />
      <div className="flex justify-between mt-1.5">
        {data.map((d, i) => (
          <div key={i} className="text-center" style={{ flex: 1 }}>
            <div className="text-xs text-gray-400">{d.label.split('-')[1]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function OnlineOverviewSection(p: Props) {
  return (
    <div className="space-y-5">
      {/* Stats cards row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'إجمالي محصل', value: fmtMoney(p.paidThisPeriod), sub: 'ج.م مكافئ — هذه الفترة', icon: Receipt, color: 'text-green-600', bg: 'bg-green-50' },
          { label: 'عملاء متأخرين (28 يوم)', value: p.overdueInstallments, sub: formatCurrencyAmounts(p.overdueByCurrency), icon: AlertCircle, color: 'text-red-600', bg: 'bg-red-50' },
          { label: 'حركات تحصيل', value: p.paymentsInPeriod, sub: 'دفعات مؤكدة', icon: CreditCard, color: 'text-cyan-600', bg: 'bg-cyan-50' },
          { label: 'عملاء نشطون', value: p.activeClients, sub: 'أونلاين', icon: Users, color: 'text-teal-600', bg: 'bg-teal-50' },
        ].map(c => (
          <div key={c.label} className={`${c.bg} rounded-2xl p-4`}>
            <div className="flex items-start justify-between mb-1">
              <c.icon size={18} className={`${c.color} opacity-70`} />
            </div>
            <div className={`text-2xl font-black ${c.color}`}>{c.value}</div>
            <div className="text-xs text-gray-500 mt-0.5">{c.label}</div>
            <div className="text-xs text-gray-400">{c.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <WeekChart title="إيرادات آخر 7 أيام" icon={<BarChart3 size={16} className="text-teal-500" />} data={p.weeklyChartData} color="bg-teal-400" />
        <WeekChart title="تحصيل أقساط آخر 7 أيام" icon={<CreditCard size={16} className="text-cyan-500" />} data={p.collectionChartData} color="bg-cyan-400" />
      </div>

      {/* Quick team cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-2">
            <Monitor size={16} className="text-teal-500" />
            <span className="font-bold text-gray-800">فريق الأونلاين</span>
            <span className="mr-auto text-xs bg-teal-100 text-teal-600 px-2 py-0.5 rounded-full">{p.onlineTeam.length} موظف</span>
          </div>
          <div className="divide-y divide-gray-50">
            {p.onlineTeam.length === 0
              ? <p className="p-6 text-center text-gray-400 text-sm">لا يوجد فريق أونلاين نشط</p>
              : p.onlineStats.map((stat, idx) => (
                <div key={stat.staff.id} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-mono text-gray-400 w-4">{medal(idx)}</span>
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-teal-500 to-cyan-500 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      {stat.staff.name.slice(0, 2)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm text-gray-800">{stat.staff.name}</div>
                      {stat.target > 0 && (
                        <div className="mt-1 w-full">
                          <ProgressBar value={stat.subsCount} max={stat.target} color="bg-teal-400" showPct />
                        </div>
                      )}
                    </div>
                    <div className="text-right text-xs">
                      <span className="font-bold text-teal-600">{stat.subsCount}</span>
                      <span className="text-gray-400"> عميل</span>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-2">
            <Wallet size={16} className="text-cyan-500" />
            <span className="font-bold text-gray-800">فريق التحصيل</span>
            <span className="mr-auto text-xs bg-cyan-100 text-cyan-600 px-2 py-0.5 rounded-full">{p.collectionTeam.length} موظف</span>
          </div>
          <div className="divide-y divide-gray-50">
            {p.collectionTeam.length === 0
              ? <p className="p-6 text-center text-gray-400 text-sm">لا يوجد فريق تحصيل نشط</p>
              : p.collectionStats.map((stat, idx) => (
                <div key={stat.staff.id} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-mono text-gray-400 w-4">{medal(idx)}</span>
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-500 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      {stat.staff.name.slice(0, 2)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm text-gray-800">{stat.staff.name}</div>
                      {stat.target > 0 && (
                        <div className="mt-1 w-full">
                          <ProgressBar value={stat.collected} max={stat.target} color="bg-cyan-400" showPct />
                        </div>
                      )}
                    </div>
                    <div className="text-right text-xs">
                      <span className="font-bold text-cyan-600">{fmtMoney(stat.collected)}</span>
                      <span className="text-gray-400"> ج</span>
                      {stat.overdueCount > 0 && <div className="text-red-400">{stat.overdueCount} متأخر</div>}
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Installment overview — currencies stay separate to avoid false totals. */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5">
        <div className="flex items-center gap-2 mb-4">
          <Receipt size={17} className="text-amber-500" />
          <h3 className="font-bold text-gray-800">ملخص التحصيل والمتأخرات</h3>
        </div>
        <div className="flex flex-wrap justify-between gap-3 text-sm">
          <span className="text-green-600 font-medium">محصل: {fmtMoney(p.paidThisPeriod)} ج.م مكافئ</span>
          <span className="text-red-500 font-medium">متأخر: {formatCurrencyAmounts(p.overdueByCurrency)}</span>
        </div>
        <p className="text-xs text-gray-400 mt-2">المتأخرات معروضة بكل عملة منفصلة؛ لا يتم جمع عملات مختلفة في نسبة مضللة.</p>
      </div>
    </div>
  );
}
