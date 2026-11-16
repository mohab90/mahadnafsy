import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';

// «سجلات فرع مقفول»: the leads and clients still filed under a branch that is switched off.
// Turning a branch off hides it from the pickers but never deletes what is under it; this is where
// the manager sees those records and moves them to a branch that is on (GET/POST /admin/disabled-branch-records).

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Target = { key: string; label: string };
type LeadRow = { id: string; client_code?: string | null; name?: string | null; phone?: string | null; status?: string | null; branch: string; assigned_sales_name?: string | null; created_at?: string };
type ClientRow = { id: string; client_code?: string | null; name?: string | null; phone?: string | null; branch: string; assigned_sales_name?: string | null; assigned_cs_name?: string | null; created_at?: string };
type Report = {
  branches: Target[];
  counts: { leads: number; clients: number; payments: number };
  paidByCurrency: Record<string, number>;
  leads: LeadRow[];
  clients: ClientRow[];
};

const CURRENCY_AR: Record<string, string> = { EGP: 'جنيه', SAR: 'ريال', USD: 'دولار' };
const day = (value?: string) => (value ? new Date(value).toLocaleDateString('ar-EG') : '');

export default function DisabledBranchRecordsPanel({ targets, notify }: { targets: Target[]; notify: Notify }) {
  const [report, setReport] = useState<Report | null>(null);
  const [kind, setKind] = useState<'clients' | 'leads'>('clients');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [toBranch, setToBranch] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setReport(await mysqlAdmin.adminGet<Report>('/admin/disabled-branch-records?limit=300')); }
    catch { setReport(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!report || !report.branches.length || (!report.counts.leads && !report.counts.clients && !report.counts.payments)) return null;
  const labelOf = (key: string) => report.branches.find(b => b.key === key)?.label || '';
  const rows: Array<LeadRow | ClientRow> = kind === 'clients' ? report.clients : report.leads;
  const money = Object.entries(report.paidByCurrency).map(([c, v]) => `${v.toLocaleString('ar-EG')} ${CURRENCY_AR[c] || ''}`).join(' + ');

  const toggle = (id: string) => setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const move = async () => {
    if (!picked.size || !toBranch) { notify('error', 'اختار السجلات والفرع اللي هتتنقل له'); return; }
    setBusy(true);
    try {
      const result = await mysqlAdmin.adminPost<{ moved: number }>('/admin/disabled-branch-records/move', { kind, ids: [...picked], toBranch });
      notify('success', `اتنقل ${result.moved} سجل`);
      setPicked(new Set());
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر نقل السجلات'); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4" dir="rtl" data-testid="disabled-branch-records">
      <h3 className="text-sm font-black text-amber-900">سجلات فرع مقفول — {report.branches.map(b => b.label).join('، ')}</h3>
      <p className="mt-1 text-xs text-amber-800">
        الفرع ده متقفل ومبقاش بياخد عملاء جداد، بس لسه عليه {report.counts.clients} عميل و{report.counts.leads} ليد و{report.counts.payments} دفعة{money ? ` (المدفوع ${money})` : ''}.
        انقل العملاء والليدز لفرع شغال؛ الدفعات القديمة بتفضل في حسابات الفرع اللي اتحصّلت فيه.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(['clients', 'leads'] as const).map(k => (
          <button key={k} onClick={() => { setKind(k); setPicked(new Set()); }}
            className={`rounded-lg px-3 py-1 text-xs font-bold ${kind === k ? 'bg-amber-600 text-white' : 'border border-amber-300 bg-white text-amber-800'}`}>
            {k === 'clients' ? `العملاء (${report.counts.clients})` : `الليدز (${report.counts.leads})`}
          </button>
        ))}
        <span className="mr-auto flex flex-wrap items-center gap-2">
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
                <td className="px-3 py-1.5 text-xs text-gray-500">{day(row.created_at)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-400">مفيش سجلات</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
