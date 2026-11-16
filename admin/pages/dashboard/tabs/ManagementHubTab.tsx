import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BarChart3, CalendarDays, CheckCircle2, GraduationCap, Landmark, RefreshCw, Users, Wallet } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { cairoDay } from '../../../../shared/cairoDate';
import { DASHBOARD_MENU_GROUPS } from '../navigation';
import type { NotifyFn } from '../../../types';

/**
 * «لوحة الإدارة»: the owner's one page (api/lib/managementHub.js). Replaces «نظرة عامة», «تقارير الإدارة», «لوحة KPI» and «مين فاتح السيستم دلوقتي», which stay reachable
 * from the old addresses until the owner confirms. Every block is its own answer under the same filters, so the page fills in as they arrive and one slow answer never
 * blanks the others.
 */
export type RangeKey = 'today' | 'yesterday' | 'week' | '15' | 'month' | 'custom';
export type Filters = { range: RangeKey; from: string; to: string; branch: string; department: string };
type Change = number | null;
export type Money = {
  range: { from: string; to: string; days: number; prevFrom: string; prevTo: string };
  revenue: { total: number; course: number; certificates: number; previous: number; change: Change; payments: number; average: number };
  expenses: { total: number; previous: number; change: Change };
  net: { total: number; previous: number; change: Change };
  bookings: number; byDay: 'day' | 'month';
  series: { key: string; revenue: number; expenses: number }[];
  byBranch: { branch: string; label: string; egp: number; payments: number }[];
  expensesByCategory: { label: string; egp: number }[];
  topCourses: { title: string; bookings: number; egp: number }[];
};
type Sales = {
  leads: { total: number; previous: number; change: Change; converted: number; conversionRate: number };
  bookings: { total: number; previous: number; change: Change; perLead: number };
  leadsByDay: { key: string; leads: number }[];
  sources: { source: string; leads: number; converted: number; rate: number }[];
  team: { totals: { bookings: number; installments: number; moneyEgp: number; calls: number; followUpsOverdue: number };
    reps: { id: string; name: string; bookings: number; installments: number; moneyEgp: number; calls: number; contacts: number; followUpsOverdue: number }[]; note: string };
};
export type Collection = {
  due: { count: number; egp: number; paidEgp: number; paidCount: number; rate: number | null };
  overdue: { count: number; clients: number; egp: number };
  aging: { key: string; label: string; count: number; egp: number }[];
  topLate: { id: string; name: string; code: string | null; entries: number; egp: number; oldest: string }[];
};
type Dokki = { hidden?: boolean; expected?: { amount: number; instalments: number }; actual?: { amount: number; payments: number };
  late?: { clients: number; amountDue: number; overdueInstalments: number; overdueInstalmentsAmount: number };
  rotation?: { clients: number; rotated: number; ratePercent: number }; certificates?: { count: number; amount: number }; openCertificateRequests?: number | null };
type Certificates = { requested: number; issued: number; pipeline: { key: string; label: string; count: number }[] };
type Hr = { today: { staff: number; present: number; late: number; absent: number; onLeave: number; recorded: number };
  leaves: { pending: number; onLeaveToday: number }; payroll: { month: number; year: number; status: string; totalAmount: number; employees: number; currency: string }[] };
type Live = { online: number; idle: number; clientsOnline: number; staff: { id: string; name: string; role: string; status: string; screen: string | null; lastSeenAt: number }[] };
type Alerts = { items: { key: string; tone: string; text: string; to: string }[] };

export const RANGES: [RangeKey, string][] = [['today', 'النهارده'], ['yesterday', 'امبارح'], ['week', 'الأسبوع'], ['15', '15 يوم'], ['month', 'الشهر'], ['custom', 'فترة معينة']];
export const BRANCH_OPTIONS: [string, string][] = [['', 'كل الفروع'], ['DAQQI', 'الدقي'], ['TAGAMOA', 'التجمع'], ['ONLINE_EGYPT', 'أونلاين مصر'], ['ONLINE_SAUDI', 'أونلاين السعودية'], ['ONLINE_ABROAD', 'أونلاين دولي'], ['OTHER', 'أخرى']];
export const DEPARTMENT_OPTIONS: [string, string][] = [['', 'كل الأقسام'], ['dokki', 'الدقي'], ['tagamoa', 'التجمع'], ['online', 'الأونلاين']];
const PAYROLL_LABEL: Record<string, string> = { DRAFT: 'مسودة', CALCULATED: 'اتحسب', APPROVED: 'معتمد', PAID: 'اتصرف', CANCELLED: 'ملغي' };
const TONE: Record<string, string> = { red: 'border-red-200 bg-red-50 text-red-800', rose: 'border-rose-200 bg-rose-50 text-rose-800', amber: 'border-amber-200 bg-amber-50 text-amber-800', sky: 'border-sky-200 bg-sky-50 text-sky-800' };
const STORAGE = 'mgmt-hub-filters';
/** A screen key as the menu names it («management_hub» is «لوحة الإدارة»); a screen outside the menu reads «شاشة أخرى», never its key. */
const SCREEN_LABELS: Record<string, string> = Object.fromEntries(DASHBOARD_MENU_GROUPS.flatMap(group => group.items.map(item => [item.key, item.label])));
export const screenLabel = (key: string | null) => (key ? SCREEN_LABELS[key] || 'شاشة أخرى' : '');

export const num = (value: number) => Math.round(value || 0).toLocaleString('ar-EG-u-nu-latn');
export const egp = (value: number) => `${num(value)} ج.م`;
export const short = (value: number) => (Math.abs(value) >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value)));
const today = () => cairoDay(new Date());

function loadFilters(): Filters {
  const base: Filters = { range: 'month', from: today(), to: today(), branch: '', department: '' };
  try { return { ...base, ...JSON.parse(localStorage.getItem(STORAGE) || '{}') }; } catch { return base; }
}
export const queryOf = (filters: Filters, category = '') => {
  const params = new URLSearchParams({ range: filters.range });
  if (category) params.set('category', category);
  if (filters.range === 'custom') { params.set('from', filters.from); params.set('to', filters.to); }
  if (filters.branch) params.set('branch', filters.branch);
  if (filters.department) params.set('department', filters.department);
  return params.toString();
};

/** One block's answer under the filters, with its own loading and failure. */
export function useSection<T>(section: string, query: string, refresh: number, base = '/admin/management/hub') {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setLoading(true);
    mysqlAdmin.adminGet<T>(`${base}/${section}?${query}`)
      .then(answer => { if (current) { setData(answer); setError(''); } })
      .catch(err => { if (current) setError(err instanceof Error ? err.message : 'تعذر التحميل'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [section, query, refresh, base]);
  return { data, error, loading };
}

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

export const Stat = ({ label, value, tone = 'text-gray-900' }: { label: string; value: string; tone?: string }) => (
  <div className="rounded-xl bg-gray-50 p-2.5"><p className="text-[10px] font-bold text-gray-500">{label}</p><p className={`text-base font-extrabold ${tone}`}>{value}</p></div>
);

export default function ManagementHubTab({ notify: _notify }: { notify?: NotifyFn }) {
  const navigate = useNavigate();
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const [refresh, setRefresh] = useState(0);
  const query = useMemo(() => queryOf(filters), [filters]);
  const opened = useRef(false);
  useEffect(() => { try { localStorage.setItem(STORAGE, JSON.stringify(filters)); } catch { /* the filters just do not stay */ } }, [filters]);
  useEffect(() => {
    // Tells the server the page is open, so it reads the heavy backlogs ahead of the blocks that need them.
    if (!opened.current) { opened.current = true; void mysqlAdmin.adminGet('/admin/management/hub/options').catch(() => undefined); }
  }, []);
  const set = (patch: Partial<Filters>) => setFilters(current => ({ ...current, ...patch }));

  const money = useSection<Money>('money', query, refresh);
  const sales = useSection<Sales>('sales', query, refresh);
  const collection = useSection<Collection>('collection', query, refresh);
  const dokki = useSection<Dokki>('dokki', query, refresh);
  const certificates = useSection<Certificates>('certificates', query, refresh);
  const hr = useSection<Hr>('hr', query, refresh);
  const live = useSection<Live>('live', query, refresh);
  const alerts = useSection<Alerts>('alerts', query, refresh);
  const go = useCallback((to: string) => navigate(to), [navigate]);

  const m = money.data; const s = sales.data; const c = collection.data;
  const select = 'rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 outline-none focus:border-indigo-400';
  return (
    <div className="space-y-4 p-1" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold text-gray-800"><BarChart3 size={22} className="text-indigo-600" /> لوحة الإدارة</h2>
          <p className="mt-0.5 text-xs text-gray-400">{m ? `من ${m.range.from} إلى ${m.range.to} (${m.range.days} يوم) — مقارنة بـ ${m.range.prevFrom} → ${m.range.prevTo}` : 'بتتحمل…'}</p>
        </div>
        <button type="button" onClick={() => setRefresh(value => value + 1)} className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 hover:bg-gray-50"><RefreshCw size={12} /> تحديث</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="flex flex-wrap gap-1">
          {RANGES.map(([key, label]) => (
            <button key={key} type="button" onClick={() => set({ range: key })}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${filters.range === key ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{label}</button>
          ))}
        </div>
        {filters.range === 'custom' && (
          <div className="flex items-center gap-1 text-xs text-gray-500">
            من <input type="date" value={filters.from} max={filters.to} onChange={event => set({ from: event.target.value })} className={select} />
            إلى <input type="date" value={filters.to} min={filters.from} onChange={event => set({ to: event.target.value })} className={select} />
          </div>
        )}
        <span className="mx-1 hidden h-5 w-px bg-gray-200 sm:block" />
        <select aria-label="الفرع" value={filters.branch} onChange={event => set({ branch: event.target.value })} className={select}>{BRANCH_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="القسم" value={filters.department} onChange={event => set({ department: event.target.value })} className={select}>{DEPARTMENT_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      </div>

      {alerts.data && alerts.data.items.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {alerts.data.items.map(item => (
            <button key={item.key} type="button" onClick={() => go(item.to)} className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition hover:opacity-80 ${TONE[item.tone] || TONE.amber}`}>
              <AlertTriangle size={12} /> {item.text}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="الداخل (تحصيل)" value={m ? egp(m.revenue.total) : '…'} change={m?.revenue.change} sub={m ? `كورسات ${short(m.revenue.course)} · شهادات ${short(m.revenue.certificates)}` : undefined} tone="text-emerald-700" onClick={() => go('/dashboard/financial/statement')} />
        <Kpi label="المصروفات" value={m ? egp(m.expenses.total) : '…'} change={m?.expenses.change} goodWhenUp={false} tone="text-rose-700" onClick={() => go('/dashboard/financial/expenses')} />
        <Kpi label="الصافي" value={m ? egp(m.net.total) : '…'} change={m?.net.change} tone={m && m.net.total < 0 ? 'text-red-600' : 'text-gray-900'} onClick={() => go('/dashboard/financial/pl')} />
        <Kpi label="حجوزات جديدة" value={s ? num(s.bookings.total) : '…'} change={s?.bookings.change} sub={s ? `${s.bookings.perLead}% من الليدز` : undefined} />
        <Kpi label="ليدز جديدة" value={s ? num(s.leads.total) : '…'} change={s?.leads.change} onClick={() => go('/dashboard/leads')} />
        <Kpi label="نسبة التحويل" value={s ? `${s.leads.conversionRate}%` : '…'} sub={s ? `${num(s.leads.converted)} اتحوّلوا` : undefined} tone="text-indigo-700" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="الداخل والمصروفات في الفترة" icon={<Wallet size={16} className="text-emerald-600" />} loading={money.loading} error={money.error} className="lg:col-span-2">
          {m && <Trend series={m.series} unit={m.byDay} />}
        </Card>
        <Card title="الداخل حسب الفرع" icon={<Landmark size={16} className="text-indigo-600" />} loading={money.loading} error={money.error}>
          {m && <Bars rows={m.byBranch.map(row => ({ label: row.label, value: row.egp, sub: `(${num(row.payments)} دفعة)` }))} tone="bg-emerald-500" />}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="المصروفات حسب البند" icon={<Wallet size={16} className="text-rose-600" />} loading={money.loading} error={money.error}>
          {m && <Bars rows={m.expensesByCategory.map(row => ({ label: row.label, value: row.egp }))} tone="bg-rose-400" />}
        </Card>
        <Card title="أعلى الكورسات دخلاً" loading={money.loading} error={money.error}>
          {m && <Bars rows={m.topCourses.map(row => ({ label: row.title, value: row.egp, sub: `(${num(row.bookings)} دفعة)` }))} tone="bg-indigo-500" />}
        </Card>
        <Card title="مصادر الليدز" loading={sales.loading} error={sales.error}>
          {s && (s.sources.length
            ? <Bars rows={s.sources.map(row => ({ label: row.source, value: row.leads, sub: `· تحويل ${row.rate}%` }))} tone="bg-sky-500" format={num} />
            : <p className="py-3 text-center text-xs text-gray-400">مفيش ليدز في الفترة دي</p>)}
        </Card>
      </div>

      <Card title="التحصيل والمتأخرات" icon={<CalendarDays size={16} className="text-amber-600" />} loading={collection.loading} error={collection.error}
        action={<button type="button" onClick={() => go('/dashboard/financial/outstanding')} className="text-[11px] font-bold text-indigo-600 hover:underline">كل المديونيات</button>}>
        {c && (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <Stat label="أقساط مستحقة في الفترة" value={egp(c.due.egp)} />
                <Stat label="اتحصّل منها" value={c.due.rate === null ? '—' : `${c.due.rate}%`} tone={c.due.rate !== null && c.due.rate < 50 ? 'text-red-600' : 'text-emerald-700'} />
                <Stat label="متأخر دلوقتي" value={egp(c.overdue.egp)} tone="text-red-600" />
                <Stat label="عملاء متأخرين" value={num(c.overdue.clients)} />
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-gray-100"><div className="h-full bg-emerald-500" style={{ width: `${c.due.rate ?? 0}%` }} /></div>
            </div>
            <div><p className="mb-2 text-[11px] font-bold text-gray-500">أعمار المتأخرات</p><Bars rows={c.aging.map(row => ({ label: row.label, value: row.egp, sub: `(${num(row.count)} قسط)` }))} tone="bg-amber-500" /></div>
            <div>
              <p className="mb-2 text-[11px] font-bold text-gray-500">أكتر المتأخرين</p>
              <ul className="divide-y divide-gray-100 text-xs">
                {c.topLate.map(row => (
                  <li key={row.id}><button type="button" onClick={() => go(`/client/${encodeURIComponent(row.id)}`)} className="flex w-full items-center justify-between py-1.5 text-right hover:text-indigo-700">
                    <span className="font-bold">{row.name}{row.code && <span className="mr-1 text-[10px] font-normal text-gray-400">{row.code}</span>}</span>
                    <span className="text-red-600">{egp(row.egp)}<span className="mr-1 text-[10px] text-gray-400">من {row.oldest}</span></span>
                  </button></li>
                ))}
                {!c.topLate.length && <li className="py-3 text-center text-gray-400">مفيش متأخرات</li>}
              </ul>
            </div>
          </div>
        )}
      </Card>

      <Card title="أداء فريق السيلز" icon={<Users size={16} className="text-indigo-600" />} loading={sales.loading} error={sales.error}
        action={<button type="button" onClick={() => go('/dashboard/staff_performance')} className="text-[11px] font-bold text-indigo-600 hover:underline">تفاصيل الأداء</button>}>
        {s && (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-5">
              <Stat label="دخل الفريق" value={egp(s.team.totals.moneyEgp)} tone="text-emerald-700" />
              <Stat label="حجوزات" value={num(s.team.totals.bookings)} />
              <Stat label="أقساط" value={num(s.team.totals.installments)} />
              <Stat label="مكالمات" value={num(s.team.totals.calls)} />
              <Stat label="متابعات متأخرة" value={num(s.team.totals.followUpsOverdue)} tone="text-red-600" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-xs">
                <thead className="text-gray-500"><tr><th className="py-1.5 text-right">الموظف</th><th className="text-right">الدخل</th><th className="text-right">حجوزات</th><th className="text-right">أقساط</th><th className="text-right">مكالمات</th><th className="text-right">متابعات متأخرة</th></tr></thead>
                <tbody>
                  {s.team.reps.map(rep => (
                    <tr key={rep.id} className="border-t border-gray-100">
                      <td className="py-1.5 font-bold text-gray-800">{rep.name}</td><td className="text-emerald-700">{egp(rep.moneyEgp)}</td><td>{num(rep.bookings)}</td><td>{num(rep.installments)}</td><td>{num(rep.calls)}</td>
                      <td className={rep.followUpsOverdue ? 'text-red-600' : 'text-gray-400'}>{num(rep.followUpsOverdue)}</td>
                    </tr>
                  ))}
                  {!s.team.reps.length && <tr><td colSpan={6} className="py-4 text-center text-gray-400">مفيش أداء متسجل في الفترة دي</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[10px] text-gray-400">{s.team.note}</p>
          </>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        {!(dokki.data?.hidden) && (
          <Card title="الدقي" icon={<Landmark size={16} className="text-teal-600" />} loading={dokki.loading} error={dokki.error}
            action={<button type="button" onClick={() => go('/dashboard/daqqi_team')} className="text-[11px] font-bold text-indigo-600 hover:underline">فرع الدقي</button>}>
            {dokki.data && dokki.data.expected && dokki.data.actual && dokki.data.late && dokki.data.rotation && dokki.data.certificates && (
              <div className="grid grid-cols-2 gap-2">
                <Stat label="المتوقع تحصيله" value={egp(dokki.data.expected.amount)} />
                <Stat label="اتحصّل فعلاً" value={egp(dokki.data.actual.amount)} tone="text-emerald-700" />
                <Stat label="عملاء متأخرين" value={num(dokki.data.late.clients)} tone="text-red-600" />
                <Stat label="معدل التدوير" value={`${dokki.data.rotation.ratePercent}%`} />
                <Stat label="شهادات اتباعت" value={`${num(dokki.data.certificates.count)} (${egp(dokki.data.certificates.amount)})`} />
                {dokki.data.openCertificateRequests !== null && dokki.data.openCertificateRequests !== undefined && <Stat label="طلبات شهادات مفتوحة" value={num(dokki.data.openCertificateRequests)} />}
              </div>
            )}
          </Card>
        )}
        <Card title="الشهادات" icon={<GraduationCap size={16} className="text-violet-600" />} loading={certificates.loading} error={certificates.error}
          action={<button type="button" onClick={() => go('/dashboard/cert_requests')} className="text-[11px] font-bold text-indigo-600 hover:underline">الطلبات</button>}>
          {certificates.data && (
            <>
              <div className="mb-2 grid grid-cols-2 gap-2"><Stat label="طلبات جديدة في الفترة" value={num(certificates.data.requested)} /><Stat label="اتصدرت في الفترة" value={num(certificates.data.issued)} tone="text-emerald-700" /></div>
              <Bars rows={certificates.data.pipeline.map(row => ({ label: row.label, value: row.count }))} tone="bg-violet-500" format={num} />
            </>
          )}
        </Card>
        <Card title="الموارد البشرية — النهارده" icon={<Users size={16} className="text-sky-600" />} loading={hr.loading} error={hr.error}
          action={<button type="button" onClick={() => go('/dashboard/hr')} className="text-[11px] font-bold text-indigo-600 hover:underline">الموارد البشرية</button>}>
          {hr.data && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="حاضرين" value={`${num(hr.data.today.present)} من ${num(hr.data.today.staff)}`} tone="text-emerald-700" />
                <Stat label="متأخرين" value={num(hr.data.today.late)} tone={hr.data.today.late ? 'text-amber-600' : undefined} />
                <Stat label="غايبين" value={num(hr.data.today.absent)} tone={hr.data.today.absent ? 'text-red-600' : undefined} />
                <Stat label="في إجازة" value={num(hr.data.leaves.onLeaveToday || hr.data.today.onLeave)} />
                <Stat label="إجازات مستنية اعتماد" value={num(hr.data.leaves.pending)} tone={hr.data.leaves.pending ? 'text-amber-600' : undefined} />
                <Stat label="الحضور متسجل" value={hr.data.today.recorded ? 'أيوه' : 'لسه'} />
              </div>
              <p className="mb-1 mt-3 text-[11px] font-bold text-gray-500">المرتبات</p>
              {hr.data.payroll.length ? (
                <ul className="space-y-1 text-xs">{hr.data.payroll.map(run => (
                  <li key={`${run.year}-${run.month}`} className="flex items-center justify-between rounded-lg bg-gray-50 px-2.5 py-1.5">
                    <span className="font-bold text-gray-700">{run.month}/{run.year}</span>
                    <span className="flex items-center gap-1 text-gray-600">{run.status === 'PAID' && <CheckCircle2 size={12} className="text-emerald-600" />}{PAYROLL_LABEL[run.status] || run.status} · {egp(run.totalAmount)} · {num(run.employees)} موظف</span>
                  </li>
                ))}</ul>
              ) : <p className="text-xs text-gray-400">مفيش مسير مرتبات متسجل</p>}
            </>
          )}
        </Card>
      </div>

      <Card title="مين فاتح السيستم دلوقتي" icon={<Users size={16} className="text-emerald-600" />} loading={live.loading} error={live.error}
        action={<button type="button" onClick={() => go('/dashboard/presence_now')} className="text-[11px] font-bold text-indigo-600 hover:underline">التفاصيل</button>}>
        {live.data && (
          <>
            <div className="mb-3 grid grid-cols-3 gap-2"><Stat label="موظفين أونلاين" value={num(live.data.online)} tone="text-emerald-700" /><Stat label="موظفين ساكتين" value={num(live.data.idle)} /><Stat label="عملاء أونلاين" value={num(live.data.clientsOnline)} /></div>
            <div className="flex flex-wrap gap-2">
              {live.data.staff.map(person => (
                <span key={person.id} className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs">
                  <i className={`h-2 w-2 rounded-full ${person.status === 'online' ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                  <b className="text-gray-800">{person.name}</b>{person.screen && <span className="text-gray-400">{screenLabel(person.screen)}</span>}
                </span>
              ))}
              {!live.data.staff.length && <p className="text-xs text-gray-400">مفيش حد فاتح دلوقتي</p>}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
