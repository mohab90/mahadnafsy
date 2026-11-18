import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../../types';
import { lateUrl, reportUrl, teamUrl, type LateReply, type Report, type TeamReply } from './dokkiTeamRules';

/** The branch's report, its late clients and its team for the period. The team report may be refused to the viewer: it then reads as «not available», not as a failure of the page. */
export function useDokkiTeamReports(branch: { key: string; filter: string }, from: string, to: string, refresh: unknown, notify: NotifyFn) {
  const [report, setReport] = useState<Report | null>(null);
  const [late, setLate] = useState<LateReply | null>(null);
  const [team, setTeam] = useState<TeamReply | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [reportReply, lateReply, teamReply] = await Promise.all([
        mysqlAdmin.adminGet<Report>(reportUrl(branch.key, from, to)),
        mysqlAdmin.adminGet<LateReply>(lateUrl(branch.key)),
        mysqlAdmin.adminGet<TeamReply>(teamUrl(branch.filter, from, to)).catch(() => null),
      ]);
      setReport(reportReply); setLate(lateReply); setTeam(teamReply);
    } catch { notify('error', 'تعذر تحميل التقرير (راجع التواريخ)'); }
    finally { setLoading(false); }
  }, [branch.key, branch.filter, from, to, notify]);
  useEffect(() => { void load(); }, [load, refresh]);

  return { report, late, team, loading };
}
