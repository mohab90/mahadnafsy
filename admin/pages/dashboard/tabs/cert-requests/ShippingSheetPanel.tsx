// «شركة الشحن»: the sheet of certificates sent to the shipping company — client, phone, the English name on the certificate, the course, the address, the governorate, the day it
// was sent and the state — filtered by state, governorate and day, exported for the company (Excel or CSV, the whole match), and each one marked delivered from here.
import { useCallback, useEffect, useState } from 'react';
import { useRememberedPage } from '../../../../lib/rememberedState';
import { Download, Loader2, PackageCheck } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { exportToExcel, type ExportColumn } from '../../../../lib/exportUtils';
import { cairoDay, cairoDateOnly } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { exportCSV } from '../financial/financialExports';
import { EGYPT_GOVERNORATES } from '../../../../constants/egyptGovernorates';
import Pager from '../management/Pager';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** kind: which desk the row is from — an additional certificate (request) or the institute's own (25 Nov 2026). */
type SheetRow = { id: string; kind?: 'request' | 'institute' | 'extra'; state: string; clientName: string; phone: string; englishName: string; course: string; address: string; governorate: string; shippedAt: string | null; deliveredAt: string | null };
type Sheet = { rows: SheetRow[]; total: number; page: number; pages: number; counts: Record<string, number> };

const STATE_LABEL: Record<string, string> = { shipped: 'في الشحن', delivered: 'تم التسليم', returned: 'مرتجع' };
const STATE_BADGE: Record<string, string> = { shipped: 'bg-cyan-100 text-cyan-700', delivered: 'bg-emerald-100 text-emerald-800', returned: 'bg-rose-100 text-rose-700' };
const COLUMNS: ExportColumn[] = [
  { header: 'اسم العميل', key: 'clientName', width: 26 }, { header: 'التليفون', key: 'phone', width: 16 }, { header: 'الاسم بالإنجليزي على الشهادة', key: 'englishName', width: 28 },
  { header: 'الكورس', key: 'course', width: 26 }, { header: 'العنوان', key: 'address', width: 44 }, { header: 'المحافظة', key: 'governorate', width: 16 },
  { header: 'تاريخ الإرسال للشحن', key: 'shippedAt', width: 16 }, { header: 'الحالة', key: 'state', width: 14 },
];
const exportRow = (row: SheetRow) => ({ ...row, shippedAt: row.shippedAt || '', state: STATE_LABEL[row.state] || row.state });
const select = 'rounded-lg border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary-400';

export default function ShippingSheetPanel({ notify }: { notify: NotifyFn }) {
  const [state, setState] = useState('shipped');
  const [governorate, setGovernorate] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Remembered with the filters it was turned under (lib/rememberedState.ts): a new filter starts from page 1, a save or coming back does not.
  const [page, setPage] = useRememberedPage('shipping.page', JSON.stringify([state, governorate, from, to]), 1);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');

  const query = useCallback((extra: Record<string, string> = {}) => {
    const params: Record<string, string> = { state, ...extra };
    if (governorate) params.governorate = governorate;
    if (from) params.from = from;
    if (to) params.to = to;
    return params;
  }, [state, governorate, from, to]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setSheet(await mysqlAdmin.getShippingSheet(query({ page: String(page) })) as unknown as Sheet); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل شيت الشحن'); }
    finally { setLoading(false); }
  }, [query, page, notify]);
  useEffect(() => { void load(); }, [load]);

  const whole = async () => ((await mysqlAdmin.getShippingSheet(query({ all: '1' })) as unknown as Sheet).rows);
  const downloadExcel = async () => {
    const rows = await whole();
    if (!rows.length) { notify('error', 'مفيش شحنات للتنزيل.'); return; }
    await exportToExcel(rows.map(exportRow), COLUMNS, { filename: `shipping-${cairoDateOnly()}`, title: 'شركة الشحن' });
  };
  const downloadCsv = async () => {
    const rows = await whole();
    if (!rows.length) { notify('error', 'مفيش شحنات للتنزيل.'); return; }
    exportCSV(`shipping-${cairoDateOnly()}.csv`, rows.map(row => COLUMNS.map(column => String((exportRow(row) as Record<string, unknown>)[column.key] ?? ''))), COLUMNS.map(column => column.header));
  };
  const markDelivered = async (row: SheetRow) => {
    if (!await confirmDialog(`تأكيد إن «${row.clientName}» استلم؟`)) return;
    setBusyId(row.id);
    try {
      if (row.kind === 'institute') await mysqlAdmin.adminPatch(`/admin/institute-certificates/${encodeURIComponent(row.id)}/status`, { status: 'DELIVERED' });
      else if (row.kind === 'extra') await mysqlAdmin.adminPatch(`/admin/extra-requests/${encodeURIComponent(row.id)}/stage`, { stage: 'DELIVERED' });
      else await mysqlAdmin.updateCertificateRequest(row.id, 'delivered');
      notify('success', `${row.clientName}: تم التسليم`);
      await load();
    }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تسجيل التسليم'); }
    finally { setBusyId(''); }
  };

  return (
    <div className="space-y-3" data-testid="shipping-sheet">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-gray-900">شركة الشحن</h3>
        <div className="flex gap-2">
          <button type="button" onClick={() => void downloadExcel()} className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"><Download size={12} /> Excel</button>
          <button type="button" onClick={() => void downloadCsv()} className="flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50"><Download size={12} /> CSV</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="الحالة" className={select} value={state} onChange={event => setState(event.target.value)}>
          <option value="shipped">في الشحن ({sheet?.counts.shipped ?? 0})</option>
          <option value="delivered">تم التسليم ({sheet?.counts.delivered ?? 0})</option>
          <option value="returned">مرتجع ({sheet?.counts.returned ?? 0})</option>
          <option value="all">الكل</option>
        </select>
        <select aria-label="المحافظة" className={select} value={governorate} onChange={event => setGovernorate(event.target.value)}>
          <option value="">كل المحافظات</option>
          {EGYPT_GOVERNORATES.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <label className="flex items-center gap-1 text-xs text-gray-500">من <input type="date" className={select} value={from} onChange={event => setFrom(event.target.value)} /></label>
        <label className="flex items-center gap-1 text-xs text-gray-500">إلى <input type="date" className={select} value={to} onChange={event => setTo(event.target.value)} /></label>
        <span className="text-xs text-gray-500">{(sheet?.total ?? 0).toLocaleString('ar-EG-u-nu-latn')} شحنة</span>
      </div>
      {loading && !sheet ? <div className="py-12 text-center text-gray-400"><Loader2 className="mx-auto animate-spin" size={20} /></div> : (
        <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full min-w-[820px] text-xs">
            <thead><tr className="bg-gray-50 text-right font-bold text-gray-500">
              <th className="px-3 py-2">العميل</th><th className="px-3 py-2">التليفون</th><th className="px-3 py-2">الاسم بالإنجليزي</th><th className="px-3 py-2">الكورس</th>
              <th className="px-3 py-2">العنوان</th><th className="px-3 py-2">المحافظة</th><th className="px-3 py-2">تاريخ الإرسال</th><th className="px-3 py-2">الحالة</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody className="divide-y divide-gray-100">
              {sheet?.rows.map(row => (
                <tr key={row.id} className="hover:bg-gray-50">
                  <td className="px-3 py-2 font-bold text-gray-900">{row.clientName || '—'}</td>
                  <td className="px-3 py-2" dir="ltr">{row.phone || '—'}</td>
                  <td className="px-3 py-2" dir="ltr">{row.englishName || '—'}</td>
                  <td className="px-3 py-2 max-w-[180px] truncate" title={row.course}>{row.kind === 'institute' && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800">شهادة معهد</span>}{row.kind === 'extra' && <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">طلب إضافي</span>}{row.course || '—'}</td>
                  <td className="px-3 py-2 max-w-[260px]">{row.address || <span className="text-amber-600">ناقص العنوان</span>}</td>
                  <td className="px-3 py-2">{row.governorate || '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{row.shippedAt ? cairoDay(row.shippedAt) : '—'}</td>
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 font-bold ${STATE_BADGE[row.state] || ''}`}>{STATE_LABEL[row.state] || row.state}</span></td>
                  <td className="px-3 py-2">
                    {row.state === 'shipped' && (
                      <button type="button" disabled={busyId === row.id} onClick={() => void markDelivered(row)} data-testid="mark-delivered"
                        className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-40"><PackageCheck size={12} /> تم التسليم</button>
                    )}
                  </td>
                </tr>
              ))}
              {sheet && sheet.rows.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-gray-400">مفيش شحنات مطابقة</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {sheet && <Pager page={sheet.page} pages={sheet.pages} total={sheet.total} onPage={setPage} />}
    </div>
  );
}
