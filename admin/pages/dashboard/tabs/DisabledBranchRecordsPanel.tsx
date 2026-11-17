import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { cairoDateLabel } from '../../../../shared/cairoDate';

// «سجلات فرع مقفول»: the clients still filed under a branch that is switched off. Leads stay on it on purpose — they are
// collected for when the branch opens (the owner, 18 Nov 2026) — so they are counted here, not offered for moving.
// Turning a branch off hides it from the pickers but never deletes what is under it; this is where
// the manager sees those records and moves them to a branch that is on (GET/POST /admin/disabled-branch-records).

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Target = { key: string; label: string };
type ClientRow = { id: string; client_code?: string | null; name?: string | null; phone?: string | null; branch: string; assigned_sales_name?: string | null; assigned_cs_name?: string | null; created_at?: string };
type Report = {
  branches: Target[];
  counts: { leads: number; clients: number; payments: number };
  paidByCurrency: Record<string, number>;
  clients: ClientRow[];
};

const CURRENCY_AR: Record<string, string> = { EGP: 'جنيه', SAR: 'ريال', USD: 'دولار' };

export default function DisabledBranchRecordsPanel({ targets, notify }: { targets: Target[]; notify: Notify }) {
  const [report, setReport] = useState<Report | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [toBranch, setToBranch] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setReport(await mysqlAdmin.adminGet<Report>('/admin/disabled-branch-records?limit=300')); }
    catch { setReport(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!report || !report.branches.length || !report.counts.clients) return null;
  const labelOf = (key: string) => report.branches.find(b => b.key === key)?.label || '';
  const rows: ClientRow[] = report.clients;
  const money = Object.entries(report.paidByCurrency).map(([c, v]) => `${v.toLocaleString('ar-EG-u-nu-latn')} ${CURRENCY_AR[c] || ''}`).join(' + ');

  const toggle = (id: string) => setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const move = async () => {
    if (!picked.size || !toBranch) { notify('error', 'اختار العملاء والفرع اللي هيتنقلوا له'); return; }
    setBusy(true);
    try {
      const result = await mysqlAdmin.adminPost<{ moved: number }>('/admin/disabled-branch-records/move', { kind: 'clients', ids: [...picked], toBranch });
      notify('success', `اتنقل ${result.moved} عميل`);
      setPicked(new Set());
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر نقل السجلات'); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4" dir="rtl" data-testid="disabled-branch-records">
      <h3 className="text-sm font-black text-amber-900">سجلات فرع مقفول — {report.branches.map(b => b.label).join('، ')}</h3>
      <p className="mt-1 text-xs text-amber-800">
        الفرع ده متقفل للعملاء والحجوزات لحد ما يفتح، وعليه {report.counts.clients} عميل و{report.counts.payments} دفعة{money ? ` (المدفوع ${money})` : ''}.
        انقل العملاء لفرع شغال؛ الدفعات القديمة بتفضل في حسابات الفرع اللي اتحصّلت فيه. الليدز ({report.counts.leads}) بتفضل عليه عادي عشان نكلمهم لما يفتح.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <select value={toBranch} onChange={e => setToBranch(e.target.value)} className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs" aria-label="الفرع اللي هتتنقل له">
            <option value="">انقل المحدد إلى…</option>
            {targets.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <button disabled={busy || !picked.size || !toBranch} onClick={move}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-40">
            <ArrowLeftRight size={12} /> نقل ({picked.size})
          </button>
        </span>
      </div>
      <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-amber-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-amber-100/60 text-xs text-amber-900">
            <tr>
              <th className="w-8 px-2 py-2" />
              <th className="px-3 py-2 text-right">الاسم</th>
              <th className="px-3 py-2 text-right">الموبايل</th>
              <th className="px-3 py-2 text-right">الفرع</th>
              <th className="px-3 py-2 text-right">المسؤول</th>
              <th className="px-3 py-2 text-right">التاريخ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.id} className="border-t border-gray-100">
                <td className="px-2 py-1.5 text-center"><input type="checkbox" checked={picked.has(row.id)} onChange={() => toggle(row.id)} aria-label="تحديد" /></td>
                <td className="px-3 py-1.5 font-bold text-gray-800">{row.name || '—'}</td>
                <td className="px-3 py-1.5 text-gray-600" dir="ltr">{row.phone || ''}</td>
                <td className="px-3 py-1.5 text-gray-600">{labelOf(row.branch)}</td>
                <td className="px-3 py-1.5 text-gray-600">{('assigned_cs_name' in row && row.assigned_cs_name) || row.assigned_sales_name || 'من غير مسؤول'}</td>
                <td className="px-3 py-1.5 text-xs text-gray-500">{cairoDateLabel(row.created_at)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-400">مفيش سجلات</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
