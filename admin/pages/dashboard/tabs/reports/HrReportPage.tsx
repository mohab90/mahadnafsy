import { Suspense, lazy } from 'react';
import { Briefcase, CalendarCheck2, Target } from 'lucide-react';
import type { NotifyFn } from '../../../../types';
import { ReportPage, TeamReport, useReportView, type ReportView } from '../../../../components/reports/ReportPage';
import { useReportRange } from '../management/reportKit';

const StaffPerformanceHubTab = lazy(() => import('../StaffPerformanceHubTab'));

/**
 * «فريق وتقارير الموارد البشرية» (25 Nov 2026) in the one frame of every department:
 *   الحضور والمرتبات   the period's cards (staff, present, late, absent, leave, deductions, payroll and the state of its run), absence and lateness day by day,
 *                      the most present, every employee by department with their days, deductions and pay (GET /api/admin/team-hub/hr); a row opens the days.
 *   التارجت           each employee against their own target for a month (the «أداء الموظفين» board, which keeps its own entry in the menu).
 */
const VIEWS: ReportView[] = [
  { key: 'attendance', label: 'الحضور والمرتبات', icon: CalendarCheck2 },
  { key: 'targets', label: 'التارجت', icon: Target },
];

export default function HrReportPage({ notify }: { notify: NotifyFn }) {
  const period = useReportRange();
  const { view, choose } = useReportView(VIEWS);
  return (
    <ReportPage icon={Briefcase} title="فريق وتقارير الموارد البشرية" subtitle="الحضور والتأخير والإجازات والمرتبات وتارجت كل موظف" accent="purple"
      period={period} showPeriod={view === 'attendance'} views={VIEWS} view={view} onView={choose}>
      {view === 'attendance' ? <TeamReport dept="hr" period={period} /> : <Suspense fallback={null}><StaffPerformanceHubTab notify={notify} /></Suspense>}
    </ReportPage>
  );
}
