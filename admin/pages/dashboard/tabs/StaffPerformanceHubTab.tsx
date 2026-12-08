import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Loader2, RefreshCw, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import type { NotifyFn } from '../../../types';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useAccess } from '../../../hooks/useAccess';
import { useSiteData } from '../../../context/SiteDataContext';
import { roleLabel } from '../../../constants/permissions';
import { cairoMonthOnly } from '../../../../shared/cairoDate';
import { isSalesJob } from '../../../constants/permissions';

/**
 * «أداء الموظفين» — ONE page (18 Nov 2026). Every employee against THEIR OWN target for the month, from the database over every row
 * (GET /api/admin/hr/performance-board): what their job is judged by, the target, what was done, the achievement, the change on last month, a status
 * (متقدم / على المسار / متأخر) and the ranking; a click opens the employee. HR's attendance and headcount figures sit under it, folded, for view_hr.
 * The old three sections are gone: the per-rep leads table and the sales half of the overview were the same people's figures over the same months, now in the board.
 */

const StaffOverviewSection = lazy(() => import('./staff-performance/StaffOverviewSection').then(module => ({ default: module.StaffOverviewSection })));
const HrAnalyticsTab = lazy(() => import('./HrAnalyticsTab'));
const MySalesPulse = lazy(() => import('./staff-performance/MySalesPulse'));
const MyTargetCard = lazy(() => import('../my-profile/MyTargetCard'));

/** The retired menu key, and the section it now opens. */
export const RETIRED_STAFF_PERFORMANCE_TABS: Record<string, string> = {
  hr_analytics: 'hr',
};

type Row = {
  id: string; name: string; role: string; image: string | null; branch: string | null;
  metric: { key: string; label: string; unit: 'egp' | 'count' };
  target: number; actual: number; pct: number | null; previous: number; trendPct: number | null;
  status: 'ahead' | 'on_track' | 'behind' | null; rank: number | null; bonus: number;
};
type Board = { month: string; elapsed: number; previousMonth: string; summary: { employees: number; withTarget: number; ahead: number; onTrack: number; behind: number; averagePct: number | null }; rows: Row[] };

const MONTHS_AR = ['', 'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const fmt = (n: number) => Math.round(n).toLocaleString('ar-EG-u-nu-latn');
const STATUS = {
  ahead: { label: 'متقدم', badge: 'bg-emerald-100 text-emerald-700', bar: 'bg-emerald-500' },
  on_track: { label: 'على المسار', badge: 'bg-sky-100 text-sky-700', bar: 'bg-sky-500' },
  behind: { label: 'متأخر', badge: 'bg-rose-100 text-rose-700', bar: 'bg-rose-500' },
} as const;

function lastMonths(count: number) {
  const [year, month] = cairoMonthOnly().split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const index = year * 12 + (month - 1) - i;
    const y = Math.floor(index / 12); const m = (index % 12) + 1;
    return { key: `${y}-${String(m).padStart(2, '0')}`, label: `${MONTHS_AR[m]} ${y}` };
  });
}

const value = (row: Row, n: number) => (row.metric.unit === 'egp' ? `${fmt(n)} ج` : fmt(n));

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border border-gray-100 bg-white shadow-sm">
      <button type="button" onClick={() => setOpen(o => !o)} className="flex w-full items-center justify-between px-4 py-3 text-sm font-extrabold text-gray-800">
        {title}<ChevronDown size={16} className={`transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="border-t border-gray-100 p-3"><Suspense fallback={<div className="py-8 text-center text-sm text-gray-400">جاري التحميل…</div>}>{children}</Suspense></div>}
    </section>
  );
}

export default function StaffPerformanceHubTab({ notify }: { notify: NotifyFn }) {
  const access = useAccess();
  const navigate = useNavigate();
  const { isAdmin, currentStaff } = useSiteData();
  // A sales rep's own page is the interactive one (8 Oct 2026): it celebrates each booking and new client and says how far the target is. The board is for everyone else.
  const repPulse = !isAdmin && Boolean(currentStaff?.id) && isSalesJob(currentStaff?.role);
  const mayReadHr = access.can('view_hr');
  const months = useMemo(() => lastMonths(12), []);
  const [month, setMonth] = useState(months[0].key);
  const [role, setRole] = useState('');
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setBoard(await mysqlAdmin.adminGet<Board>(`/admin/hr/performance-board?month=${month}`)); }
    catch { setBoard(null); notify('error', 'تعذّر تحميل أداء الموظفين'); }
    finally { setLoading(false); }
  }, [month, notify]);
  useEffect(() => { if (!repPulse) void load(); }, [load, repPulse]);

  const roles = useMemo(() => Array.from(new Set((board?.rows || []).map(r => r.role))).sort(), [board]);
  const rows = useMemo(() => (board?.rows || []).filter(r => !role || r.role === role), [board, role]);
  const rated = rows.filter(r => r.pct !== null);
  const unrated = rows.filter(r => r.pct === null);
  const summary = board?.summary;

  if (repPulse && currentStaff) return <Suspense fallback={<div className="flex justify-center py-16 text-indigo-500"><Loader2 className="animate-spin" /></div>}><MySalesPulse staffId={currentStaff.id} staffName={currentStaff.name || ''} /></Suspense>;

  return (
    <div className="space-y-4" dir="rtl">
      {/* A collector's own target (8 Dec 2026) — the same card «أدائي» and a rep's «إحصائياتي» show. */}
      {!isAdmin && currentStaff?.id && <Suspense fallback={null}><MyTargetCard /></Suspense>}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="ml-auto text-base font-extrabold text-gray-900">أداء الموظفين قصاد تارجت كل واحد</h2>
        <select value={month} onChange={e => setMonth(e.target.value)} aria-label="الشهر" className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm">
          {months.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
        </select>
        <select value={role} onChange={e => setRole(e.target.value)} aria-label="الوظيفة" className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm">
          <option value="">كل الوظائف</option>
          {roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
        <button type="button" onClick={() => void load()} className="rounded-xl border border-gray-200 bg-white p-2 text-gray-500 hover:text-indigo-600" aria-label="تحديث"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
      </div>

      {summary && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([
            ['متقدم', summary.ahead, 'text-emerald-600'], ['على المسار', summary.onTrack, 'text-sky-600'], ['متأخر', summary.behind, 'text-rose-600'],
            ['متوسط التحقيق', summary.averagePct === null ? '—' : `${summary.averagePct}٪`, 'text-gray-800'],
          ] as const).map(([label, figure, tone]) => (
            <div key={label} className="rounded-2xl border border-gray-100 bg-white p-3 text-center shadow-sm">
              <div className={`text-xl font-black ${tone}`}>{figure}</div><div className="text-[11px] font-bold text-gray-500">{label}</div>
            </div>
          ))}
        </div>
      )}

      {loading && !board ? <div className="flex justify-center py-16 text-indigo-500"><Loader2 className="animate-spin" /></div> : (
        <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
          <table className="w-full min-w-[760px] text-right text-sm">
            <thead className="bg-gray-50 text-[11px] font-extrabold text-gray-500">
              <tr><th className="p-3">#</th><th className="p-3">الموظف</th><th className="p-3">بيتقاس بـ</th><th className="p-3">التارجت</th><th className="p-3">المتحقق</th><th className="p-3">التحقيق</th><th className="p-3">عن الشهر اللي قبله</th><th className="p-3">الحالة</th></tr>
            </thead>
            <tbody>
              {[...rated, ...unrated].map(row => {
                const st = row.status ? STATUS[row.status] : null;
                return (
                  <tr key={row.id} onClick={() => navigate(`/staff/${row.id}`)} className="cursor-pointer border-t border-gray-50 hover:bg-indigo-50/40">
                    <td className="p-3 font-bold text-gray-400">{row.rank ?? '—'}</td>
                    <td className="p-3"><div className="font-extrabold text-gray-900">{row.name}</div><div className="text-[11px] text-gray-500">{roleLabel(row.role)}{row.branch ? ` · ${row.branch}` : ''}</div></td>
                    <td className="p-3 text-xs text-gray-600">{row.metric.label}</td>
                    <td className="p-3 tabular-nums">{row.target > 0 ? value(row, row.target) : <span className="text-gray-400">من غير تارجت</span>}</td>
                    <td className="p-3 font-bold tabular-nums">{value(row, row.actual)}</td>
                    <td className="w-40 p-3">{row.pct === null ? <span className="text-gray-300">—</span> : (
                      <div><div className="mb-1 text-xs font-black">{row.pct}٪</div><div className="h-1.5 rounded-full bg-gray-100"><div className={`h-1.5 rounded-full ${st?.bar || 'bg-gray-300'}`} style={{ width: `${Math.min(row.pct, 100)}%` }} /></div></div>
                    )}</td>
                    <td className="p-3 text-xs">{row.trendPct === null ? <span className="text-gray-300">—</span> : row.trendPct > 0
                      ? <span className="inline-flex items-center gap-1 font-bold text-emerald-600"><TrendingUp size={13} />{row.trendPct}٪</span>
                      : row.trendPct < 0 ? <span className="inline-flex items-center gap-1 font-bold text-rose-600"><TrendingDown size={13} />{Math.abs(row.trendPct)}٪</span>
                      : <span className="inline-flex items-center gap-1 text-gray-500"><Minus size={13} />0٪</span>}</td>
                    <td className="p-3">{st ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${st.badge}`}>{st.label}</span> : <span className="text-gray-300">—</span>}</td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={8} className="p-8 text-center text-gray-400">مفيش موظفين في الاختيار ده.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {board && board.elapsed < 1 && <p className="text-[11px] text-gray-400">الشهر لسه شغّال ({Math.round(board.elapsed * 100)}٪ منه عدّى): الحالة متقاسة على اللي المفروض يكون اتحقق لحد النهارده.</p>}

      {mayReadHr && (
        <>
          <Fold title="الحضور والتأخير ومين بيجيب الفلوس"><StaffOverviewSection notify={notify} /></Fold>
          <Fold title="تحليلات الموارد البشرية"><HrAnalyticsTab notify={notify} /></Fold>
        </>
      )}
    </div>
  );
}
