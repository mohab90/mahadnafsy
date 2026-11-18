import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';
import { usePhysicalBranch } from '../../../../lib/physicalBranch';
import type { NotifyFn } from '../../../../types';
import { Card } from '../ManagementHubTab';
import { ReportFilterBar, useReportRange } from '../management/reportKit';
import { TeamReportTable } from '../reports/TeamReportTable';
import DaqqiTeamTab from '../DaqqiTeamTab';
import { DokkiKpiStrip } from './team-reports/DokkiKpiStrip';
import { DokkiLateClients } from './team-reports/DokkiLateClients';
import { DokkiRotationAndCertificates } from './team-reports/DokkiRotationAndCertificates';
import { useDokkiTeamReports } from './team-reports/useDokkiTeamReports';

/**
 * «فريق وتقارير الدقي» (17 Nov 2026, the owner): «تقارير الدقي» and «فريق الدقي» are ONE page — the branch's figures for the period (expected, actual and late
 * collection, rotation, certificates), its team's table, the late clients and the certificates — under the same period buttons as «لوحة الإدارة». The old team screen
 * (the members, their stats and the schedule) is the second tab. Tagamoa has the same page.
 */
export default function DokkiTeamAndReportsTab({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const branch = usePhysicalBranch();
  const period = useReportRange();
  const { from, to } = period.dates;
  const [view, setView] = useState<'reports' | 'team'>('reports');
  const { report, late, team, loading } = useDokkiTeamReports(branch, from, to, period.refresh, notify);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-extrabold text-gray-800"><Users size={22} className="text-teal-600" /> فريق وتقارير {branch.label}</h2>
        <div className="flex gap-1">
          {([['reports', 'التقارير والفريق'], ['team', 'الفريق والجدول']] as const).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setView(key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold ${view === key ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{label}</button>
          ))}
        </div>
      </div>

      {view === 'team' ? <DaqqiTeamTab notify={notify} /> : (
        <>
          <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} loading={loading} />
          {report && <DokkiKpiStrip report={report} />}

          <Card title={`فريق ${branch.label}`} icon={<Users size={16} className="text-teal-600" />} loading={loading}>
            {team ? <TeamReportTable team={branch.filter} rows={team.rows} totals={team.totals} /> : <p className="py-3 text-center text-xs text-gray-400">تقرير الفريق مش متاح لحسابك</p>}
          </Card>

          <DokkiLateClients late={late} loading={loading} onOpenClient={id => navigate(`/client/${encodeURIComponent(id)}`)} />

          {report && <DokkiRotationAndCertificates report={report} onOpenCertificates={() => navigate('/dashboard/cert_requests')} />}
        </>
      )}
    </div>
  );
}
