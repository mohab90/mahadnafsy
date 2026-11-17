import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, Users } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { Card, ChangeBadge, Kpi, egp, num } from '../ManagementHubTab';
import { ReportFilterBar, useReportRange } from './reportKit';

/**
 * «فريق وتقارير X» — the ONE frame of every department's team page (18 Nov 2026): Sales, Online, Customer service and HR. The server answers the same shape for each
 * (api/lib/teamHub.js); this draws it: the period buttons kept in view, the cards with their trend against the period before, the team table (ranked, sortable, grouped when the
 * department has groups) and the list behind a person's row. Nothing here knows which department it is showing.
 */
type Format = 'int' | 'pct' | 'egp' | 'minutes' | 'rating';
type Column = { key: string; label: string; format: Format; trend?: boolean; bad?: boolean };
type Row = Record<string, string | number | boolean | null | Record<string, number | null>> & { id: string; name: string; rank?: number | null; group?: string; drill?: boolean; changes?: Record<string, number | null> };
type Hub = {
  dept: string; title: string; from: string; to: string; previous: { from: string; to: string };
  kpis: { key: string; label: string; value: number | null; format: Format; change: number | null; sub: string | null; tone: string | null; goodWhenUp: boolean }[];
  columns: Column[]; rows: Row[]; groups?: { label: string; totals: Record<string, number | null> }[]; note?: string;
};

const TONE: Record<string, string> = { emerald: 'text-emerald-700', red: 'text-red-600', indigo: 'text-indigo-700' };
export function formatCell(value: unknown, format: Format): string {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  if (format === 'pct') return `${n}%`;
  if (format === 'egp') return egp(n);
  if (format === 'minutes') return n >= 120 ? `${Math.round(n / 60)} ساعة` : `${num(n)} دقيقة`;
  if (format === 'rating') return n.toFixed(1);
  return num(n);
}

export default function TeamHubPage({ dept }: { dept: 'sales' | 'online' | 'support' | 'hr' }) {
  const period = useReportRange();
  const { from, to } = period.dates;
  const [hub, setHub] = useState<Hub | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [drill, setDrill] = useState<{ day: string; text: string }[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setHub(await mysqlAdmin.adminGet<Hub>(`/admin/team-hub/${dept}?from=${from}&to=${to}`)); setError(''); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذر تحميل التقرير'); }
    finally { setLoading(false); }
  }, [dept, from, to]);
  useEffect(() => { void load(); }, [load, period.refresh]);
  useEffect(() => { setOpen(null); setDrill(null); }, [dept, from, to]);

  const rows = useMemo(() => {
    const list = [...(hub?.rows || [])];
    if (sort) list.sort((a, b) => ((Number(a[sort.key]) || 0) - (Number(b[sort.key]) || 0)) * (sort.desc ? -1 : 1));
    else list.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || String(a.group || '').localeCompare(String(b.group || ''), 'ar'));
    return list;
  }, [hub, sort]);
  const hasGroups = Boolean(hub?.groups?.length);

  const toggle = async (row: Row) => {
    if (!row.drill) return;
    if (open === row.id) { setOpen(null); return; }
    setOpen(row.id); setDrill(null);
    try { setDrill((await mysqlAdmin.adminGet<{ rows: { day: string; text: string }[] }>(`/admin/team-hub/${dept}/person/${encodeURIComponent(row.id)}?from=${from}&to=${to}`)).rows); }
    catch { setDrill([]); }
  };

  const columns = hub?.columns || [];
  return (
    <div className="space-y-4" dir="rtl" data-testid="team-hub">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-extrabold text-gray-800"><Users size={22} className="text-indigo-600" /> {hub?.title || 'فريق وتقارير'}</h2>
        {hub && <p className="mt-0.5 text-xs text-gray-400">من {hub.from} إلى {hub.to} — مقارنة بـ {hub.previous.from} ← {hub.previous.to}</p>}
      </div>
      <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} loading={loading} />
      {error && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}

      {hub && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="team-hub-kpis">
          {hub.kpis.map(item => (
            <Kpi key={item.key} label={item.label} value={formatCell(item.value, item.format)} change={item.change === null ? undefined : item.change}
              goodWhenUp={item.goodWhenUp} sub={item.sub || undefined} tone={item.tone ? TONE[item.tone] : undefined} />
          ))}
        </div>
      )}

      <Card title="الفريق" icon={<Users size={16} className="text-indigo-600" />} loading={loading}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-xs" data-testid="team-hub-table">
            <thead className="text-gray-500">
              <tr>
                <th className="w-8 py-2 text-right">#</th><th className="text-right">الموظف</th>
                {columns.map(column => (
                  <th key={column.key} className="cursor-pointer select-none text-right" onClick={() => setSort(current => (current?.key === column.key ? { key: column.key, desc: !current.desc } : { key: column.key, desc: true }))}>
                    {column.label}{sort?.key === column.key && (sort.desc ? <ArrowDown size={10} className="mr-0.5 inline" /> : <ArrowUp size={10} className="mr-0.5 inline" />)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <Fragment key={row.id}>
                  {hasGroups && !sort && (index === 0 || rows[index - 1].group !== row.group) && (
                    <tr className="bg-indigo-50/60"><td colSpan={columns.length + 2} className="py-1.5 pr-2 font-extrabold text-indigo-900">{row.group}</td></tr>
                  )}
                  <tr className={`border-t border-gray-100 ${row.drill ? 'cursor-pointer hover:bg-gray-50' : ''}`} onClick={() => { void toggle(row); }}>
                    <td className="py-1.5 text-gray-400">{row.rank ?? ''}</td>
                    <td className="py-1.5 font-bold text-gray-800">{row.drill && (open === row.id ? <ChevronDown size={11} className="ml-1 inline text-gray-400" /> : <ChevronLeft size={11} className="ml-1 inline text-gray-400" />)}{row.name}</td>
                    {columns.map(column => (
                      <td key={column.key} className={column.bad && Number(row[column.key]) > 0 ? 'text-red-600' : 'text-gray-800'}>
                        {formatCell(row[column.key], column.format)}
                        {column.trend && row.changes && row.changes[column.key] !== undefined && row.changes[column.key] !== null && <span className="mr-1"><ChangeBadge change={row.changes[column.key]} goodWhenUp={!column.bad} /></span>}
                      </td>
                    ))}
                  </tr>
                  {open === row.id && (
                    <tr className="bg-gray-50"><td colSpan={columns.length + 2} className="px-3 py-2">
                      {!drill ? <span className="text-gray-400">بتتحمل…</span> : drill.length === 0 ? <span className="text-gray-400">مفيش تفاصيل في الفترة دي</span> : (
                        <ul className="divide-y divide-gray-200" data-testid="team-hub-drill">{drill.map((item, i) => <li key={`${item.day}-${i}`} className="flex gap-3 py-1"><span className="w-24 shrink-0 text-gray-400">{item.day}</span><span className="text-gray-700">{item.text}</span></li>)}</ul>
                      )}
                    </td></tr>
                  )}
                </Fragment>
              ))}
              {hub && !rows.length && <tr><td colSpan={columns.length + 2} className="py-6 text-center text-gray-400">مفيش موظفين في الفريق ده</td></tr>}
            </tbody>
            {hasGroups && hub?.groups && (
              <tfoot>
                {hub.groups.map(group => (
                  <tr key={group.label} className="border-t-2 border-indigo-100 bg-indigo-50/40 font-bold text-indigo-900">
                    <td />
                    <td className="py-1.5">إجمالي {group.label}</td>
                    {columns.map(column => <td key={column.key}>{group.totals[column.key] === undefined ? '' : formatCell(group.totals[column.key], column.format)}</td>)}
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
        </div>
        {hub?.note && <p className="mt-2 text-[10px] leading-5 text-gray-400">{hub.note}</p>}
      </Card>
    </div>
  );
}
