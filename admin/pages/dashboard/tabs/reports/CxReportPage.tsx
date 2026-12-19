import { Suspense, lazy } from 'react';
import { Headphones } from 'lucide-react';
import type { NotifyFn } from '../../../../types';
import { useAccess } from '../../../../hooks/useAccess';
import { readsTeamReport as readsReportOf } from '../../../../lib/teamReportAccess';
import { ReportPage, TeamReport } from '../../../../components/reports/ReportPage';
import { useReportRange } from '../management/reportKit';

const CxTeamTab = lazy(() => import('../CxTeamTab'));

/**
 * «أداء فريق خدمة العملاء» (25 Nov 2026): one page where two screens were stacked. Whoever reads the team report (manage_sales_team or view_perf_cx, as
 * /api/admin/team-hub/support answers) gets the period's cards, the tickets day by day, the top three, each agent ranked with tickets opened to them, problems
 * resolved, first response, tickets past their promised time, contacts, clients reviewed, certificates, refunds escalated and ratings, then the tickets by state
 * and the inbox by owner — the old ticket screen's figures, now for the period. An account with manage_inbox alone (the accountant) keeps the ticket figures.
 * No money of the institute is on this page (the owner, 25 Nov 2026).
 */
export default function CxReportPage({ notify }: { notify: NotifyFn }) {
  const { can } = useAccess();
  // The server's one rule for /api/admin/team-hub/support (lib/teamReportAccess.ts).
  const readsTeamReport = readsReportOf('support', can);
  const period = useReportRange();
  return (
    <ReportPage icon={Headphones} title="فريق وتقارير خدمة العملاء" subtitle="المشاكل والتذاكر وسرعة الرد وتقييم العملاء — من غير أي أرقام فلوس" accent="rose"
      period={period} showPeriod={readsTeamReport}>
      {readsTeamReport ? <TeamReport dept="support" period={period} /> : <Suspense fallback={null}><CxTeamTab notify={notify} /></Suspense>}
    </ReportPage>
  );
}
