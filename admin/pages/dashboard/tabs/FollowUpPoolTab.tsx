import { useCallback, useEffect, useMemo, useState } from 'react';
import { Database, RefreshCw, Search } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import type { NotifyFn } from '../../../types';
import { cairoDateOnly } from '../../../../shared/cairoDate';

/**
 * «داتا متابعة»: the leads and clients an employee who left handed back (api/lib/followUpPool.js). Nobody holds them; the sales manager picks rows, picks one
 * person or several, and distributes them — one person gets them all, several take turns.
 */
type PoolRow = { type: 'lead' | 'client'; id: string; name: string | null; phone: string | null; state: string | null; since: string | null; fromName: string | null };
type Person = { id: string; name: string };
type PoolReply = { counts: { leads: number; clients: number }; rows: PoolRow[]; people: Person[] };

const PAGE = 50;
const keyOf = (row: PoolRow) => `${row.type}:${row.id}`;

export default function FollowUpPoolTab({ notify }: { notify: NotifyFn }) {
  const [data, setData] = useState<PoolReply | null>(null);
  const [kind, setKind] = useState<'all' | 'leads' | 'clients'>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const query = `kind=${kind}&limit=${PAGE}&offset=${offset}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`;
      setData(await mysqlAdmin.adminGet<PoolReply>(`/admin/follow-up-pool?${query}`));
    } catch { notify('error', 'تعذر تحميل داتا المتابعة'); }
  }, [kind, offset, search, notify]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 250); return () => window.clearTimeout(timer); }, [load]);

  const rows = data?.rows || [];
  const allPicked = rows.length > 0 && rows.every(row => picked.has(keyOf(row)));
  const toggle = (row: PoolRow) => setPicked(current => { const next = new Set(current); if (next.has(keyOf(row))) next.delete(keyOf(row)); else next.add(keyOf(row)); return next; });
  const togglePerson = (id: string) => setPeople(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const total = (data?.counts.leads || 0) + (data?.counts.clients || 0);
  const shown = useMemo(() => (kind === 'leads' ? data?.counts.leads : kind === 'clients' ? data?.counts.clients : total) || 0, [kind, data, total]);

  const distribute = async () => {
    if (!picked.size || !people.size) { notify('error', 'اختار الداتا وموظف أو أكتر'); return; }
    setBusy(true);
    try {
      const items = [...picked].map(key => { const [type, ...rest] = key.split(':'); return { type, id: rest.join(':') }; });
      const result = await mysqlAdmin.adminPost<{ leads: number; clients: number }>('/admin/follow-up-pool/distribute', { items, staffIds: [...people] });
      notify('success', `اتوزع ${result.leads} ليد و${result.clients} عميل`);
      setPicked(new Set());
      await load();
    } catch { notify('error', 'تعذر التوزيع — التوزيع لمدير المبيعات والإدارة'); }
    setBusy(false);
  };

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900"><Database size={18} className="text-gray-500" />داتا متابعة</h2>
          <p className="text-xs text-gray-500">العملاء المحتملون والعملاء اللي كانوا على موظف ساب الشغل — مفيش حد مسؤول عنهم لحد ما مدير المبيعات يوزعهم</p>
        </div>
        <button onClick={() => { void load(); }} className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:bg-gray-50" title="تحديث"><RefreshCw size={15} /></button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {([['all', `الكل (${total})`], ['leads', `عملاء محتملون (${data?.counts.leads || 0})`], ['clients', `عملاء (${data?.counts.clients || 0})`]] as const).map(([value, label]) => (
          <button key={value} onClick={() => { setKind(value); setOffset(0); }}
            className={`rounded-full px-3 py-1 text-xs font-bold ${kind === value ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600'}`}>{label}</button>
        ))}
        <label className="relative mr-auto">
          <Search size={14} className="pointer-events-none absolute right-2 top-2 text-gray-400" />
          <input value={search} onChange={event => { setSearch(event.target.value); setOffset(0); }} placeholder="اسم أو تليفون"
            className="rounded-lg border border-gray-200 py-1.5 pl-2 pr-7 text-sm" />
        </label>
      </div>

      <div className="rounded-2xl border border-gray-100 bg-white p-3">
        <p className="mb-2 text-xs font-bold text-gray-600">وزّع على ({people.size} مختار){people.size > 1 ? ' — بالدور' : ''}</p>
        <div className="flex flex-wrap gap-1.5">
          {(data?.people || []).map(person => (
            <button key={person.id} onClick={() => togglePerson(person.id)}
              className={`rounded-full border px-3 py-1 text-xs ${people.has(person.id) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-200 text-gray-700'}`}>{person.name}</button>
          ))}
        </div>
        <button onClick={() => { void distribute(); }} disabled={busy || !picked.size || !people.size}
          className="mt-3 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">توزيع {picked.size ? `(${picked.size})` : ''}</button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white">
        <table className="w-full text-right text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="w-8 px-3 py-2"><input type="checkbox" checked={allPicked} aria-label="تحديد الصفحة"
                onChange={() => setPicked(current => { const next = new Set(current); rows.forEach(row => { if (allPicked) next.delete(keyOf(row)); else next.add(keyOf(row)); }); return next; })} /></th>
              <th className="px-3 py-2">الاسم</th><th className="px-3 py-2">التليفون</th><th className="px-3 py-2">النوع</th>
              <th className="px-3 py-2">الحالة</th><th className="px-3 py-2">كان مع</th><th className="px-3 py-2">من</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={keyOf(row)} className="border-t border-gray-50">
                <td className="px-3 py-2"><input type="checkbox" checked={picked.has(keyOf(row))} onChange={() => toggle(row)} aria-label={`تحديد ${row.name || ''}`} /></td>
                <td className="px-3 py-2 font-bold text-gray-900">{row.name || '—'}</td>
                <td className="px-3 py-2" dir="ltr">{row.phone || '—'}</td>
                <td className="px-3 py-2">{row.type === 'lead' ? 'عميل محتمل' : 'عميل'}</td>
                <td className="px-3 py-2 text-gray-500">{row.state || '—'}</td>
                <td className="px-3 py-2">{row.fromName || '—'}</td>
                <td className="px-3 py-2 text-xs text-gray-500">{row.since ? cairoDateOnly(row.since) : ''}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="px-3 py-10 text-center text-gray-400">مفيش داتا متابعة دلوقتي</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-gray-500">
        <span>{shown} صف</span>
        <div className="flex gap-2">
          <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">السابق</button>
          <button disabled={offset + PAGE >= shown} onClick={() => setOffset(offset + PAGE)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">التالي</button>
        </div>
      </div>
    </div>
  );
}
