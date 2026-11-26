import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../../types';
import { lateUrl, reportUrl, type LateReply, type Report } from './dokkiTeamRules';

/** The branch's report and its late clients for the period. The team and its rounds are the page's team report (GET /api/admin/team-hub/daqqi|tagamoa). */
export function useDokkiTeamReports(branch: { key: string }, from: string, to: string, refresh: unknown, notify: NotifyFn) {
  const [report, setReport] = useState<Report | null>(null);
  const [late, setLate] = useState<LateReply | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [reportReply, lateReply] = await Promise.all([
        mysqlAdmin.adminGet<Report>(reportUrl(branch.key, from, to)),
        mysqlAdmin.adminGet<LateReply>(lateUrl(branch.key)),
      ]);
      setReport(reportReply); setLate(lateReply);
    } catch { notify('error', 'تعذر تحميل التقرير (راجع التواريخ)'); }
    finally { setLoading(false); }
  }, [branch.key, from, to, notify]);
  useEffect(() => { void load(); }, [load, refresh]);

  return { report, late, loading };
}
