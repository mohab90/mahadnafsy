import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BarChart3, CalendarDays, Landmark, RefreshCw, Vault, Wallet } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { cairoDay } from '../../../../../shared/cairoDate';
import {
  Bars, Card, DEPARTMENT_OPTIONS, dueInstalments, egp, Kpi, num, queryOf, RANGES, Stat, Trend, useSection,
  type Collection, type Filters, type Money,
} from '../ManagementHubTab';

/**
 * «الملخص» of the accounts: ONE page where «لوحة القيادة» and «نظرة مالية» were two. Filters — today, yesterday, week, 15 days, month or any dates; a branch; a
 * department; an expense category — apply to every block. Every figure comes from the server under those filters (api/lib/managementHub.js, the same one the management page
 * reads), and each card opens the screen behind it.
 */
type Finance = {
  byMethod: { label: string; egp: number; payments: number }[];
  byType: { label: string; egp: number; payments: number }[];
  waiting: { payments: { count: number; egp: number }; requests?: number | null; orders?: number | null; proofs?: number | null; refunds: { count: number; egp: number } };
  books: { unposted: number; unpostedEgp: number };
  boxes: { totalEgp: number; unplacedEgp: number; ledgerCashEgp?: number | null; top: { method: string; balance: number }[] } | null;
};
const STORAGE = 'finance-summary-filters';

function load(): Filters & { category: string } {
  const base = { range: 'month' as const, from: cairoDay(new Date()), to: cairoDay(new Date()), branch: '', department: '', category: '' };
  try { return { ...base, ...JSON.parse(localStorage.getItem(STORAGE) || '{}'), branch: '' }; } catch { return base; }
}

/** `useSectionData` reads one block of the page; a test hands in one that answers with known figures. */
export function FinancialSummaryPanel({ useSectionData = useSection }: { useSectionData?: typeof useSection } = {}) {
  const navigate = useNavigate();
  const [filters, setFilters] = useState(load);
  const [refresh, setRefresh] = useState(0);
  const [categories, setCategories] = useState<{ code: string; label: string }[]>([]);
  const query = useMemo(() => queryOf(filters, filters.category), [filters]);
  const base = '/admin/finance/summary';
  useEffect(() => { try { localStorage.setItem(STORAGE, JSON.stringify(filters)); } catch { /* not kept */ } }, [filters]);
  useEffect(() => { mysqlAdmin.adminGet<{ categories: { code: string; label: string }[] }>(`${base}/options`).then(answer => setCategories(answer.categories), () => setCategories([])); }, []);
  const set = (patch: Partial<typeof filters>) => setFilters(current => ({ ...current, ...patch }));

  const money = useSectionData<Money>('money', query, refresh, base);
  const collection = useSectionData<Collection>('collection', query, refresh, base);
  const finance = useSectionData<Finance>('finance', query, refresh, base);
  const m = money.data; const c = collection.data; const f = finance.data;
  const go = (to: string) => navigate(to);
  const select = 'rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 outline-none focus:border-indigo-400';
  const net = m?.net.total ?? 0;
  const margin = m && m.revenue.total ? Math.round((m.net.total / m.revenue.total) * 100) : null;

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-gray-800"><BarChart3 size={20} className="text-indigo-600" /> الملخص المالي</h2>
          <p className="mt-0.5 text-xs text-gray-400">{m ? `من ${m.range.from} إلى ${m.range.to} (${m.range.days} يوم) — مقارنة بـ ${m.range.prevFrom} → ${m.range.prevTo}` : 'بتتحمل…'}</p>
        </div>
        <button type="button" onClick={() => setRefresh(value => value + 1)} className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 hover:bg-gray-50"><RefreshCw size={12} /> تحديث</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="flex flex-wrap gap-1">
          {RANGES.map(([key, label]) => (
            <button key={key} type="button" onClick={() => set({ range: key })} className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${filters.range === key ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{label}</button>
          ))}
        </div>
        {filters.range === 'custom' && (
          <div className="flex items-center gap-1 text-xs text-gray-500">
            من <input type="date" value={filters.from} max={filters.to} onChange={event => set({ from: event.target.value })} className={select} />
            إلى <input type="date" value={filters.to} min={filters.from} onChange={event => set({ to: event.target.value })} className={select} />
          </div>
        )}
        <span className="mx-1 hidden h-5 w-px bg-gray-200 sm:block" />
        <select aria-label="القسم" value={filters.department} onChange={event => set({ department: event.target.value })} className={select}>{DEPARTMENT_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="بند المصروفات" value={filters.category} onChange={event => set({ category: event.target.value })} className={select}>
          <option value="">كل بنود المصروفات</option>{categories.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label="الداخل (تحصيل)" value={m ? egp(m.revenue.total) : '…'} change={m?.revenue.change} sub={m ? `${num(m.revenue.payments)} دفعة` : undefined} tone="text-emerald-700" onClick={() => go('/dashboard/financial/orders')} />
        <Kpi label="المصروفات" value={m ? egp(m.expenses.total) : '…'} change={m?.expenses.change} goodWhenUp={false} tone="text-rose-700" onClick={() => go('/dashboard/financial/expenses')} />
        <Kpi label="الصافي" value={m ? egp(net) : '…'} change={m?.net.change} sub={margin === null ? undefined : `هامش ${margin}%`} tone={net < 0 ? 'text-red-600' : 'text-gray-900'} onClick={() => go('/dashboard/financial/pl')} />
        <Kpi label="رصيد الخزائن" value={f?.boxes ? egp(f.boxes.totalEgp) : f ? 'للحسابات الرئيسية' : '…'} sub={f?.boxes?.unplacedEgp ? (f.boxes.unplacedEgp < 0 ? `مصروفات من خزن مش متسجلة: ${egp(-f.boxes.unplacedEgp)} — محتاجة تتحدد خزنتها` : `فلوس مستنية تحديد خزنة: ${egp(f.boxes.unplacedEgp)}`) : undefined} tone="text-sky-700" onClick={() => go('/dashboard/financial/boxes')} />
        {/* The late clients (lib/unpaidClients.js lateClients): the figure of «لوحة الإدارة» and «فريق الأونلاين», named as they name it. It was labelled «instalments
            only» while it read the late list, so one figure carried two meanings (6 Dec 2026 review, L1). */}
        <Kpi label="متأخرين (مدفعوش من 28 يوم)" value={c ? egp(c.overdue.egp) : '…'} sub={c ? `${num(c.overdue.clients)} عميل عليهم فلوس — نفس رقم لوحة الإدارة وفريق الأونلاين` : undefined} tone="text-amber-700" onClick={() => go('/dashboard/financial/outstanding')} />
      </div>

      {f?.boxes && f.boxes.ledgerCashEgp != null && Math.abs(f.boxes.ledgerCashEgp - f.boxes.totalEgp) >= 1 && (
        // L15 (6 Dec 2026): the two cash figures of the system, side by side, and why they are not one number.
        <p className="rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-[11px] leading-relaxed text-sky-900">
          «رصيد الخزائن» {egp(f.boxes.totalEgp)} = الفلوس اللي في الخزن من ساعة ما اتفتحت. «نقدية وبنوك» في دليل الحسابات {egp(f.boxes.ledgerCashEgp)} = كل القيود على حساب النقدية (1100) من أول السيستم —
          منها دفعات قبل ما الخزن تتفتح ودفعات وفلوس اتسجلت من غير خزنة. الفرق {egp(f.boxes.ledgerCashEgp - f.boxes.totalEgp)}: المحاسب يراجعه في «الخزن» و«دليل الحسابات».
        </p>
      )}
      {f && (f.waiting.payments.count > 0 || (f.waiting.requests ?? 0) > 0 || (f.waiting.orders ?? 0) > 0 || (f.waiting.proofs ?? 0) > 0 || f.waiting.refunds.count > 0 || f.books.unposted > 0) && (
        <div className="flex flex-wrap gap-2">
          {f.waiting.payments.count > 0 && <button type="button" onClick={() => go('/dashboard/orders')} title="دفعات اتسجلت وفاضل المحاسب يأكدها — بتتأكد وتتربط بتحويلها في «الطلبات والمدفوعات ← قيد المراجعة»" className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800"><AlertTriangle size={12} /> {num(f.waiting.payments.count)} دفعة مستنية تأكيد المحاسب ({egp(f.waiting.payments.egp)})</button>}
          {(f.waiting.orders ?? 0) > 0 && <button type="button" onClick={() => go('/dashboard/orders')} title="طلبات من الموقع العميل بعت فيها تحويل أو رقم عملية — بتتراجع في «الطلبات والمدفوعات ← قيد المراجعة»" className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800"><AlertTriangle size={12} /> {num(f.waiting.orders ?? 0)} طلب من الموقع مستني المراجعة</button>}
          {(f.waiting.proofs ?? 0) > 0 && <button type="button" onClick={() => go('/dashboard/financial/proofs')} title="صور تحويل رفعها العملاء بنفسهم — طابور تاني غير الدفعات اللي مستنية تأكيد المحاسب، ورقمه هو رقم تاب «إيصالات التحويل»" className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800"><AlertTriangle size={12} /> {num(f.waiting.proofs ?? 0)} إيصال تحويل من العملاء مستني المراجعة</button>}
          {(f.waiting.requests ?? 0) > 0 && <button type="button" onClick={() => go('/dashboard/orders')} title="عملاء جداد سجّلهم التحصيل — العميل مش بيتضاف غير لما يتراجع تحويله ويتعتمد في «الطلبات والمدفوعات ← قيد المراجعة»" className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800"><AlertTriangle size={12} /> {num(f.waiting.requests ?? 0)} عميل جديد مستني المراجعة</button>}
          {f.waiting.refunds.count > 0 && <button type="button" onClick={() => go('/dashboard/financial/refunds')} className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800"><AlertTriangle size={12} /> {num(f.waiting.refunds.count)} طلب استرداد مستني ({egp(f.waiting.refunds.egp)})</button>}
          {f.books.unposted > 0 && <button type="button" onClick={() => go('/dashboard/financial/reconciliation')} className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-800"><AlertTriangle size={12} /> {num(f.books.unposted)} دفعة في الفترة مش مترحّلة للدفاتر ({egp(f.books.unpostedEgp)})</button>}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="الداخل والمصروفات في الفترة" icon={<Wallet size={16} className="text-emerald-600" />} loading={money.loading} error={money.error} className="lg:col-span-2">{m && <Trend series={m.series} unit={m.byDay} />}</Card>
        <Card title="طرق الدفع" icon={<Landmark size={16} className="text-indigo-600" />} loading={finance.loading} error={finance.error}>
          {f && <Bars rows={f.byMethod.map(row => ({ label: row.label, value: row.egp, sub: `(${num(row.payments)})` }))} tone="bg-emerald-500" />}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="الداخل حسب النوع" loading={finance.loading} error={finance.error}>{f && <Bars rows={f.byType.map(row => ({ label: row.label, value: row.egp, sub: `(${num(row.payments)})` }))} tone="bg-indigo-500" />}</Card>
        <Card title="الداخل حسب الفرع" loading={money.loading} error={money.error}>{m && <Bars rows={m.byBranch.map(row => ({ label: row.label, value: row.egp }))} tone="bg-sky-500" />}</Card>
        <Card title="المصروفات حسب البند" icon={<Wallet size={16} className="text-rose-600" />} loading={money.loading} error={money.error}
          action={<button type="button" onClick={() => go('/dashboard/financial/expenses')} className="text-[11px] font-bold text-indigo-600 hover:underline">المصروفات</button>}>
          {m && <Bars rows={m.expensesByCategory.map(row => ({ label: row.label, value: row.egp }))} tone="bg-rose-400" />}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="الخزائن" icon={<Vault size={16} className="text-sky-600" />} loading={finance.loading} error={finance.error}
          action={<button type="button" onClick={() => go('/dashboard/financial/boxes')} className="text-[11px] font-bold text-indigo-600 hover:underline">كل الخزائن</button>}>
          {f && (f.boxes ? <Bars rows={f.boxes.top.map(box => ({ label: box.method, value: Math.max(0, box.balance) }))} tone="bg-sky-500" /> : <p className="py-3 text-center text-xs text-gray-400">أرصدة الخزائن في الحسابات الرئيسية بس (مش مع فلتر فرع)</p>)}
        </Card>
        <Card title="المديونيات" icon={<CalendarDays size={16} className="text-amber-600" />} loading={collection.loading} error={collection.error}
          action={<button type="button" onClick={() => go('/dashboard/financial/aging')} className="text-[11px] font-bold text-indigo-600 hover:underline">تقرير التقادم</button>}>
          {c && (
            <>
              <div className="mb-3 grid grid-cols-2 gap-2"><Stat label="أقساط مستحقة في الفترة" value={dueInstalments(c.due).value} hint={dueInstalments(c.due).hint} /><Stat label="اتحصّل منها" value={dueInstalments(c.due).rate} tone="text-emerald-700" /></div>
              <p className="mb-2 text-[11px] font-bold text-gray-500">المتأخرين أونلاين (أكتر من {c.overdue.days ?? 28} يوم) حسب من إمتى مدفعوش — الكل في «تقرير التقادم»</p>
              <Bars rows={c.aging.map(row => ({ label: row.label, value: row.egp }))} tone="bg-amber-500" />
            </>
          )}
        </Card>
        <Card title="أعلى الكورسات دخلاً" loading={money.loading} error={money.error}>{m && <Bars rows={m.topCourses.map(row => ({ label: row.title, value: row.egp }))} tone="bg-indigo-500" />}</Card>
      </div>
    </div>
  );
}
