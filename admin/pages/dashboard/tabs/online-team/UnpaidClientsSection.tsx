import { useCallback, useEffect, useMemo, useState } from 'react';
import { BRANCH_LABELS_AR } from '../../../../../shared/branchLabels';
import { AlertTriangle, ArrowLeftRight } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { UnpaidClient } from '../../../../lib/api/staffApi';
import { nameShown } from '../../../../../shared/nameDisplay';
import { phoneShown } from '../../../../../shared/phoneDisplay';

type Officer = { id: string; name: string };
type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * The clients who still owe and have paid nothing for a while (GET /api/admin/collection/unpaid-clients, api/lib/unpaidClients.js), each with their collection officer,
 * and a way to hand the ones ticked to another officer (PUT /api/admin/subscribers/:id/assign-collection). The owner, 3 Dec 2026: two months online at first, then
 * «اي عميل عدي عليه اكتر من 40 يوم ومدفع في الدقي او اونلاين لازم يظهر» — 40 days, online and Dokki. The 2,230 rows were drawn at once under a header that stood
 * over them («صف ثابت عامل مشكله»): a hundred at a time now, the header over the list only.
 */
const SCOPES = [['all', 'الكل'], ['online', 'أونلاين'], ['daqqi', 'الدقي']] as const;
const PAGE = 100;
const BRANCH_AR: Record<string, string> = BRANCH_LABELS_AR;
export function UnpaidClientsSection({ officers, notify }: { officers: Officer[]; notify: Notify }) {
  const [rows, setRows] = useState<UnpaidClient[] | null | undefined>(undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [officerFilter, setOfficerFilter] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<'all' | 'online' | 'daqqi'>('all');
  const [days, setDays] = useState(40);
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(() => {
    setRows(undefined); setLimit(PAGE);
    mysqlAdmin.getUnpaidOnlineClients(days, scope).then(data => setRows(data.rows)).catch(() => setRows(null));
  }, [days, scope]);
  useEffect(load, [load]);

  const shown = useMemo(() => (rows || []).filter(row => !officerFilter || (officerFilter === '__none__' ? !row.officerId : row.officerId === officerFilter)), [rows, officerFilter]);
  const toggle = (id: string) => setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allPicked = shown.length > 0 && shown.every(row => picked.has(row.id));

  async function move() {
    const officer = officers.find(entry => entry.id === target);
    if (!officer || !picked.size) return;
    setBusy(true);
    let moved = 0;
    for (const id of picked) {
      try { await mysqlAdmin.assignSubscriberCollection(id, officer.id, officer.name); moved += 1; } catch { /* counted below */ }
    }
    setBusy(false);
    notify(moved === picked.size ? 'success' : 'error', `اتنقل ${moved} من ${picked.size} عميل لـ ${officer.name}`);
    setPicked(new Set());
    load();
  }

  const card = 'rounded-xl border border-gray-100 bg-white p-4';
  if (rows === undefined) return <div className={`${card} text-center text-sm text-gray-400`}>جاري تحميل العملاء المتأخرين…</div>;
  if (rows === null) return <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">تعذر تحميل العملاء المتأخرين — حاول تاني بعد شوية.</div>;
  const total = shown.reduce((sum, row) => sum + row.outstanding, 0);

  return (
    <div className={`${card} space-y-3`}>
      <h4 className="flex items-center gap-2 text-sm font-bold text-gray-700">
        <AlertTriangle size={15} className="text-rose-600" /> متأخرين: عدا عليهم أكتر من {days.toLocaleString('ar-EG-u-nu-latn')} يوم من غير دفعة ({shown.length.toLocaleString('ar-EG-u-nu-latn')}) — عليهم {Math.round(total).toLocaleString('ar-EG-u-nu-latn')} ج
      </h4>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex gap-1" role="group" aria-label="الفرع">
          {SCOPES.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={scope === value} onClick={() => setScope(value)}
              className={`rounded-lg border px-2.5 py-1.5 font-bold ${scope === value ? 'border-rose-600 bg-rose-600 text-white' : 'border-gray-200 bg-white text-gray-600'}`}>{label}</button>
          ))}
        </div>
        <select aria-label="عدد الأيام" value={days} onChange={event => setDays(Number(event.target.value))} className="rounded-lg border border-gray-200 px-2 py-1.5">
          {[40, 60, 90, 180].map(value => <option key={value} value={value}>أكتر من {value} يوم</option>)}
        </select>
        <select aria-label="مسئول التحصيل" value={officerFilter} onChange={event => setOfficerFilter(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-1.5">
          <option value="">كل مسئولي التحصيل</option>
          <option value="__none__">من غير مسئول</option>
          {officers.map(officer => <option key={officer.id} value={officer.id}>{officer.name}</option>)}
        </select>
        <span className="mr-auto" />
        <span className="text-gray-500">المحددين: {picked.size.toLocaleString('ar-EG-u-nu-latn')}</span>
        <select aria-label="انقل إلى" value={target} onChange={event => setTarget(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-1.5">
          <option value="">انقل إلى…</option>
          {officers.map(officer => <option key={officer.id} value={officer.id}>{officer.name}</option>)}
        </select>
        <button type="button" disabled={busy || !target || !picked.size} onClick={() => void move()}
          className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white disabled:opacity-40">
          <ArrowLeftRight size={13} /> {busy ? 'جاري النقل…' : 'نقل المحددين'}
        </button>
      </div>
      <div className="max-h-[520px] overflow-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="sticky top-0 z-10 bg-gray-50 text-right text-xs text-gray-500 shadow-[0_1px_0_#e5e7eb]">
            <tr>
              <th className="py-2"><input type="checkbox" aria-label="تحديد الكل" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map(row => row.id)))} /></th>
              <th>العميل</th><th>الفرع</th><th>الموبايل</th><th>مسئول التحصيل</th><th>عليه</th><th>آخر دفعة</th><th>من كام يوم</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {shown.slice(0, limit).map(row => (
              <tr key={row.id} className={picked.has(row.id) ? 'bg-indigo-50/50' : ''}>
                <td className="py-2"><input type="checkbox" aria-label={`تحديد ${row.name}`} checked={picked.has(row.id)} onChange={() => toggle(row.id)} /></td>
                <td><a href={`/client/${row.id}`} className="font-bold text-gray-800 hover:underline">{nameShown(row.name)}</a>{row.code && <span className="mr-1 text-[10px] text-gray-400">{row.code}</span>}</td>
                <td className="text-xs text-gray-600">{BRANCH_AR[row.branch] || row.branch}</td>
                <td dir="ltr" className="text-right text-xs text-gray-500">{row.phone ? phoneShown(row.phone) : '—'}</td>
                <td className={row.officerName ? 'text-gray-700' : 'text-amber-700'}>{row.officerName || 'من غير مسئول'}</td>
                <td className="font-bold tabular-nums text-rose-700">
                  {row.outstanding.toLocaleString('ar-EG-u-nu-latn')} ج
                  {row.unconverted && Object.entries(row.unconverted).map(([currency, amount]) => <span key={currency} className="block text-[10px] text-gray-500">{Number(amount).toLocaleString('ar-EG-u-nu-latn')} {currency}</span>)}
                </td>
                <td className="text-xs text-gray-600" dir="ltr">{row.lastPaid || 'ولا دفعة'}</td>
                <td className="tabular-nums text-gray-600">{row.sinceDays?.toLocaleString('ar-EG-u-nu-latn') ?? '—'}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-gray-400">مفيش عملاء متأخرين</td></tr>}
          </tbody>
        </table>
        {shown.length > limit && (
          <button type="button" onClick={() => setLimit(value => value + PAGE)} className="mt-2 w-full rounded-lg bg-gray-50 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100">
            اعرض {Math.min(PAGE, shown.length - limit).toLocaleString('ar-EG-u-nu-latn')} كمان (باقي {(shown.length - limit).toLocaleString('ar-EG-u-nu-latn')})
          </button>
        )}
      </div>
    </div>
  );
}
