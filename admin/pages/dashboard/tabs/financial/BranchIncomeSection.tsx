import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';

/** GET /api/admin/branch-books/income: the branch's payments of a period, filtered, totalled and paged by the server. */
export type BranchIncome = {
  period: { key: string; label: string; from: string; to: string };
  total: number;
  totals: { egp: number; count: number };
  boxes: { method: string; count: number }[];
  rows: {
    id: string; date: string; amount: number; currency: string; egp: number; box: string; status: string; certificate: boolean; number: number | null; item: string;
    client: { id: string; name: string; code: string }; by: string;
  }[];
};

const egp = (value: number) => `${Math.round(value).toLocaleString('ar-EG-u-nu-latn')} ج.م`;
const day = (value: string) => new Date(value).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', timeZone: CAIRO_TIME_ZONE });
const STATUS_LABEL: Record<string, string> = { paid: 'مؤكدة', pending: 'مستنية المراجعة' };
const PAGE = 50;

/**
 * «الإيرادات» of the branch manager's accounts page (25 Nov 2026): her branch's payments in the period chosen, with its own search, box and status filters. Everything — the
 * rows, the total, the boxes offered — is the server's, for her branch only.
 */
export default function BranchIncomeSection({ period, periods }: { period: string; periods: React.ReactNode }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [box, setBox] = useState('');
  const [status, setStatus] = useState('paid');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BranchIncome | null>(null);
  const [rows, setRows] = useState<BranchIncome['rows']>([]);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => { const timer = setTimeout(() => setSearch(q.trim()), 350); return () => clearTimeout(timer); }, [q]);
  useEffect(() => { setPage(1); }, [period, search, box, status]);
  // A change elsewhere reads the list again as far as it was opened (pages 1…page), not back to its first page (2 Dec 2026: «اي تعديل اعمله افضل مكاني»).
  useEffect(() => {
    const onChanged = () => setTick(value => value + 1);
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CRM_CHANGED_EVENT, onChanged);
  }, []);
  const lastTick = useRef(tick);
  useEffect(() => {
    let cancelled = false;
    const ask = (at: number) => {
      const query = new URLSearchParams({ period, status, page: String(at) });
      if (search) query.set('q', search);
      if (box) query.set('box', box);
      return mysqlAdmin.adminGet<BranchIncome>(`/admin/branch-books/income?${query.toString()}`);
    };
    const again = lastTick.current !== tick;
    lastTick.current = tick;
    (async () => {
      if (again && page > 1) {
        const all: BranchIncome['rows'] = [];
        let last: BranchIncome | null = null;
        for (let at = 1; at <= page; at += 1) { last = await ask(at); all.push(...last.rows); if (!last.rows.length) break; }
        return { answer: last as BranchIncome, rows: all, replace: true };
      }
      const answer = await ask(page);
      return { answer, rows: answer.rows, replace: page === 1 };
    })()
      .then(({ answer, rows: read, replace }) => {
        if (cancelled) return;
        setData(answer);
        setRows(previous => (replace ? read : [...previous, ...read]));
        setError('');
      })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'تعذر تحميل الإيرادات'); });
    return () => { cancelled = true; };
  }, [period, search, box, status, page, tick]);

  const select = 'border border-gray-300 rounded-xl px-3 py-2 text-sm';
  return (
    <article className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" data-testid="branch-income">
      {periods}
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={13} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={event => setQ(event.target.value)} aria-label="بحث في الإيرادات" placeholder="اسم العميل، الكود، الموبايل، رقم الإيصال، الكورس..."
            className="w-full rounded-xl border border-gray-300 py-2 pl-3 pr-8 text-sm" />
        </div>
        <select aria-label="الخزنة" className={select} value={box} onChange={event => setBox(event.target.value)}>
          <option value="">كل الخزن</option>
          {box && !data?.boxes.some(entry => entry.method === box) && <option value={box}>{box}</option>}
          {data?.boxes.map(entry => <option key={entry.method} value={entry.method}>{entry.method} ({entry.count})</option>)}
        </select>
        <select aria-label="الحالة" className={select} value={status} onChange={event => setStatus(event.target.value)}>
          <option value="paid">المؤكدة</option>
          <option value="pending">مستنية المراجعة</option>
          <option value="all">الاتنين</option>
        </select>
      </div>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p>}
      {data && (
        <p className="text-sm text-gray-600">
          {data.period.label} ({data.period.from === data.period.to ? data.period.from : `${data.period.from} ← ${data.period.to}`}): <strong className="text-gray-900">{egp(data.totals.egp)}</strong> في {data.totals.count.toLocaleString('ar-EG-u-nu-latn')} دفعة
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-right text-xs text-gray-500">
              <th className="p-2">التاريخ</th><th className="p-2">الإيصال</th><th className="p-2">العميل</th><th className="p-2">البند</th>
              <th className="p-2">الخزنة</th><th className="p-2">المبلغ</th><th className="p-2">الحالة</th><th className="p-2">سجّلها</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.id} className="border-b last:border-0">
                <td className="p-2 whitespace-nowrap">{day(row.date)}</td>
                <td className="p-2">{row.number ?? '—'}</td>
                <td className="p-2">{row.client.name}{row.client.code && <span className="mr-1 text-xs text-gray-400">{row.client.code}</span>}</td>
                <td className="p-2">{row.certificate ? 'شهادة' : (row.item || '—')}</td>
                <td className="p-2">{row.box}</td>
                <td className="p-2 font-bold whitespace-nowrap">{row.amount.toLocaleString('ar-EG-u-nu-latn')} {row.currency === 'EGP' ? 'ج.م' : row.currency}</td>
                <td className="p-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${row.status === 'paid' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{STATUS_LABEL[row.status] || row.status}</span></td>
                <td className="p-2 text-xs text-gray-500">{row.by || '—'}</td>
              </tr>
            ))}
            {data && !rows.length && <tr><td colSpan={8} className="p-6 text-center text-sm text-gray-400">مفيش إيرادات في الفترة دي بالفلاتر دي.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && rows.length < data.total && (
        <button type="button" onClick={() => setPage(value => value + 1)} className="w-full rounded-xl border border-gray-200 bg-gray-50 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100">
          اعرض {Math.min(PAGE, data.total - rows.length).toLocaleString('ar-EG-u-nu-latn')} كمان (باقي {(data.total - rows.length).toLocaleString('ar-EG-u-nu-latn')})
        </button>
      )}
    </article>
  );
}
