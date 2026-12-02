import { useCallback, useEffect, useState } from 'react';
import { useRememberedPage } from '../../../../lib/rememberedState';
import { Loader2, Vault, Wallet } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useAccess } from '../../../../hooks/useAccess';
import { BRANCH_LABELS_AR, normalizeBranch } from '../../../../constants/branches';

/**
 * «مصروفات من غير خزنة»: the expenses recorded before the form asked for a box took nothing out of any box. List them by date, branch and
 * category, tick some (or all that match) and give them a box — «حدد الخزنة». The box is counted from each expense's own day, so the box's
 * balance and statement change at once (lib/expenseBoxAssignment.js). A new expense cannot be saved without a box.
 */
type Row = { id: string; date: string; description: string; amount: number; currency: string; category: string; categoryCode: string; branch: string; expenseNo: number | null; by: string };
type Listing = { rows: Row[]; count: number; totals: { currency: string; count: number; total: number }[] };
type BoxOption = { method: string; currency: string };
type Category = { code: string; label: string };
type Result = { assigned: number; box: string; skipped: { currency: string; count: number }[]; balances: { currency: string; before: number; after: number }[] };

const API = '/admin/finance/expenses-without-box';
const BRANCHES: [string, string][] = [['', 'كل الفروع'], ['DAQQI', 'الدقي'], ['TAGAMOA', 'التجمع'], ['ONLINE_EGYPT', 'أونلاين'], ['OTHER', 'أخرى']];
const UNITS: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', USD: '$' };
const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
const PAGE = 100;

type Filters = { from: string; to: string; branch: string; category: string };

/** May this account give the expenses a box (the same permission the server asks). */
export function useCanAssignBoxes() { return useAccess().can('manage_financial'); }

/** One page of the expenses with no box under the filters, the boxes to choose from and the expense categories. `error` is a refused or lost listing. */
export function useExpensesWithoutBox(filters: Filters, page: number) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [boxes, setBoxes] = useState<BoxOption[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries({ ...filters, limit: PAGE, offset: page * PAGE })) if (value !== '' && value !== undefined) params.set(key, String(value));
      setListing(await mysqlAdmin.adminGet<Listing>(`${API}?${params}`));
    } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
  }, [filters, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    mysqlAdmin.adminGet<BoxOption[]>('/admin/finance/box-options').then(list => setBoxes(Array.isArray(list) ? list : []), () => undefined);
    mysqlAdmin.adminGet<Category[]>('/admin/expense-categories').then(list => setCategories(Array.isArray(list) ? list : []), () => undefined);
  }, []);
  return { listing, boxes, categories, loading, error, load };
}

export function ExpensesWithoutBoxPanel({ onChanged, useListing = useExpensesWithoutBox, useCanAssign = useCanAssignBoxes }: { onChanged?: () => void; useListing?: typeof useExpensesWithoutBox; useCanAssign?: typeof useCanAssignBoxes }) {
  const canAssign = useCanAssign();
  const [filters, setFilters] = useState<Filters>({ from: '', to: '', branch: '', category: '' });
  const [page, setPage] = useRememberedPage('expenses-without-box.page', JSON.stringify(filters));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [box, setBox] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [actionError, setActionError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const { listing, boxes, categories, loading, error: loadError, load } = useListing(filters, page);
  const busy = assigning || loading;
  const error = actionError || loadError;

  const change = (patch: Partial<Filters>) => { setFilters(current => ({ ...current, ...patch })); setPage(0); setPicked(new Set()); setAllMatching(false); setResult(null); setActionError(''); };
  const rows = listing?.rows || [];
  const toggle = (id: string) => { setAllMatching(false); setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }); };
  const allOnPage = rows.length > 0 && rows.every(row => picked.has(row.id));
  const chosenCount = allMatching ? listing?.count || 0 : picked.size;

  const assign = async () => {
    if (!box || !chosenCount) return;
    setAssigning(true); setActionError(''); setResult(null);
    try {
      const body = allMatching ? { all: true, filters, box } : { ids: [...picked], box };
      const done = await mysqlAdmin.adminPost<Result & { ok: boolean }>(`${API}/assign`, body);
      setPicked(new Set()); setAllMatching(false);
      await load();
      setResult(done); onChanged?.();
    } catch (e) { setActionError(errorText(e)); } finally { setAssigning(false); }
  };

  const field = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-emerald-400';
  const boxNames = [...new Set(boxes.filter(option => option.method !== 'Paymob').map(option => option.method))];
  return (
    <div className="space-y-3" dir="rtl" data-testid="expenses-without-box">
      <div className="flex items-center gap-2">
        <Wallet size={18} className="text-amber-600" />
        <h3 className="flex-1 text-base font-extrabold text-gray-900">مصروفات من غير خزنة</h3>
      </div>
      <p className="text-xs leading-relaxed text-gray-500">
        المصروفات دي اتسجلت قبل ما الفورم يطلب خزنة، فمخصمتش من أي رصيد. اختار الخزنة اللي اتصرفت منها: المصروف بيتخصم منها من يومه (الرصيد وكشف الخزنة بيتغيروا فوراً)،
        وأي مصروف قبل آخر مرة اتعدّ فيها رصيد الخزنة مش بيغيّر رصيدها دلوقتي لأن العدّ فيه المصروف أصلاً. أي مصروف جديد لازم يتحدد له خزنة.
      </p>

      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-gray-200 bg-white p-3">
        <label className="text-[11px] font-bold text-gray-500">من<input type="date" value={filters.from} onChange={event => change({ from: event.target.value })} className={`${field} mt-1 block`} /></label>
        <label className="text-[11px] font-bold text-gray-500">إلى<input type="date" value={filters.to} onChange={event => change({ to: event.target.value })} className={`${field} mt-1 block`} /></label>
        <label className="text-[11px] font-bold text-gray-500">الفرع
          <select value={filters.branch} onChange={event => change({ branch: event.target.value })} className={`${field} mt-1 block`}>{BRANCHES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </label>
        <label className="text-[11px] font-bold text-gray-500">البند
          <select value={filters.category} onChange={event => change({ category: event.target.value })} className={`${field} mt-1 block`}>
            <option value="">كل البنود</option>{categories.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
          </select>
        </label>
        <div className="mr-auto text-xs font-bold text-gray-700">
          {listing ? <>{num(listing.count)} مصروف{listing.totals.map(item => <span key={item.currency} className="mr-2 text-red-600">{num(item.total)} {UNITS[item.currency] || item.currency}</span>)}</> : ''}
        </div>
      </div>

      {canAssign && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/60 p-3">
          <Vault size={16} className="text-amber-700" />
          <select value={box} onChange={event => setBox(event.target.value)} className={field} aria-label="الخزنة">
            <option value="">— اختار الخزنة —</option>{boxNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <button type="button" disabled={busy || !box || !chosenCount} onClick={() => void assign()}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? <Loader2 size={13} className="animate-spin" /> : null} حدد الخزنة لـ {num(chosenCount)} مصروف
          </button>
          {!allMatching && listing && listing.count > rows.length && allOnPage && (
            <button type="button" onClick={() => setAllMatching(true)} className="text-xs font-bold text-indigo-700 underline">اختار كل الـ {num(listing.count)} المطابقين</button>
          )}
          {allMatching && <span className="text-xs font-bold text-indigo-700">اتختار كل المطابقين للفلتر ({num(listing?.count || 0)})</span>}
        </div>
      )}
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {result && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" data-testid="assign-result">
          اتحدد «{result.box}» لـ {num(result.assigned)} مصروف.
          {result.balances.map(item => <span key={item.currency} className="mr-2 font-bold">رصيد الخزنة ({UNITS[item.currency] || item.currency}): {num(item.before)} ← {num(item.after)}</span>)}
          {result.skipped.map(item => <span key={item.currency} className="mr-2 text-amber-700">{item.count} مصروف بعملة {item.currency} متحددش لهم (الخزنة دي مش بتشيل العملة دي)</span>)}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              {canAssign && <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="اختار الكل" checked={allOnPage} onChange={() => { setAllMatching(false); setPicked(allOnPage ? new Set() : new Set(rows.map(row => row.id))); }} /></th>}
              <th className="px-3 py-2 text-right font-semibold">التاريخ</th><th className="px-3 py-2 text-right font-semibold">البند</th><th className="px-3 py-2 text-right font-semibold">الوصف</th>
              <th className="px-3 py-2 text-right font-semibold">الفرع</th><th className="px-3 py-2 text-right font-semibold">المبلغ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.id} className="border-t border-gray-100">
                {canAssign && <td className="px-3 py-2"><input type="checkbox" aria-label={`اختار ${row.description}`} checked={allMatching || picked.has(row.id)} onChange={() => toggle(row.id)} /></td>}
                <td className="px-3 py-2 whitespace-nowrap text-gray-500">{row.date}</td>
                <td className="px-3 py-2"><span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs text-red-700">{row.category}</span></td>
                <td className="px-3 py-2 text-gray-700">{row.description}</td>
                <td className="px-3 py-2 text-xs text-gray-600">{BRANCH_LABELS_AR[normalizeBranch(row.branch) || 'OTHER']}</td>
                <td className="px-3 py-2 font-bold tabular-nums text-red-600">{num(row.amount)} {UNITS[row.currency] || row.currency}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="py-8 text-center text-gray-400">{busy ? 'جاري التحميل...' : loadError ? 'تعذر تحميل المصروفات.' : 'مفيش مصروفات من غير خزنة بالفلتر ده.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {listing && listing.count > PAGE && (
        <div className="flex items-center justify-center gap-3 text-xs">
          <button type="button" disabled={page === 0 || busy} onClick={() => setPage(page - 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">السابق</button>
          <span>{page * PAGE + 1}–{Math.min((page + 1) * PAGE, listing.count)} من {num(listing.count)}</span>
          <button type="button" disabled={(page + 1) * PAGE >= listing.count || busy} onClick={() => setPage(page + 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">التالي</button>
        </div>
      )}
    </div>
  );
}
