import { useEffect, useMemo, useState } from 'react';
import { ArrowDown01, Download, Search, X } from 'lucide-react';
import { cairoDateOnly, cairoDaysAgo } from '../../../../../shared/cairoDate';
import { ReceiptGapsReport } from '../daqqi/ReceiptGapsAlert';
import { RegisterTable } from './registers/RegisterTable';
import { CorrectableRegisterTable } from './registers/CorrectableRegisterTable';
import { RegisterTotals } from './registers/RegisterTotals';
import { filtersActive as anyFilter, registerQuery } from './registers/registerModel';
import { usePaymentsRegister, type RegisterData } from './registers/usePaymentsRegister';

/**
 * The payments register (GET /admin/finance/payments-register): every payment
 * with its running number, the service by name, its channel with duplicate
 * spellings merged, who recorded it and the client — filtered and paged by the
 * server, so it does not depend on which client histories the browser loaded.
 * `useRegister` is the data hook; a test hands in one that answers with known rows.
 */
export function PaymentsRegister({ branch, initialMethod, initialFrom, initialTo, useRegister = usePaymentsRegister, notify }: {
  branch?: string; initialMethod?: string; initialFrom?: string; initialTo?: string; useRegister?: (query: string) => RegisterData;
  /** With it, every operation has «تعديل» and «مسح» (registers/CorrectableRegisterTable.tsx). */
  notify?: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState(initialFrom || '');
  const [to, setTo] = useState(initialTo || '');
  const [channel, setChannel] = useState('');
  const [method, setMethod] = useState(initialMethod || '');
  const [type, setType] = useState('');
  const [staff, setStaff] = useState('');
  const [status, setStatus] = useState('paid');
  const [byNumber, setByNumber] = useState(false);

  useEffect(() => { setMethod(initialMethod || ''); if (initialMethod) setChannel(''); }, [initialMethod]);
  // a box opened from «الخزائن» arrives with its month
  useEffect(() => { if (initialFrom !== undefined) setFrom(initialFrom); if (initialTo !== undefined) setTo(initialTo); }, [initialFrom, initialTo]);
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const query = useMemo(() => registerQuery({ search, from, to, channel, method, type, staff, status, branch, byNumber }), [search, from, to, channel, method, type, staff, status, branch, byNumber]);
  const { data, loading, error, page, setPage, exporting, exportCsv, reload } = useRegister(query);

  const quick = (days: number | 'month') => {
    const today = cairoDateOnly();
    setTo(today);
    setFrom(days === 'month' ? `${today.slice(0, 8)}01` : cairoDaysAgo(days));
  };
  const filtersActive = anyFilter({ search: q, from, to, channel, method, type, staff, status });
  const clear = () => { setQ(''); setFrom(''); setTo(''); setChannel(''); setMethod(''); setType(''); setStaff(''); setStatus('paid'); };

  const select = 'border border-gray-200 rounded-xl px-2 py-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-primary-400 max-w-[190px]';
  return (
    <div className="space-y-4">
      <RegisterTotals data={data} active={filtersActive} />

      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={13} className="absolute top-1/2 -translate-y-1/2 right-3 text-gray-400 pointer-events-none" />
            <input value={q} onChange={e => setQ(e.target.value)}
              placeholder="اسم العميل، الكود، الموبايل، رقم العملية (#123)، رقم التحويل، الكورس..."
              className="w-full border border-gray-200 rounded-xl pr-8 pl-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary-400" />
          </div>
          <label className="text-xs text-gray-500">من</label>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={select} />
          <label className="text-xs text-gray-500">إلى</label>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className={select} />
          {[['اليوم', 0], ['آخر 7 أيام', 7], ['الشهر', 'month']].map(([label, days]) => (
            <button key={String(label)} type="button" onClick={() => quick(days as number | 'month')}
              className="text-xs px-3 py-2 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 font-bold text-gray-600">{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <select value={channel || (method ? '__method__' : '')} onChange={e => { setChannel(e.target.value === '__method__' ? '' : e.target.value); setMethod(''); }} className={select}>
            <option value="">كل القنوات</option>
            {method && !channel && <option value="__method__">{method}</option>}
            {data?.facets.channels.map(c => <option key={c.channel} value={c.channel}>{c.channel} ({c.count})</option>)}
          </select>
          <select value={type} onChange={e => setType(e.target.value)} className={select}>
            <option value="">كل الأنواع</option>
            {data?.facets.types.map(t => <option key={t.type} value={t.type}>{t.label} ({t.count})</option>)}
          </select>
          <select value={staff} onChange={e => setStaff(e.target.value)} className={select}>
            <option value="">كل القائمين بالعملية</option>
            {data?.facets.staff.map(s => <option key={s.id} value={s.id}>{s.name} ({s.count})</option>)}
          </select>
          <select value={status} onChange={e => setStatus(e.target.value)} className={select}>
            <option value="paid">مؤكدة</option>
            <option value="pending">قيد المراجعة</option>
            <option value="refunded">مستردة</option>
            <option value="failed">فاشلة</option>
            <option value="all">كل الحالات</option>
          </select>
          <span className="flex-1" />
          {filtersActive && (
            <button type="button" onClick={clear} className="flex items-center gap-1 text-xs bg-red-50 text-red-600 border border-red-200 rounded-xl px-3 py-2 font-bold hover:bg-red-100">
              <X size={11} /> مسح الفلاتر
            </button>
          )}
          <button type="button" onClick={() => setByNumber(value => !value)} aria-pressed={byNumber}
            className={`flex items-center gap-1 text-xs border rounded-xl px-3 py-2 font-bold ${byNumber ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'}`}>
            <ArrowDown01 size={11} /> {byNumber ? 'مرتّبة بأرقام العمليات' : 'ترتيب أرقام العمليات + الناقص'}
          </button>
          <button type="button" onClick={() => void exportCsv()} disabled={exporting || !data?.total}
            className="flex items-center gap-1 text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl px-3 py-2 font-bold hover:bg-emerald-100 disabled:opacity-50">
            <Download size={11} /> {exporting ? 'جارٍ التصدير…' : 'تصدير CSV'}
          </button>
        </div>
      </div>

      {byNumber && <ReceiptGapsReport branch={branch ? branch.toUpperCase() : undefined} />}

      {notify && reload
        ? <CorrectableRegisterTable data={data} error={error} loading={loading} page={page} onPage={setPage} notify={notify} onChanged={reload} />
        : <RegisterTable data={data} error={error} loading={loading} page={page} onPage={setPage} />}
    </div>
  );
}
