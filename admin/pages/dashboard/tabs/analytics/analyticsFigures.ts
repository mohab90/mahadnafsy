import { cairoDateOnly, cairoDaysAgo, cairoDay, CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';
import { namedSourceCounts } from '../../../../../shared/leadSourceLabel';

export type TimeRange = 'all' | 'today' | 'yesterday' | '7d' | '30d';
type Money = { amount: number; currency: string };

/**
 * Cairo days on both sides of every comparison. These were UTC, and so was the row's own date — consistent with each other, and wrong together:
 * «اليوم» started at 02:00 or 03:00, and an order paid at 01:00 was counted under yesterday.
 */
export function rangeDays(now: Date) {
  return { today: cairoDateOnly(now), yesterday: cairoDaysAgo(1, now), days7Ago: cairoDaysAgo(7, now), days30Ago: cairoDaysAgo(30, now) };
}

/** Whether a stored date falls in the period picked. */
export function inRangeOf(timeRange: TimeRange, days: ReturnType<typeof rangeDays>) {
  return (dateStr: string | undefined | null): boolean => {
    if (timeRange === 'all') return true;
    const d = cairoDay(dateStr);
    if (!d) return false;
    if (timeRange === 'today') return d === days.today;
    if (timeRange === 'yesterday') return d === days.yesterday;
    if (timeRange === '7d') return d >= days.days7Ago;
    if (timeRange === '30d') return d >= days.days30Ago;
    return true;
  };
}

/** The date bounds the sales export asks the server for ('' = open). */
export function exportBounds(timeRange: TimeRange, days: ReturnType<typeof rangeDays>) {
  const from = timeRange === 'today' ? days.today : timeRange === 'yesterday' ? days.yesterday : timeRange === '7d' ? days.days7Ago : timeRange === '30d' ? days.days30Ago : '';
  const to = timeRange === 'yesterday' ? days.yesterday : timeRange === 'all' ? '' : days.today;
  return { from, to };
}

export const TIME_LABEL: Record<TimeRange, string> = { all: 'الكل', today: 'اليوم', yesterday: 'أمس', '7d': '7أيام', '30d': '30يوم' };

export const monthLabel = (month: string, withYear: boolean) => new Date(`${month}-15T12:00:00Z`)
  .toLocaleString('ar-EG-u-nu-latn', withYear ? { month: 'short', year: '2-digit', timeZone: CAIRO_TIME_ZONE } : { month: 'short', timeZone: CAIRO_TIME_ZONE });

type LeadRow = { status: string; source: string; n: number };

/** The lead funnel and the sources, from the server's grouped counts. */
export function leadFigures(leadRows: LeadRow[]) {
  const filteredLeadCount = leadRows.reduce((total, row) => total + row.n, 0);
  const leadsWith = (status: string) => leadRows.filter(row => row.status === status).reduce((total, row) => total + row.n, 0);
  const convRate = filteredLeadCount > 0 ? ((leadsWith('converted') / filteredLeadCount) * 100).toFixed(1) : '0';
  const funnelStats = [
    { label: 'عملاء جدد',        count: leadsWith('new'),       color: 'bg-blue-500',    light: 'bg-blue-50 text-blue-700' },
    { label: 'تم التواصل',       count: leadsWith('contacted'),  color: 'bg-amber-500',   light: 'bg-amber-50 text-amber-700' },
    { label: 'تحولوا لمشتركين',  count: leadsWith('converted'),  color: 'bg-emerald-500', light: 'bg-emerald-50 text-emerald-700' },
    { label: 'ضائعون',           count: leadsWith('lost'),       color: 'bg-red-400',     light: 'bg-red-50 text-red-700' },
  ];
  const leadsBySource = namedSourceCounts(leadRows.map(row => [row.source, row.n] as [string, number])).slice(0, 8);
  const maxSrc = Math.max(...leadsBySource.map(([, n]) => n), 1);
  return { filteredLeadCount, leadsWith, convRate, funnelStats, leadsBySource, maxSrc };
}

/** The paid orders of the period: count, revenue in pounds, the average order, and the revenue of one type. */
export function revenueFigures(paidInRange: (Money & { count: number; type?: string })[], sumEgp: (amounts: Money[]) => number) {
  const paidCount = paidInRange.reduce((total, row) => total + row.count, 0);
  const totalRevEGP = sumEgp(paidInRange);
  const avgOrderAmt = paidCount > 0 ? totalRevEGP / paidCount : 0;
  const revByType = (type: string) => sumEgp(paidInRange.filter(row => row.type === type));
  return { paidCount, totalRevEGP, avgOrderAmt, revByCourse: revByType('course'), revByBundle: revByType('bundle'), revByConsult: revByType('consultation') };
}
