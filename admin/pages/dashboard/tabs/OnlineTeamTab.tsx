import { Monitor, Target, Users, Wallet } from 'lucide-react';
import { useAccess } from '../../../hooks/useAccess';
import { readsTeamReport } from '../../../lib/teamReportAccess';
import { ReportPage, TeamReport, useReportView, type ReportView } from '../../../components/reports/ReportPage';
import { useReportRange } from './management/reportKit';
import OnlineLoadSection from './online-team/OnlineLoadSection';
import { OnlineOverviewSection } from './online-team/OnlineOverviewSection';
import { TargetsSection } from './online-team/TargetsSection';
import { useOnlineTeam } from './online-team/useOnlineTeam';
import { RANGE_OPTIONS } from './online-team/onlineTeamModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «فريق الأونلاين والتحصيل» (25 Nov 2026): one frame where the page stacked the team report over a second screen of five tabs.
 *
 *   الفريق والتحصيل   the period's cards (clients, contacts, payments, collected, overdue now, all online money), the collection day by day, the top three, each
 *                     officer ranked with clients, contacts, follow-ups, payments, collected, certificates, target progress, overdue and payments waiting review
 *                     (GET /api/admin/team-hub/online) — what «نظرة عامة», «فريق الأونلاين» and «فريق التحصيل» each drew a piece of. An account that holds
 *                     the department's money (manage_subscribers) without its performance figures keeps the summary it had.
 *   توزيع العملاء     who carries how many clients and leads, and what they turn into (unchanged).
 *   الأهداف           the month's targets with their edit (manage_subscribers; the save is manage_sales_team).
 */
export default function OnlineTeamTab({ notify }: { notify: NotifyFn }) {
  const access = useAccess();
  const readsReport = readsTeamReport('online', access.can);
  // The collections, the overdue instalments and the targets are the department's money (manage_subscribers). Whoever holds only view_perf_online reads
  // the team report and «توزيع العملاء» — figures that name no client.
  const seesMoney = access.can('manage_subscribers');
  const views: ReportView[] = [
    ...(readsReport || seesMoney ? [{ key: 'team', label: 'الفريق والتحصيل', icon: Wallet }] : []),
    ...(readsReport ? [{ key: 'load', label: 'توزيع العملاء', icon: Users }] : []),
    ...(seesMoney ? [{ key: 'targets', label: 'الأهداف', icon: Target }] : []),
  ];
  const { view, choose } = useReportView(views);
  const period = useReportRange();
  const team = useOnlineTeam(notify, seesMoney);

  return (
    <ReportPage icon={Monitor} title="فريق وتقارير الأونلاين والتحصيل" subtitle={`الأونلاين (${team.onlineTeam.length}) · التحصيل (${team.collectionTeam.length}) · ${team.month}`} accent="blue"
      period={period} showPeriod={view === 'team' && readsReport} views={views} view={view} onView={choose}>
      {view === 'team' && (readsReport ? <TeamReport dept="online" period={period} /> : (
        <>
          <div className="flex flex-wrap gap-1 rounded-2xl border border-gray-200 bg-white p-2.5 shadow-sm">
            {RANGE_OPTIONS.map(option => (
              <button key={option.key} type="button" onClick={() => team.setTimeRange(option.key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${team.timeRange === option.key ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{option.label}</button>
            ))}
          </div>
          <OnlineOverviewSection {...team} />
        </>
      ))}
      {view === 'load' && <OnlineLoadSection notify={notify} canMoveClients={seesMoney && (access.viewer.isAdmin || ['online_manager', 'sales_collection_manager', 'manager', 'admin'].includes(access.viewer.role))} />}
      {view === 'targets' && (
        <TargetsSection month={team.month} canManageTargets={access.can('set_sales_targets')} editMode={team.editMode}
          onStartEdit={team.startEdit} onSave={() => void team.saveEdit()} onCancel={team.cancelEdit}
          editingTargets={team.editingTargets} onTarget={(staffId, value) => team.setEditingTargets(prev => ({ ...prev, [staffId]: value }))}
          onlineStats={team.onlineStats} collectionStats={team.collectionStats} />
      )}
    </ReportPage>
  );
}
