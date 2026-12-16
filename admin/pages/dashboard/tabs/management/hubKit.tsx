import type { ReactNode } from 'react';

// The pieces «لوحة الإدارة» is built from (figures, tiles, cards, bars) and the period choices. Their own file so the
// management cards and the team reports can use them without importing ManagementHubTab, which imports those cards
// (that was an import loop). ManagementHubTab re-exports all of them, so older imports keep working.

export type RangeKey = 'today' | 'yesterday' | 'week' | '15' | 'month' | 'custom';
export type Change = number | null;
export type Money = {
  range: { from: string; to: string; days: number; prevFrom: string; prevTo: string };
  revenue: { total: number; course: number; certificates: number; other?: number; previous: number; change: Change; payments: number; average: number };
  expenses: { total: number; previous: number; change: Change };
  net: { total: number; previous: number; change: Change };
  bookings: number; byDay: 'day' | 'month';
  series: { key: string; revenue: number; expenses: number }[];
  byBranch: { branch: string; label: string; egp: number; payments: number }[];
  expensesByCategory: { label: string; egp: number }[];
  topCourses: { title: string; bookings: number; egp: number }[];
};
export const RANGES: [RangeKey, string][] = [['today', 'النهارده'], ['yesterday', 'امبارح'], ['week', 'الأسبوع'], ['15', '15 يوم'], ['month', 'الشهر'], ['custom', 'فترة معينة']];
export const num = (value: number) => Math.round(value || 0).toLocaleString('ar-EG-u-nu-latn');
export const egp = (value: number) => `${num(value)} ج.م`;
export const short = (value: number) => (Math.abs(value) >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value)));
export function Card({ title, icon, children, loading, error, className = '', action }: { title: string; icon?: ReactNode; children?: ReactNode; loading?: boolean; error?: string; className?: string; action?: ReactNode }) {
  return (
    <section className={`rounded-2xl border border-gray-200 bg-white p-4 shadow-sm ${className}`}>
      <div className="mb-3 flex items-center gap-2">
        {icon}
        <h3 className="flex-1 text-sm font-extrabold text-gray-800">{title}</h3>
        {loading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-300 border-t-transparent" />}
        {action}
      </div>
      {error ? <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p> : children}
    </section>
  );
}

export function ChangeBadge({ change, goodWhenUp = true }: { change: Change; goodWhenUp?: boolean }) {
  if (change === null || change === undefined) return <span className="text-[11px] text-gray-400">—</span>;
  const good = goodWhenUp ? change >= 0 : change <= 0;
  return <span className={`text-[11px] font-bold ${change === 0 ? 'text-gray-400' : good ? 'text-emerald-600' : 'text-red-600'}`} dir="ltr">{change > 0 ? '▲' : change < 0 ? '▼' : '='} {Math.abs(change)}%</span>;
}

export function Kpi({ label, value, change, sub, tone = 'text-gray-900', goodWhenUp, onClick }: { label: string; value: string; change?: Change; sub?: string; tone?: string; goodWhenUp?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <p className="text-[11px] font-bold text-gray-500">{label}</p>
      <p className={`mt-1 text-xl font-extrabold ${tone}`}>{value}</p>
      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-gray-400">{change !== undefined && <ChangeBadge change={change} goodWhenUp={goodWhenUp} />}{sub && <span>{sub}</span>}</div>
    </>
  );
  const cls = 'rounded-2xl border border-gray-200 bg-white p-3 text-right shadow-sm';
  return onClick ? <button type="button" onClick={onClick} className={`${cls} transition hover:border-indigo-300 hover:shadow`}>{body}</button> : <div className={cls}>{body}</div>;
}

/** Revenue and expenses side by side per day (or month): plain bars, scaled to the biggest. */
export function Trend({ series, unit }: { series: Money['series']; unit: 'day' | 'month' }) {
  const top = Math.max(1, ...series.flatMap(row => [row.revenue, row.expenses]));
  const label = (key: string) => (unit === 'day' ? key.slice(8) : key.slice(5));
  const step = Math.ceil(series.length / 16);
  return (
    <div>
      <div className="flex h-44 items-end gap-[3px]" dir="ltr">
        {series.map(row => (
          <div key={row.key} className="group relative flex h-full flex-1 items-end justify-center gap-px" title={`${row.key} — دخل ${egp(row.revenue)} · مصروف ${egp(row.expenses)}`}>
            <div className="w-1/2 rounded-t bg-emerald-500" style={{ height: `${(row.revenue / top) * 100}%`, minHeight: row.revenue ? 2 : 0 }} />
            <div className="w-1/2 rounded-t bg-rose-400" style={{ height: `${(row.expenses / top) * 100}%`, minHeight: row.expenses ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[3px]" dir="ltr">{series.map((row, index) => <span key={row.key} className="flex-1 text-center text-[9px] text-gray-400">{index % step === 0 ? label(row.key) : ''}</span>)}</div>
      <div className="mt-2 flex items-center justify-center gap-4 text-[11px] text-gray-500">
        <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-emerald-500" /> الداخل</span>
        <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-rose-400" /> المصروفات</span>
        <span className="text-gray-400">أعلى عمود {egp(top)}</span>
      </div>
    </div>
  );
}

export function Bars({ rows, tone = 'bg-indigo-500', format = egp }: { rows: { label: string; value: number; sub?: string }[]; tone?: string; format?: (value: number) => string }) {
  const top = Math.max(1, ...rows.map(row => row.value));
  if (!rows.length) return <p className="py-3 text-center text-xs text-gray-400">مفيش بيانات في الفترة دي</p>;
  return (
    <div className="space-y-2">
      {rows.map(row => (
        <div key={row.label}>
          <div className="mb-0.5 flex justify-between text-xs"><span className="font-bold text-gray-700">{row.label}</span><span className="text-gray-600">{format(row.value)}{row.sub && <span className="mr-1 text-gray-400">{row.sub}</span>}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-gray-100"><div className={`h-full rounded-full ${tone}`} style={{ width: `${(row.value / top) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export const Stat = ({ label, value, tone = 'text-gray-900', hint }: { label: string; value: string; tone?: string; hint?: string }) => (
  <div className="rounded-xl bg-gray-50 p-2.5" title={hint}><p className="text-[10px] font-bold text-gray-500">{label}</p><p className={`text-base font-extrabold ${tone}`}>{value}</p>{hint && <p className="mt-0.5 text-[10px] leading-tight text-gray-400">{hint}</p>}</div>
);

/**
 * «أقساط مستحقة في الفترة»: almost nobody has an instalment plan (one on production, 6 Dec 2026), so the tile said «0 ج» beside millions late and read as nothing due.
 * With no instalment due in the period it says so, and where the collection is followed instead (L9).
 */
export const dueInstalments = (due: { count: number; egp: number; rate: number | null }) => due.count > 0
  ? { value: egp(due.egp), rate: due.rate === null ? '—' : `${due.rate}%`, hint: undefined }
  : { value: '—', rate: '—', hint: 'مفيش أقساط بمواعيد في الفترة — التحصيل بيتتابع من «متأخر دلوقتي» (من آخر دفعة)' };
