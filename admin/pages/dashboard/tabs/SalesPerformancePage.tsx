import { Suspense, lazy, type ComponentProps } from 'react';
import { Flame, Target, TrendingUp, Users } from 'lucide-react';
import type { SalesTarget } from '../../../types';
import { ReportPage, TeamReport, useReportView, type ReportView } from '../../../components/reports/ReportPage';
import { useReportRange } from './management/reportKit';

const CrmCoachingButton = lazy(() => import('./leads/CrmCoachingPanel').then(module => ({ default: module.CrmCoachingButton })));
const LeadsTab = lazy(() => import('./LeadsTab'));
const SalesFollowUpsAndPosts = lazy(() => import('./sales-performance/SalesFollowUpsAndPosts'));

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type LeadsTabProps = Omit<ComponentProps<typeof LeadsTab>, 'notify' | 'performanceOnly'>;

/**
 * «فريق وتقارير المبيعات» — three views where there were five tabs and five more inside «لوحة الفريق» (25 Nov 2026, the owner: «مش عاوز يبقي فيها تابات كتير»):
 *
 *   الفريق والأرقام       the period's cards, the day-by-day money, the top three, every rep ranked with leads, contact rate, bookings, conversion, sales,
 *                         collected, refunds taken off (since 24 Nov), target progress, response time and overdue follow-ups; the leads by source and by
 *                         state, and the best-selling courses. It is what «الفريق النهارده», «الشهر» (pick «الشهر»), «التقرير» and the leaderboard, team cards
 *                         and targets of «لوحة الفريق» each showed a piece of.
 *   الأهداف والتوزيع      each rep against the month's target with its edit, the weekly scorecard, the redistribution of idle leads and the charts (the leads
 *                         screen's «الأداء والأهداف», unchanged).
 *   المتابعات والتحفيز    each rep's open leads and the team's motivation posts — what «لوحة الفريق» had that is work, not figures.
 */
const VIEWS: ReportView[] = [
  { key: 'team', label: 'الفريق والأرقام', icon: Users },
  { key: 'targets', label: 'الأهداف والتوزيع', icon: Target },
  { key: 'followups', label: 'المتابعات والتحفيز', icon: Flame },
];

const fallback = <div className="flex items-center justify-center p-16"><span className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" /></div>;

export default function SalesPerformancePage({ notify, leadsTabProps }: {
  notify: NotifyFn;
  salesTargets?: SalesTarget[];
  onOpenStaffProfile?: (staffId: string) => void;
  leadsTabProps: LeadsTabProps;
}) {
  const period = useReportRange();
  const { view, choose } = useReportView(VIEWS);
  return (
    <ReportPage icon={TrendingUp} title="فريق وتقارير المبيعات" subtitle="مين باع، مين حصّل، ومين محتاج متابعة — كل السيلز في صفحة واحدة" accent="emerald"
      period={period} showPeriod={view !== 'targets'} views={VIEWS} view={view} onView={choose}
      actions={<Suspense fallback={null}><CrmCoachingButton notify={notify} /></Suspense>}>
      <Suspense fallback={fallback}>
        {view === 'team' && <TeamReport dept="sales" period={period} />}
        {view === 'targets' && <LeadsTab notify={notify} {...leadsTabProps} performanceOnly />}
        {view === 'followups' && <SalesFollowUpsAndPosts notify={notify} from={period.dates.from} />}
      </Suspense>
    </ReportPage>
  );
}
