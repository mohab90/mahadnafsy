import { egp, num } from '../../ManagementHubTab';

// The rules of «فريق وتقارير X» (18 Nov 2026), apart from the frame that draws them: how a cell reads, how the team is ordered, and the two addresses the page asks.
export type Format = 'int' | 'pct' | 'egp' | 'minutes' | 'rating';
export type Column = { key: string; label: string; format: Format; trend?: boolean; bad?: boolean };
export type Row = Record<string, string | number | boolean | null | Record<string, number | null>> & { id: string; name: string; rank?: number | null; group?: string; drill?: boolean; changes?: Record<string, number | null> };
export type Hub = {
  dept: string; title: string; from: string; to: string; previous: { from: string; to: string };
  kpis: { key: string; label: string; value: number | null; format: Format; change: number | null; sub: string | null; tone: string | null; goodWhenUp: boolean }[];
  columns: Column[]; rows: Row[]; groups?: { label: string; totals: Record<string, number | null> }[]; note?: string;
};

export const TONE: Record<string, string> = { emerald: 'text-emerald-700', red: 'text-red-600', indigo: 'text-indigo-700' };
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

export const teamHubUrl = (dept: string, from: string, to: string) => `/admin/team-hub/${dept}?from=${from}&to=${to}`;
export const teamPersonUrl = (dept: string, id: string, from: string, to: string) => `/admin/team-hub/${dept}/person/${encodeURIComponent(id)}?from=${from}&to=${to}`;
