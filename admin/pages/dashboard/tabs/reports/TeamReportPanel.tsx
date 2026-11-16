import { useCallback, useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useAuth } from '../../../../context/AuthContext';
import { TEAM_LABELS, type TeamKey } from './teamReportColumns';
import { ReportFilterBar, useReportRange } from '../management/reportKit';
import { TeamReportTable } from './TeamReportTable';

// Who may read each team's report — mirrors TEAM_READERS in
// api/routes/management-reports.js. The screens it sits on open more widely
// (online_hub to anyone with manage_subscribers), so it shows only for them.
const READERS: Record<Exclude<TeamKey, 'sales'>, string[]> = {
  online: ['manage_sales_team', 'view_perf_online'],
  support: ['manage_sales_team', 'view_perf_cx'],
  daqqi: ['manage_sales_team', 'view_perf_daqqi'],
  tagamoa: ['manage_sales_team', 'view_perf_daqqi'],
};

type Report = { from: string; to: string; rows: Record<string, string | number | null>[]; totals: Record<string, number | null> };

/**
 * A team's daily report on the team's own screen — «التقرير اليومي» for the
 * online, customer-service and Dokki teams, as the sales team has one
 * (api/lib/teamReports.js).
 */
export function TeamReportPanel({ team, notify }: {
  team: Exclude<TeamKey, 'sales'>;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { authUser } = useAuth();
  const permissions = authUser?.permissions;
  const canRead = permissions === '*' || (Array.isArray(permissions) && READERS[team].some(key => permissions.includes(key)));
  const period = useReportRange();
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  const { from, to } = period.dates;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await mysqlAdmin.adminGet<Report>(`/admin/reports/teams/${team}?from=${from}&to=${to}`));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر تحميل التقرير');
    } finally { setLoading(false); }
  }, [notify, team, from, to]);
  useEffect(() => { if (canRead) void load(); }, [canRead, load, period.refresh]);

  if (!canRead) return null;
  const shown = report ? (report.from === report.to ? report.from : `${report.from} → ${report.to}`) : '';

  return (
    <section className="space-y-3" dir="rtl">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-extrabold text-gray-900">
          <CalendarDays size={17} className="text-indigo-600" /> تقرير الفريق — {TEAM_LABELS[team]}
          {shown && <span className="text-xs font-normal text-gray-500">({shown})</span>}
        </h3>
      </header>
      <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} loading={loading} />
      {report ? <TeamReportTable team={team} rows={report.rows} totals={report.totals} />
        : <div className="py-8 text-center text-sm text-gray-400">{loading ? 'جارٍ تجهيز التقرير…' : 'مفيش بيانات'}</div>}
    </section>
  );
}
