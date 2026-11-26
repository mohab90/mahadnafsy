import { egp, num } from '../../pages/dashboard/tabs/ManagementHubTab';

/**
 * The figures of every department's «تقارير وأداء الفريق» page (25 Nov 2026, the owner: «كل قسم في صفحه تقارير واداء للفريق … يبقوا كلهم بتصميم مميز زي بعض زي
 * تصميم الحسابات ولوحة الادارة»). The server answers one shape for every department (api/lib/teamHub.js); these are the rules that read it, apart from the
 * pieces that draw it: how a cell reads, how the team is ordered, who stands on the podium, how far a target is reached and the two addresses the page asks.
 */
export type Format = 'int' | 'pct' | 'egp' | 'minutes' | 'rating';
export type Column = { key: string; label: string; format: Format; trend?: boolean; bad?: boolean };
export type Row = Record<string, string | number | boolean | null | Record<string, number | null>> & { id: string; name: string; rank?: number | null; group?: string; drill?: boolean; changes?: Record<string, number | null> };
export type Kpi = { key: string; label: string; value: number | null; format: Format; change: number | null; sub: string | null; tone: string | null; goodWhenUp: boolean };
export type Alert = { key: string; tone: 'red' | 'amber' | 'sky'; text: string; to?: string | null };
export type Series = { label: string; unit: 'day' | 'month'; format: Format; points: { key: string; value: number; second?: number }[]; secondLabel?: string };
export type Breakdown = { key: string; title: string; format: Format; rows: { label: string; value: number; sub?: string | null }[] };
export type Hub = {
  dept: string; title: string; from: string; to: string; previous: { from: string; to: string };
  kpis: Kpi[]; columns: Column[]; rows: Row[]; groups?: { label: string; totals: Record<string, number | null> }[]; note?: string;
  /** What a row is: «الموظف» unless the department ranks something else (the marketing page ranks the lead sources). */
  rowLabel?: string;
  /** The column the podium and the ranking stand on. */
  podiumKey?: string;
  alerts?: Alert[]; series?: Series | null; breakdowns?: Breakdown[];
};

export const TONE: Record<string, string> = { emerald: 'text-emerald-700', red: 'text-red-600', indigo: 'text-indigo-700', amber: 'text-amber-600' };

export function formatCell(value: unknown, format: Format): string {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  if (format === 'pct') return `${n}%`;
  if (format === 'egp') return egp(n);
  if (format === 'minutes') return n >= 120 ? `${Math.round(n / 60)} ساعة` : `${num(n)} دقيقة`;
  if (format === 'rating') return n.toFixed(1);
  return num(n);
}

export type Sort = { key: string; desc: boolean } | null;

/** Clicking a heading: the first click sorts that column from the highest, a second click turns it, and a click on another column starts again from the highest. */
export const nextSort = (current: Sort, key: string): Sort => (current?.key === key ? { key, desc: !current.desc } : { key, desc: true });

/** Ranked by default (those with no rank last, then by group, in Arabic order); by a column when one is picked. */
export const orderRows = (rows: Row[], sort: Sort): Row[] => {
  const list = [...rows];
  if (sort) list.sort((a, b) => ((Number(a[sort.key]) || 0) - (Number(b[sort.key]) || 0)) * (sort.desc ? -1 : 1));
  else list.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || String(a.group || '').localeCompare(String(b.group || ''), 'ar'));
  return list;
};

/** A group heading goes before the first row of each group, only in the default order. */
export const startsGroup = (rows: Row[], index: number, sorted: boolean, hasGroups: boolean): boolean =>
  hasGroups && !sorted && (index === 0 || rows[index - 1].group !== rows[index].group);

/** The three at the top of the podium column: only someone with a figure above zero stands on it, highest first, ties in the server's rank order. */
export function podium(rows: Row[], key: string | undefined): Row[] {
  if (!key) return [];
  return rows
    .filter(row => Number(row[key]) > 0)
    .sort((a, b) => Number(b[key]) - Number(a[key]) || (a.rank ?? 9999) - (b.rank ?? 9999))
    .slice(0, 3);
}

/** How far a target is reached, as a whole percent, or null when there is no target. Never below zero; above 100 when it is passed. */
export function targetProgress(actual: number | null | undefined, target: number | null | undefined): number | null {
  const goal = Number(target) || 0;
  if (goal <= 0) return null;
  return Math.max(0, Math.round(((Number(actual) || 0) / goal) * 100));
}

/** The colour of a progress bar: green from 100%, the accent from 60%, amber from 30%, red below. */
export function progressTone(pct: number | null): string {
  if (pct === null) return 'bg-gray-300';
  if (pct >= 100) return 'bg-emerald-500';
  if (pct >= 60) return 'bg-indigo-500';
  if (pct >= 30) return 'bg-amber-400';
  return 'bg-rose-500';
}

/** Every n-th label of a chart's axis, so at most `most` of them are written whatever the length of the period. */
export const labelStep = (count: number, most = 16): number => Math.max(1, Math.ceil(count / most));

export const teamHubUrl = (dept: string, from: string, to: string) => `/admin/team-hub/${dept}?from=${from}&to=${to}`;
export const teamPersonUrl = (dept: string, id: string, from: string, to: string) => `/admin/team-hub/${dept}/person/${encodeURIComponent(id)}?from=${from}&to=${to}`;
