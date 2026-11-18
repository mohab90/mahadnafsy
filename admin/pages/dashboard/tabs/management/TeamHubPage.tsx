import { Users } from 'lucide-react';
import { Kpi } from '../ManagementHubTab';
import { ReportFilterBar, useReportRange } from './reportKit';
import { TeamHubTable } from './team-hub/TeamHubTable';
import { TONE, formatCell } from './team-hub/teamHubRules';
import { useTeamHub } from './team-hub/useTeamHub';

/**
 * «فريق وتقارير X» — the ONE frame of every department's team page (18 Nov 2026): Sales, Online, Customer service and HR. The server answers the same shape for each
 * (api/lib/teamHub.js); this draws it: the period buttons kept in view, the cards with their trend against the period before, the team table (ranked, sortable, grouped when the
 * department has groups) and the list behind a person's row. Nothing here knows which department it is showing.
 */
export default function TeamHubPage({ dept }: { dept: 'sales' | 'online' | 'support' | 'hr' }) {
  const period = useReportRange();
  const { from, to } = period.dates;
  const { hub, error, loading, rows, sort, sortBy, open, drill, toggle } = useTeamHub(dept, from, to, period.refresh);

  return (
    <div className="space-y-4" dir="rtl" data-testid="team-hub">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-extrabold text-gray-800"><Users size={22} className="text-indigo-600" /> {hub?.title || 'فريق وتقارير'}</h2>
        {hub && <p className="mt-0.5 text-xs text-gray-400">من {hub.from} إلى {hub.to} — مقارنة بـ {hub.previous.from} ← {hub.previous.to}</p>}
      </div>
      <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} loading={loading} />
      {error && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}

      {hub && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="team-hub-kpis">
          {hub.kpis.map(item => (
            <Kpi key={item.key} label={item.label} value={formatCell(item.value, item.format)} change={item.change === null ? undefined : item.change}
              goodWhenUp={item.goodWhenUp} sub={item.sub || undefined} tone={item.tone ? TONE[item.tone] : undefined} />
          ))}
        </div>
      )}

      <TeamHubTable hub={hub} rows={rows} loading={loading} sort={sort} sortBy={sortBy} open={open} drill={drill} toggle={toggle} />
    </div>
  );
}
