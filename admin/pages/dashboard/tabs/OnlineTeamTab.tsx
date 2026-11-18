import React, { useState } from 'react';
import { AlertCircle, BarChart3, Headphones, Monitor, Target, TrendingUp, Users, Wallet } from 'lucide-react';
import { useAccess } from '../../../hooks/useAccess';
import OnlineLoadSection from './online-team/OnlineLoadSection';
import { OnlineOverviewSection } from './online-team/OnlineOverviewSection';
import { OnlineMembersSection } from './online-team/OnlineMembersSection';
import { CollectionMembersSection } from './online-team/CollectionMembersSection';
import { TargetsSection } from './online-team/TargetsSection';
import { useOnlineTeam } from './online-team/useOnlineTeam';
import { fmtMoney, RANGE_OPTIONS, type SubTab } from './online-team/onlineTeamModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
interface Props { notify: NotifyFn; }

/** «مركز الأونلاين والتحصيل»: the two teams' period, their members and their monthly targets. */
const OnlineTeamTab: React.FC<Props> = ({ notify }) => {
  // POST /api/admin/sales-targets is behind manage_sales_team; this tab's gate
  // is manage_subscribers. support, collection and reception_daqqi all hold the
  // second without the first — and a collection officer is this tab's core
  // audience, so the person most likely to press تعديل الأهداف was the one
  // guaranteed to have every save rejected.
  const access = useAccess();
  const canManageTargets = access.can('manage_sales_team');
  // The collections, the overdue instalments and the targets are the department's money (manage_subscribers). Whoever holds only view_perf_online opens this page
  // for «توزيع العملاء» — figures that name no client and no amount.
  const seesMoney = access.can('manage_subscribers');
  const [activeSubTab, setActiveSubTab] = useState<SubTab>(seesMoney ? 'overview' : 'load');
  const team = useOnlineTeam(notify, seesMoney);

  const SUB_TABS: { key: SubTab; label: string; icon: React.ElementType }[] = [
    ...(seesMoney ? [
      { key: 'overview' as const, label: 'نظرة عامة', icon: BarChart3 },
      { key: 'online' as const, label: 'فريق الأونلاين', icon: Monitor },
      { key: 'collection' as const, label: 'فريق التحصيل', icon: Wallet },
      { key: 'targets' as const, label: 'الأهداف', icon: Target },
    ] : []),
    { key: 'load', label: 'توزيع العملاء', icon: Users },
  ];

  return (
    <div className="space-y-5" dir="rtl">

      {/* ── Header ───────────────────────────────────────────────── */}
      <div className="bg-gradient-to-l from-teal-700 to-cyan-600 rounded-2xl p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Headphones size={22} /> مركز الأونلاين والتحصيل
            </h2>
            <p className="text-teal-200 text-sm mt-0.5">
              الأونلاين ({team.onlineTeam.length}) · التحصيل ({team.collectionTeam.length}) · {team.month}
            </p>
          </div>
          {seesMoney && (
            <div className="flex bg-white/10 rounded-xl overflow-hidden">
              {RANGE_OPTIONS.map(opt => (
                <button key={opt.key} onClick={() => team.setTimeRange(opt.key)}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${team.timeRange === opt.key ? 'bg-white text-teal-700' : 'text-teal-100 hover:bg-white/10'}`}>
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* KPI grid */}
        {seesMoney && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
            {[
              { label: 'فريق الأونلاين', value: team.onlineTeam.length, icon: Monitor, bg: 'bg-teal-500/30' },
              { label: 'فريق التحصيل', value: team.collectionTeam.length, icon: Wallet, bg: 'bg-cyan-500/30' },
              { label: 'أقساط متأخرة', value: team.overdueInstallments, icon: AlertCircle, bg: team.overdueInstallments > 0 ? 'bg-red-500/30' : 'bg-green-500/30' },
              { label: 'متحصل هذه الفترة', value: `${fmtMoney(team.paidThisPeriod)} ج`, icon: TrendingUp, bg: 'bg-white/15' },
            ].map(stat => (
              <div key={stat.label} className={`${stat.bg} rounded-xl p-3 flex items-center gap-2.5`}>
                <stat.icon size={18} className="opacity-80 shrink-0" />
                <div>
                  <div className="text-lg font-bold leading-none">{stat.value}</div>
                  <div className="text-xs text-teal-200 mt-0.5">{stat.label}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Sub-tabs nav ──────────────────────────────────────────── */}
      <div className="flex gap-2 bg-gray-100 rounded-xl p-1 overflow-x-auto">
        {SUB_TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} onClick={() => setActiveSubTab(key)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
              activeSubTab === key ? 'bg-white shadow-sm text-teal-700 font-bold' : 'text-gray-500 hover:text-gray-700'
            }`}>
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {activeSubTab === 'load' && <OnlineLoadSection />}
      {activeSubTab === 'overview' && <OnlineOverviewSection {...team} />}
      {activeSubTab === 'online' && <OnlineMembersSection team={team.onlineTeam} stats={team.onlineStats} />}
      {activeSubTab === 'collection' && (
        <CollectionMembersSection team={team.collectionTeam} stats={team.collectionStats} overdueInstallments={team.overdueInstallments} overdueByCurrency={team.overdueByCurrency} />
      )}
      {activeSubTab === 'targets' && (
        <TargetsSection month={team.month} canManageTargets={canManageTargets} editMode={team.editMode}
          onStartEdit={team.startEdit} onSave={() => void team.saveEdit()} onCancel={team.cancelEdit}
          editingTargets={team.editingTargets} onTarget={(staffId, value) => team.setEditingTargets(prev => ({ ...prev, [staffId]: value }))}
          onlineStats={team.onlineStats} collectionStats={team.collectionStats} />
      )}
    </div>
  );
};

export default OnlineTeamTab;
