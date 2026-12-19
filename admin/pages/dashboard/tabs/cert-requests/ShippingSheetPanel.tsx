// «الشحن»: everything sent to a shipping company — additional and institute certificates, carnets, books and extras, and the rows brought from the old shipping
// sheet (Egypt and international) — client, phone, the English name on the certificate, what went, the address, the governorate, the day it was sent, the run
// (a batch: its day and the company that carried it) and the state. Filtered, exported for the company (Excel or CSV, the whole match), each one marked delivered
// or returned on its own desk from here, put in a run, and an old sheet's row tied to its client. The same panel is the external desk's «شيت شركة الشحن»: one sheet, read
// from each desk's own table (3 Dec 2026, the owner: «اي تغيير هنا يسمع في الصفحات التانيه»).
import { useCallback, useEffect, useState } from 'react';
import { useRememberedPage } from '../../../../lib/rememberedState';
import { Download, Loader2, PackageCheck, Truck, Undo2 } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { exportToExcel, type ExportColumn } from '../../../../lib/exportUtils';
import { cairoDay, cairoDateOnly } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { exportCSV } from '../financial/financialExports';
import { EGYPT_GOVERNORATES } from '../../../../constants/egyptGovernorates';
import Pager from '../management/Pager';
import LinkShipmentClient from './LinkShipmentClient';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import WaybillCell from './WaybillCell';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** kind: which desk the row is from — an additional certificate (request), the institute's own, an extra (carnet, book…) or the old shipping sheet (imported). */
type Kind = 'request' | 'institute' | 'extra' | 'imported';
type SheetRow = {
  id: string; kind?: Kind; state: string; clientName: string; phone: string; englishName: string; course: string; address: string; governorate: string;
  shippedAt: string | null; deliveredAt: string | null; subscriberId?: string | null; clientCode?: string; country?: string; batchId?: string | null; batchDay?: string | null; company?: string; waybill?: string; parcel?: string;
};
type Sheet = { rows: SheetRow[]; total: number; parcels?: number; page: number; pages: number; counts: Record<string, number>; countsByKind?: Record<string, Record<string, number>> };
// The desks' names for the split under the state (the certificates tab counts «شهادات خارجية» alone).
const KIND_NAME: Record<string, string> = { request: 'شهادات خارجية', institute: 'شهادات المعهد', extra: 'كارنيهات وكتب', imported: 'من شيت الشحن القديم' };
type Batch = { id: string; day: string; company: string; name: string; number: number | null; note: string; items: number };
/** «دفعة 3 — شحنة أول الشهر — 2026-12-05 — أرامكس»: a run by its number, its name, its day and its company. */
const batchLabel = (item: Batch) => [item.number ? `دفعة ${item.number}` : '', item.name, item.day, item.company].filter(Boolean).join(' — ');

// The words every certificates desk uses (certRequestModel STATUS_META, the institute and extras desks): «في الشحن», «العميل استلم», «مرتجع».
const STATE_LABEL: Record<string, string> = { shipped: 'في الشحن', delivered: 'العميل استلم', returned: 'مرتجع' };
const STATE_BADGE: Record<string, string> = { shipped: 'bg-cyan-100 text-cyan-700', delivered: 'bg-emerald-100 text-emerald-800', returned: 'bg-rose-100 text-rose-700' };
const KIND_LABEL: Record<Kind, [string, string]> = {
  request: ['شهادة خارجية', 'bg-indigo-100 text-indigo-800'], institute: ['شهادة معهد', 'bg-amber-100 text-amber-800'], extra: ['', 'bg-sky-100 text-sky-800'], imported: ['شيت الشحن', 'bg-violet-100 text-violet-800'],
};
// An extra names itself (كارنيه، كتاب، توثيق): its own title is its label.
const itemLabel = (row: SheetRow) => (row.kind === 'extra' ? row.course : `${KIND_LABEL[row.kind || 'request'][0]}: ${row.course || '—'}`);
// 7 Dec 2026, the owner: one client's institute and external certificates, books and carnet are one parcel — received together or returned together.
type Parcel = { key: string; rows: SheetRow[]; head: SheetRow };
const parcelsOf = (rows: SheetRow[]): Parcel[] => {
  const byKey = new Map<string, Parcel>();
  for (const row of rows) {
    const key = row.parcel || `${row.kind || 'request'}:${row.id}`;
    const parcel = byKey.get(key);
    if (parcel) parcel.rows.push(row); else byKey.set(key, { key, rows: [row], head: row });
  }
  return [...byKey.values()];
};
const distinct = (values: string[]) => [...new Set(values.filter(Boolean))];
const COLUMNS: ExportColumn[] = [
  { header: 'اسم العميل', key: 'clientName', width: 26 }, { header: 'التليفون', key: 'phone', width: 16 }, { header: 'محتوى الشحنة', key: 'content', width: 48 },
  { header: 'عدد القطع', key: 'pieces', width: 10 }, { header: 'الاسم بالإنجليزي على الشهادة', key: 'englishName', width: 28 },
  { header: 'العنوان', key: 'address', width: 44 }, { header: 'المحافظة / الدولة', key: 'governorate', width: 16 },
  { header: 'تاريخ الإرسال للشحن', key: 'shippedAt', width: 16 }, { header: 'شركة الشحن', key: 'company', width: 16 }, { header: 'رقم البوليصة', key: 'waybill', width: 18 }, { header: 'الحالة', key: 'state', width: 14 },
];
// The company gets one line per parcel: the client, everything in it, one address.
const exportParcel = ({ head, rows }: Parcel) => ({
  clientName: head.clientName, phone: head.phone, content: rows.map(itemLabel).join(' + '), pieces: rows.length,
  englishName: distinct(rows.map(row => row.englishName)).join(' / '),
  address: distinct(rows.map(row => row.address))[0] || '', governorate: head.governorate || head.country || '',
  shippedAt: distinct(rows.map(row => row.shippedAt || '')).join(' / '), company: distinct(rows.map(row => row.company || '')).join(' / '), waybill: distinct(rows.map(row => row.waybill || '')).join(' / '),
  state: distinct(rows.map(row => STATE_LABEL[row.state] || row.state)).join(' / '),
});
const select = 'rounded-lg border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary-400';
const keyOf = (row: SheetRow) => `${row.kind || 'request'}:${row.id}`;

export default function ShippingSheetPanel({ notify }: { notify: NotifyFn }) {
  const [state, setState] = useState('shipped');
  const [governorate, setGovernorate] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [batch, setBatch] = useState('');
  const [company, setCompany] = useState('');
  const [unlinked, setUnlinked] = useState(false);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  // Remembered with the filters it was turned under (lib/rememberedState.ts): a new filter starts from page 1, a save or coming back does not.
  const [page, setPage] = useRememberedPage('shipping.page', JSON.stringify([state, governorate, from, to, kind, batch, company, unlinked, q]), 1);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [companies, setCompanies] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [runDay, setRunDay] = useState(cairoDateOnly());
  const [runCompany, setRunCompany] = useState('');
  const [runName, setRunName] = useState('');
  const [intoBatch, setIntoBatch] = useState('');
  // The run picked in the filter: its day and company can be put right (the old sheet's runs came without a company).
  const chosen = batches.find(item => item.id === batch) || null;
  const [editDay, setEditDay] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editName, setEditName] = useState('');
  useEffect(() => { setEditDay(chosen?.day || ''); setEditCompany(chosen?.company || ''); setEditName(chosen?.name || ''); }, [chosen?.id, chosen?.day, chosen?.company, chosen?.name]);

  useEffect(() => { const timer = setTimeout(() => setQ(search.trim()), 350); return () => clearTimeout(timer); }, [search]);

  const query = useCallback((extra: Record<string, string> = {}) => {
    const params: Record<string, string> = { state, ...extra };
    if (governorate) params.governorate = governorate;
    if (from) params.from = from;
    if (to) params.to = to;
    if (kind) params.kind = kind;
    if (batch) params.batch = batch;
    if (company) params.company = company;
    if (unlinked) params.unlinked = '1';
    if (q) params.q = q;
    return params;
  }, [state, governorate, from, to, kind, batch, company, unlinked, q]);

  const loadBatches = useCallback(async () => {
    try {
      const answer = await mysqlAdmin.adminGet<{ batches: Batch[]; companies: string[] }>('/admin/shipment-batches');
      setBatches(answer.batches); setCompanies(answer.companies);
    } catch { /* the sheet still shows without the runs */ }
  }, []);
  const load = useCallback(async () => {
    setLoading(true);
    try { setSheet(await mysqlAdmin.getShippingSheet(query({ page: String(page) })) as unknown as Sheet); setPicked(new Set()); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل شيت الشحن'); }
    finally { setLoading(false); }
  }, [query, page, notify]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadBatches(); }, [loadBatches]);

  const whole = async () => ((await mysqlAdmin.getShippingSheet(query({ all: '1' })) as unknown as Sheet).rows);
  const downloadExcel = async () => {
    const rows = await whole();
    if (!rows.length) { notify('error', 'مفيش شحنات للتنزيل.'); return; }
    await exportToExcel(parcelsOf(rows).map(exportParcel), COLUMNS, { filename: `shipping-${cairoDateOnly()}`, title: 'الشحن' });
  };
  // «شيت الشحن» as the company's own file: one line per thing, each client's things together, the columns of the sheet the owner attached (the server builds it, lib/shipmentSheetRows.js).
  const downloadSheet = async () => {
    const answer = await mysqlAdmin.getShippingSheet(query({ all: '1', sheet: '1' })) as unknown as { columns: ExportColumn[]; lines: Record<string, unknown>[] };
    if (!answer.lines?.length) { notify('error', 'مفيش شحنات للتنزيل.'); return; }
    const name = chosen ? `shipping-batch-${chosen.number ?? ''}-${chosen.day}` : `shipping-sheet-${cairoDateOnly()}`;
    await exportToExcel(answer.lines, answer.columns, { filename: name, title: chosen ? batchLabel(chosen) : 'شيت الشحن' });
  };
  const downloadCsv = async () => {
    const rows = await whole();
    if (!rows.length) { notify('error', 'مفيش شحنات للتنزيل.'); return; }
    exportCSV(`shipping-${cairoDateOnly()}.csv`, parcelsOf(rows).map(parcel => COLUMNS.map(column => String((exportParcel(parcel) as Record<string, unknown>)[column.key] ?? ''))), COLUMNS.map(column => column.header));
  };
  // «تم التسليم» and «مرتجع» go to each thing's own desk (3 Dec 2026, the owner: «لازم في صفحه الشحن نحدد الشهاده لو مرتجع»), for the whole parcel at once.
  const setOutcome = async (parcel: Parcel, outcome: 'DELIVERED' | 'RETURNED') => {
    const word = outcome === 'DELIVERED' ? 'استلم' : 'رجعت شحنته (مرتجع)';
    const open = parcel.rows.filter(row => row.state !== outcome.toLowerCase());
    const what = open.length > 1 ? ` (${open.length} حاجات: ${open.map(itemLabel).join('، ')})` : '';
    if (!await confirmDialog(`تأكيد إن «${parcel.head.clientName}» ${word}${what}؟`)) return;
    setBusyId(parcel.key);
    let done = 0;
    try {
      for (const row of open) {
        if (row.kind === 'institute') await mysqlAdmin.adminPatch(`/admin/institute-certificates/${encodeURIComponent(row.id)}/status`, { status: outcome });
        else if (row.kind === 'extra') await mysqlAdmin.adminPatch(`/admin/extra-requests/${encodeURIComponent(row.id)}/stage`, { stage: outcome });
        else if (row.kind === 'imported') await mysqlAdmin.adminPatch(`/admin/imported-shipments/${encodeURIComponent(row.id)}`, { status: outcome });
        else await mysqlAdmin.updateCertificateRequest(row.id, outcome.toLowerCase());
        done += 1;
      }
      notify('success', `${parcel.head.clientName}: ${STATE_LABEL[outcome.toLowerCase()]}${done > 1 ? ` (${done})` : ''}`);
    }
    catch (error) { notify('error', `${done ? `اتحفظ ${done} من ${open.length}، والباقي: ` : ''}${error instanceof Error ? error.message : 'تعذر حفظ الحالة'}`); }
    finally { setBusyId(''); await load(); }
  };

  const pickedItems = () => (sheet?.rows || []).filter(row => picked.has(keyOf(row))).map(row => ({ kind: row.kind || 'request', id: row.id }));
  const parcels = parcelsOf(sheet?.rows || []);
  const parcelPicked = (parcel: Parcel) => parcel.rows.every(row => picked.has(keyOf(row)));
  const toggle = (parcel: Parcel) => setPicked(old => {
    const next = new Set(old);
    const on = !parcel.rows.every(row => next.has(keyOf(row)));
    for (const row of parcel.rows) { if (on) next.add(keyOf(row)); else next.delete(keyOf(row)); }
    return next;
  });
  const allPicked = !!sheet?.rows.length && sheet.rows.every(row => picked.has(keyOf(row)));
  const pickAll = () => setPicked(allPicked ? new Set() : new Set((sheet?.rows || []).map(keyOf)));
  const runAction = async (work: () => Promise<string>) => {
    setBusyId('batch');
    try { notify('success', await work()); await Promise.all([load(), loadBatches()]); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر حفظ الدفعة'); }
    finally { setBusyId(''); }
  };
  const newRun = () => runAction(async () => {
    const made = await mysqlAdmin.adminPost<{ added: number; number: number }>('/admin/shipment-batches', { day: runDay, company: runCompany.trim(), name: runName.trim(), items: pickedItems() });
    return `دفعة ${made.number} — ${runDay} — ${runCompany.trim()}: ${made.added} شحنة`;
  });
  const saveRun = () => runAction(async () => {
    await mysqlAdmin.adminPatch(`/admin/shipment-batches/${encodeURIComponent(batch)}`, { day: editDay, company: editCompany.trim(), name: editName.trim(), note: chosen?.note || '' });
    return 'الدفعة اتعدلت';
  });
  const addToRun = () => runAction(async () => {
    const done = await mysqlAdmin.adminPost<{ added: number }>(`/admin/shipment-batches/${encodeURIComponent(intoBatch)}/items`, { items: pickedItems() });
    return `اتضاف ${done.added} للدفعة`;
  });
  const outOfRun = () => runAction(async () => {
    const rows = (sheet?.rows || []).filter(row => picked.has(keyOf(row)) && row.batchId);
    for (const id of new Set(rows.map(row => row.batchId as string))) {
      await mysqlAdmin.adminPost(`/admin/shipment-batches/${encodeURIComponent(id)}/items`, { remove: true, items: rows.filter(row => row.batchId === id).map(row => ({ kind: row.kind || 'request', id: row.id })) });
    }
    return `اتشال ${rows.length} من الدفعات`;
  });

  return (
    <div className="space-y-3" data-testid="shipping-sheet">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-bold text-gray-900"><Truck size={16} className="text-cyan-600" /> الشحن</h3>
        <div className="flex gap-2">
          <button type="button" data-testid="shipping-sheet-export" onClick={() => void downloadSheet()} className="flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-bold text-cyan-800 hover:bg-cyan-100"><Download size={12} /> شيت الشحن (بشكل الملف)</button>
          <button type="button" onClick={() => void downloadExcel()} className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"><Download size={12} /> Excel</button>
          <button type="button" onClick={() => void downloadCsv()} className="flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50"><Download size={12} /> CSV</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="الحالة" className={select} value={state} onChange={event => setState(event.target.value)}>
          <option value="shipped">في الشحن ({sheet?.counts.shipped ?? 0})</option>
          <option value="delivered">العميل استلم ({sheet?.counts.delivered ?? 0})</option>
          <option value="returned">مرتجع ({sheet?.counts.returned ?? 0})</option>
          <option value="all">الكل</option>
        </select>
        <select aria-label="النوع" className={select} value={kind} onChange={event => setKind(event.target.value)}>
          <option value="">كل الأنواع</option>
          <option value="request">شهادات خارجية</option>
          <option value="institute">شهادات المعهد</option>
          <option value="extra">كارنيهات وكتب وطلبات إضافية</option>
          <option value="imported">من شيت الشحن</option>
          <option value="international">شحن دولي</option>
        </select>
        <select aria-label="الدفعة" className={select} value={batch} onChange={event => setBatch(event.target.value)}>
          <option value="">كل الدفعات</option>
          <option value="none">مش في دفعة</option>
          {batches.map(item => <option key={item.id} value={item.id}>{batchLabel(item)} ({item.items})</option>)}
        </select>
        <select aria-label="شركة الشحن" className={select} value={company} onChange={event => setCompany(event.target.value)}>
          <option value="">كل شركات الشحن</option>
          {companies.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <select aria-label="المحافظة" className={select} value={governorate} onChange={event => setGovernorate(event.target.value)}>
          <option value="">كل المحافظات</option>
          {EGYPT_GOVERNORATES.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <label className="flex items-center gap-1 text-xs text-gray-500">من <input type="date" className={select} value={from} onChange={event => setFrom(event.target.value)} /></label>
        <label className="flex items-center gap-1 text-xs text-gray-500">إلى <input type="date" className={select} value={to} onChange={event => setTo(event.target.value)} /></label>
        <input autoComplete="off" type="search" aria-label="بحث" placeholder="اسم، موبايل، كود، عنوان" className={`${select} w-44`} value={search} onChange={event => setSearch(event.target.value)} />
        <label className="flex items-center gap-1 text-xs text-gray-600"><input type="checkbox" checked={unlinked} onChange={event => setUnlinked(event.target.checked)} /> مش مربوطة بعميل</label>
        <span className="text-xs text-gray-500">{(sheet?.parcels ?? sheet?.total ?? 0).toLocaleString('ar-EG-u-nu-latn')} شحنة لعميل · {(sheet?.total ?? 0).toLocaleString('ar-EG-u-nu-latn')} قطعة</span>
      </div>
      {state !== 'all' && sheet?.countsByKind?.[state] && (
        <p className="text-[11px] text-gray-500" data-testid="shipping-kind-split">
          {STATE_LABEL[state]} {(sheet.counts[state] ?? 0).toLocaleString('ar-EG-u-nu-latn')} ={' '}
          {Object.entries(sheet.countsByKind[state]).map(([name, n]) => `${KIND_NAME[name] || name} ${n.toLocaleString('ar-EG-u-nu-latn')}`).join(' + ')}
          <span className="text-gray-400"> — تاب «الشهادات الخارجية» بيعدّ الشهادات الخارجية بس</span>
        </p>
      )}
      {chosen && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 p-2 text-xs" data-testid="shipping-run-edit">
          <span className="font-bold text-gray-700">{chosen.number ? `دفعة ${chosen.number}` : 'الدفعة'} ({chosen.items} شحنة):</span>
          <input placeholder="اسم الدفعة (اختياري)" aria-label="اسم الدفعة" className={`${select} w-36`} value={editName} onChange={event => setEditName(event.target.value)} />
          <input type="date" className={select} value={editDay} max={cairoDateOnly()} onChange={event => setEditDay(event.target.value)} />
          <input list="shipping-companies" placeholder="شركة الشحن" className={`${select} w-36`} value={editCompany} onChange={event => setEditCompany(event.target.value)} />
          <button type="button" disabled={busyId === 'batch' || !editCompany.trim() || !editDay} onClick={() => void saveRun()}
            className="rounded-lg bg-gray-700 px-2.5 py-1 font-bold text-white hover:bg-gray-800 disabled:opacity-40">احفظ</button>
        </div>
      )}
      {picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-cyan-200 bg-cyan-50 p-2 text-xs" data-testid="shipping-run-bar">
          <span className="font-bold text-cyan-900">{picked.size} مختارة:</span>
          <label className="flex items-center gap-1">دفعة جديدة يوم <input type="date" className={select} value={runDay} max={cairoDateOnly()} onChange={event => setRunDay(event.target.value)} /></label>
          <input list="shipping-companies" placeholder="شركة الشحن" className={`${select} w-32`} value={runCompany} onChange={event => setRunCompany(event.target.value)} />
          <input placeholder="اسم الدفعة (اختياري)" aria-label="اسم الدفعة الجديدة" className={`${select} w-36`} value={runName} onChange={event => setRunName(event.target.value)} />
          <datalist id="shipping-companies">{companies.map(name => <option key={name} value={name} />)}</datalist>
          <button type="button" disabled={busyId === 'batch' || !runCompany.trim() || !runDay} onClick={() => void newRun()}
            className="rounded-lg bg-cyan-600 px-2.5 py-1 font-bold text-white hover:bg-cyan-700 disabled:opacity-40">اعمل الدفعة</button>
          <span className="text-gray-400">أو</span>
          <select aria-label="دفعة موجودة" className={select} value={intoBatch} onChange={event => setIntoBatch(event.target.value)}>
            <option value="">ضيف لدفعة موجودة…</option>
            {batches.map(item => <option key={item.id} value={item.id}>{batchLabel(item)}</option>)}
          </select>
          <button type="button" disabled={busyId === 'batch' || !intoBatch} onClick={() => void addToRun()}
            className="rounded-lg border border-cyan-300 bg-white px-2.5 py-1 font-bold text-cyan-800 hover:bg-cyan-100 disabled:opacity-40">ضيف</button>
          <button type="button" disabled={busyId === 'batch'} onClick={() => void outOfRun()}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1 font-bold text-gray-600 hover:bg-gray-100 disabled:opacity-40">شيل من الدفعة</button>
        </div>
      )}
      {loading && !sheet ? <div className="py-12 text-center text-gray-400"><Loader2 className="mx-auto animate-spin" size={20} /></div> : (
        <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full min-w-[980px] text-xs">
            <thead><tr className="bg-gray-50 text-right font-bold text-gray-500">
              <th className="px-2 py-2"><input type="checkbox" aria-label="اختار الكل" checked={allPicked} onChange={pickAll} /></th>
              <th className="px-3 py-2">العميل</th><th className="px-3 py-2">محتوى الشحنة</th>
              <th className="px-3 py-2">العنوان</th><th className="px-3 py-2">المحافظة</th><th className="px-3 py-2">تاريخ الإرسال</th><th className="px-3 py-2">الدفعة</th><th className="px-3 py-2">الحالة</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody className="divide-y divide-gray-200">
              {parcels.map(parcel => {
                const { head, rows } = parcel;
                const states = distinct(rows.map(row => row.state));
                const runs = distinct(rows.map(row => (row.batchId ? `${row.batchDay ? cairoDay(row.batchDay) : ''} ${row.company || ''}`.trim() : '')));
                const addresses = distinct(rows.map(row => row.address));
                const unlinked = rows.filter(row => row.kind === 'imported' && !row.subscriberId);
                return (
                  <tr key={parcel.key} className="align-top hover:bg-gray-50" data-testid="shipping-parcel">
                    <td className="px-2 py-2"><input type="checkbox" aria-label={`اختار ${head.clientName}`} checked={parcelPicked(parcel)} onChange={() => toggle(parcel)} /></td>
                    <td className="px-3 py-2">
                      <p className="font-bold text-gray-900">{head.clientName || '—'}{head.clientCode && <span className="mr-1 font-normal text-gray-400">{head.clientCode}</span>}</p>
                      <p className="text-gray-500" dir="ltr">{phoneShown(head.phone) || '—'}</p>
                    </td>
                    <td className="px-3 py-2 min-w-[240px]">
                      {rows.length > 1 && <p className="mb-1 text-[11px] font-bold text-cyan-800">{rows.length} قطع في شحنة واحدة</p>}
                      <ul className="space-y-1">
                        {rows.map(row => {
                          const [kindLabel, kindBadge] = KIND_LABEL[row.kind || 'request'];
                          return (
                            <li key={keyOf(row)} className="flex flex-wrap items-center gap-1">
                              <span className={`rounded px-1 text-[10px] font-bold ${kindBadge}`}>{kindLabel || row.course || 'طلب إضافي'}</span>
                              {row.kind !== 'extra' && <span className="max-w-[200px] truncate" title={row.course}>{row.course || '—'}</span>}
                              {row.englishName && <span className="text-gray-400" dir="ltr">{row.englishName}</span>}
                              {states.length > 1 && <span className={`rounded-full px-1.5 text-[10px] font-bold ${STATE_BADGE[row.state] || ''}`}>{STATE_LABEL[row.state] || row.state}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    </td>
                    <td className="px-3 py-2 max-w-[260px]">
                      {addresses.length ? addresses.map(address => <p key={address}>{address}</p>) : <span className="text-amber-600">ناقص العنوان</span>}
                      {addresses.length > 1 && <p className="text-[10px] font-bold text-amber-700">العناوين مختلفة: راجعها قبل الشحن</p>}
                    </td>
                    <td className="px-3 py-2">{head.governorate || (head.country ? <span className="rounded bg-indigo-50 px-1 font-bold text-indigo-700">{head.country}</span> : '—')}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{distinct(rows.map(row => (row.shippedAt ? cairoDay(row.shippedAt) : ''))).join(' / ') || '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {runs.length ? runs.map(run => <p key={run} className="font-bold text-cyan-800">{run}</p>) : <span className="text-gray-300">—</span>}
                      {/* One waybill for the parcel's things in its run. */}
                      {rows[0]?.batchId && <WaybillCell batchId={rows[0].batchId} waybill={rows.find(row => row.waybill)?.waybill || ''}
                        items={rows.filter(row => row.batchId === rows[0].batchId).map(row => ({ kind: row.kind || 'request', id: row.id }))}
                        onSaved={text => { notify('success', text); void load(); }} onError={text => notify('error', text)} />}
                    </td>
                    <td className="px-3 py-2">{states.map(state => <span key={state} className={`ml-1 rounded-full px-2 py-0.5 font-bold ${STATE_BADGE[state] || ''}`}>{STATE_LABEL[state] || state}</span>)}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-start gap-1">
                        {unlinked.map(row => (
                          <LinkShipmentClient key={row.id} shipmentId={row.id} guess={row.phone || row.clientName} onLinked={() => { notify('success', 'اتربطت بالعميل'); void load(); }} onError={text => notify('error', text)} />
                        ))}
                        {rows.some(row => row.state === 'shipped') && (
                          <button type="button" disabled={busyId === parcel.key} onClick={() => void setOutcome(parcel, 'DELIVERED')} data-testid="mark-delivered"
                            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-40"><PackageCheck size={12} /> {rows.length > 1 ? 'استلم الكل' : 'تم التسليم'}</button>
                        )}
                        {rows.some(row => row.state !== 'returned') && (
                          <button type="button" disabled={busyId === parcel.key} onClick={() => void setOutcome(parcel, 'RETURNED')} data-testid="mark-returned"
                            className="flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40"><Undo2 size={12} /> {rows.length > 1 ? 'مرتجع الكل' : 'مرتجع'}</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {sheet && sheet.rows.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-gray-400">مفيش شحنات مطابقة</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {sheet && <Pager page={sheet.page} pages={sheet.pages} total={sheet.parcels ?? sheet.total} onPage={setPage} />}
    </div>
  );
}
