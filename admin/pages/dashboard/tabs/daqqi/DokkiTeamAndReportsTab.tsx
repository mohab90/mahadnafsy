import { useNavigate } from 'react-router-dom';
import { BarChart3, CalendarDays, Users } from 'lucide-react';
import { usePhysicalBranch } from '../../../../lib/physicalBranch';
import { useAccess } from '../../../../hooks/useAccess';
import { readsTeamReport } from '../../../../lib/teamReportAccess';
import type { NotifyFn } from '../../../../types';
import { Card } from '../ManagementHubTab';
import { useReportRange } from '../management/reportKit';
import { ReportPage, TeamReport, useReportView, type ReportView } from '../../../../components/reports/ReportPage';
import DaqqiTeamTab from '../DaqqiTeamTab';
import { DokkiKpiStrip } from './team-reports/DokkiKpiStrip';
import { DokkiLateClients } from './team-reports/DokkiLateClients';
import { DokkiRotationAndCertificates } from './team-reports/DokkiRotationAndCertificates';
import { useDokkiTeamReports } from './team-reports/useDokkiTeamReports';

/**
 * «فريق وتقارير الدقي / التجمع» (17 Nov 2026; one frame with every department's page on 25 Nov 2026). Two views:
 *   التقارير والفريق   the branch's collection for the period (expected, actual, late, rotation, certificates), then its rounds and team
 *                      (GET /api/admin/team-hub/daqqi): running rounds, lectures held, attendance, the money of the rounds' clients, attendance day
 *                      by day, the top three, each manager and reception member ranked with the rounds they run, lectures held, attendance, new clients,
 *                      payments and money recorded, calls and leads — then every round's lectures and attendance, the late clients, rotation and certificates.
 *   الفريق والجدول     the members, their stats and the schedule (unchanged).
 */
const VIEWS: ReportView[] = [
  { key: 'reports', label: 'التقارير والفريق', icon: BarChart3 },
  { key: 'team', label: 'الفريق والجدول', icon: CalendarDays },
];

export default function DokkiTeamAndReportsTab({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const branch = usePhysicalBranch();
  const { can } = useAccess();
  // The one rule of /api/admin/team-hub/:branch and /api/admin/reports/teams/:branch (lib/teamReportAccess.ts); the server also checks the branch is the
  // viewer's. Tagamoa reads the same as Dokki: its statistics page showed the report the team page refused (live test, 17 Dec 2026).
  const readsTeam = readsTeamReport(branch.filter, can);
  const period = useReportRange();
  const { view, choose } = useReportView(VIEWS);
  const { from, to } = period.dates;
  const { report, late, loading } = useDokkiTeamReports(branch, from, to, period.refresh, notify);

  return (
    <ReportPage icon={Users} title={`فريق وتقارير ${branch.label}`} subtitle="التحصيل والروندات والحضور والفريق والمتأخرين" accent="teal"
      period={period} showPeriod={view === 'reports'} views={VIEWS} view={view} onView={choose}>
      {view === 'team' ? <DaqqiTeamTab notify={notify} /> : (
        <>
          {report && <DokkiKpiStrip report={report} />}
          {readsTeam
            ? <TeamReport dept={branch.filter} period={period} />
            : <Card title={`فريق ${branch.label}`} icon={<Users size={16} className="text-teal-600" />}><p className="py-3 text-center text-xs text-gray-400">تقرير الفريق مش متاح لحسابك</p></Card>}
          <DokkiLateClients late={late} loading={loading} onOpenClient={id => navigate(`/client/${encodeURIComponent(id)}`)} />
          {report && <DokkiRotationAndCertificates report={report} onOpenCertificates={branch.key === 'DAQQI' ? () => navigate('/dashboard/cert_requests') : undefined} />}
        </>
      )}
    </ReportPage>
  );
}
