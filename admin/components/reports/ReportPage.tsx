import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { ReportFilterBar, type useReportRange } from '../../pages/dashboard/tabs/management/reportKit';
import { useTeamHub } from './useTeamHub';
import { AlertStrip, BreakdownCards, KpiGrid, Podium, TrendChart } from './ReportPieces';
import { RankingTable } from './RankingTable';

/**
 * The frame of every department's «تقارير وأداء الفريق» (25 Nov 2026, the owner: «… بتصميم مميز زي بعض زي تصميم الحسابات ولوحة الادارة, ومش عاوز يبقي فيها تابات كتير»):
 * the title with the section's colour, at most three views when they are truly different subjects (most pages are one), and the management page's period buttons
 * kept in view while scrolling — the same days behind each button, and the same choice remembered between the pages.
 */
const ACCENT = {
  indigo: 'bg-indigo-100 text-indigo-700', emerald: 'bg-emerald-100 text-emerald-700', blue: 'bg-blue-100 text-blue-700', teal: 'bg-teal-100 text-teal-700',
  rose: 'bg-rose-100 text-rose-700', purple: 'bg-purple-100 text-purple-700', pink: 'bg-pink-100 text-pink-700',
} as const;
export type Accent = keyof typeof ACCENT;
type Period = ReturnType<typeof useReportRange>;
export type ReportView = { key: string; label: string; icon?: LucideIcon };

/** The view a page is on, in the address (?view=), so a link opens it and a reload keeps it. */
export function useReportView(views: ReportView[]) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('view');
  const view = views.some(item => item.key === asked) ? (asked as string) : views[0]?.key;
  const choose = (key: string) => setParams(current => { const next = new URLSearchParams(current); next.set('view', key); return next; }, { replace: true });
  return { view, choose };
}

export function ReportPage({ icon: Icon, title, subtitle, accent = 'indigo', period, showPeriod = true, views = [], view, onView, actions, children }: {
  icon: LucideIcon; title: string; subtitle?: string; accent?: Accent; period?: Period; showPeriod?: boolean;
  views?: ReportView[]; view?: string; onView?: (key: string) => void; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="space-y-4 p-1" dir="rtl" data-testid="report-page">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${ACCENT[accent]}`}><Icon size={22} /></span>
          <div>
            <h2 className="text-xl font-extrabold text-gray-800">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-gray-400">{subtitle}</p>}
          </div>
        </div>
        {actions}
      </header>
      {views.length > 1 && (
        <nav className="flex gap-1 overflow-x-auto rounded-2xl bg-gray-100 p-1" role="tablist" aria-label={title}>
          {views.map(({ key, label, icon: ViewIcon }) => (
            <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => onView?.(key)}
              className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-sm transition sm:flex-none ${view === key ? 'bg-white font-extrabold text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
              {ViewIcon && <ViewIcon size={15} />} {label}
            </button>
          ))}
        </nav>
      )}
      {period && showPeriod && <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} />}
      {children}
    </div>
  );
}

/**
 * A department's figures for the period, from GET /api/admin/team-hub/:dept: what needs someone, the cards, the top three beside the day-by-day line, the team
 * ranked (a click on a heading sorts it, a click on a person opens the days behind their figures) and the department's lists. `extra` goes with the lists.
 */
export function TeamReport({ dept, period, extra }: { dept: string; period: Period; extra?: ReactNode }) {
  const { from, to } = period.dates;
  const { hub, error, loading, rows, sort, sortBy, open, drill, toggle } = useTeamHub(dept, from, to, period.refresh);
  return (
    <div className="space-y-4" data-testid="team-hub">
      {hub && <p className="text-[11px] text-gray-400">من {hub.from} إلى {hub.to} — الأسهم مقارنة بـ {hub.previous.from} ← {hub.previous.to}</p>}
      {error && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
      {hub?.alerts && <AlertStrip alerts={hub.alerts} />}
      {hub && <KpiGrid kpis={hub.kpis} />}
      {hub && (hub.series || hub.podiumKey) && (
        <div className="grid gap-4 lg:grid-cols-3">
          {hub.series && <TrendChart series={hub.series} />}
          {hub.podiumKey && <Podium hub={hub} />}
        </div>
      )}
      <RankingTable hub={hub} rows={rows} loading={loading} sort={sort} sortBy={sortBy} open={open} drill={drill} toggle={toggle} />
      <BreakdownCards breakdowns={hub?.breakdowns || []}>{extra}</BreakdownCards>
    </div>
  );
}
