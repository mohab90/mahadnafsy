// «مركز الأونلاين والتحصيل»'s data: what the teams collected, what is overdue and who holds how many clients, added up by the server for the period
// (GET /api/admin/online-team-summary) instead of out of every online client and every payment of the period; and the month's targets, with their save.
import { useEffect, useMemo, useState } from 'react';
import { cairoMonthOnly } from '../../../../../shared/cairoDate';
import { useSiteData } from '../../../../context/SiteDataContext';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import {
  chartData, collectionStatsOf, onlineStatsOf, overdueAmounts, pendingTargetSaves, settleTargetSaves, targetsFromRows, teamOf,
  type OnlineTeamSummary, type StaffTargets, type TimeRange,
} from './onlineTeamModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export function useOnlineTeam(notify: NotifyFn, seesMoney: boolean) {
  const { staffMembers } = useSiteData();
  const [summary, setSummary] = useState<OnlineTeamSummary | null>(null);
  const [timeRange, setTimeRange] = useState<TimeRange>('month');
  const [targets, setTargets] = useState<StaffTargets>({});
  const [editingTargets, setEditingTargets] = useState<StaffTargets>({});
  const [editMode, setEditMode] = useState(false);
  const month = cairoMonthOnly();

  const onlineTeam = useMemo(() => teamOf(staffMembers, 'support', summary?.team?.online), [staffMembers, summary]);
  const collectionTeam = useMemo(() => teamOf(staffMembers, 'collection', summary?.team?.collection), [staffMembers, summary]);

  useEffect(() => {
    if (!seesMoney) return;
    mysqlAdmin.listSalesTargets(cairoMonthOnly()).then(rows => {
      setTargets(targetsFromRows(rows, staffId => staffMembers.find(staff => staff.id === staffId)?.role));
    }).catch(() => notify('error', 'تعذر تحميل أهداف فريق الأونلاين والتحصيل'));
  }, [staffMembers, notify, seesMoney]);
  useEffect(() => {
    if (!seesMoney) return undefined;
    let live = true;
    mysqlAdmin.adminGet<OnlineTeamSummary>(`/admin/online-team-summary?range=${timeRange}`)
      .then(answer => { if (live) setSummary(answer); })
      .catch(() => { if (live) notify('error', 'تعذر تحميل حركة التحصيل الموحّدة'); });
    return () => { live = false; };
  }, [notify, timeRange, seesMoney]);

  const weeklyChartData = useMemo(() => chartData(summary?.weekly), [summary]);
  const collectionChartData = useMemo(() => chartData(summary?.collectionWeekly), [summary]);
  const onlineStats = useMemo(() => onlineStatsOf(onlineTeam, summary, targets), [onlineTeam, summary, targets]);
  const collectionStats = useMemo(() => collectionStatsOf(collectionTeam, summary, targets), [collectionTeam, summary, targets]);

  const startEdit = () => {
    const init: StaffTargets = {};
    [...onlineTeam, ...collectionTeam].forEach(s => { init[s.id] = targets[s.id] || 0; });
    setEditingTargets(init);
    setEditMode(true);
  };
  const saveEdit = async () => {
    // One request per staff member, so a failure part-way through used to leave
    // some targets saved while Promise.all rejected, the state update was skipped
    // and the table went back to showing the *old* numbers — a screen that
    // disagreed with the database. Only changed rows are sent, and whatever did
    // land is applied to the table so the two always match.
    const pending = pendingTargetSaves(onlineTeam, collectionTeam, editingTargets, targets, cairoMonthOnly());
    if (!pending.length) { setEditMode(false); notify('info', 'لا يوجد تغيير في الأهداف'); return; }

    const results = await Promise.allSettled(pending.map(p => mysqlAdmin.saveSalesTarget(p.body)));
    const { next, failed } = settleTargetSaves(pending, results, editingTargets, targets);
    setTargets(next);
    if (failed.length) {
      notify('error', `تعذر حفظ هدف: ${failed.join('، ')} — الباقي اتحفظ`);
      setEditingTargets(next);
      return;
    }
    setEditMode(false);
    notify('success', `تم حفظ ${pending.length} هدف في قاعدة البيانات`);
  };

  return {
    month, timeRange, setTimeRange, onlineTeam, collectionTeam, onlineStats, collectionStats,
    paidThisPeriod: summary?.paid.total ?? 0, paymentsInPeriod: summary?.paid.count ?? 0,
    overdueInstallments: summary?.overdue.count ?? 0, overdueByCurrency: overdueAmounts(summary?.overdue.byCurrency), activeClients: summary?.activeClients ?? 0,
    weeklyChartData, collectionChartData,
    editMode, editingTargets, setEditingTargets, startEdit, saveEdit, cancelEdit: () => setEditMode(false),
  };
}
