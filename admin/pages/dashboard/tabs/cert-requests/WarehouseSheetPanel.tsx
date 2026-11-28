// «شهادات المخزن» (28 Nov 2026, the owner): the warehouse sheet — «دولي 26» and «محلي 26» — with a toggle «دولي فقط / محلي فقط / الاتنين», and every certificate tied to the
// client it belongs to (by the number first, then the name) or flagged: «أكتر من عميل» (with who they are), «ليد بس» (only a lead has that number), «مش لاقيين العميل».
// The rows come from tools/import-warehouse-certificates.cjs; this screen reads them (api/routes/warehouse-certificates.js).
import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw, Search } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { exportToExcel, type ExportColumn } from '../../../../lib/exportUtils';
import { cairoDateOnly, cairoDay } from '../../../../../shared/cairoDate';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import Pager from '../management/Pager';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type Person = { id: string; name: string; clientCode: string; phone: string; branch?: string };
export type WarehouseRow = {
  id: string; sheet: 'INTERNATIONAL' | 'LOCAL'; sheetRow: number; entryDate: string | null; clientName: string; course: string; certificateType: string; phone: string;
  address: string; notes: string; match: Match; matchBy: 'PHONE' | 'NAME' | 'PHONE_AND_NAME' | null; client: Person | null; lead: { id: string; name: string } | null; candidates: Person[];
};
type Match = 'MATCHED' | 'AMBIGUOUS' | 'LEAD_ONLY' | 'UNMATCHED';
type Sheet = { rows: WarehouseRow[]; total: number; page: number; pages: number; counts: Record<Match, number>; sheets: Record<'INTERNATIONAL' | 'LOCAL', number>; importedAt: string | null };

/** The toggle the owner asked for: «اظهر دولي فقط او محلي فقط او الاتنين». */
export const SHEET_TOGGLE = [['all', 'الاتنين'], ['INTERNATIONAL', 'دولي فقط'], ['LOCAL', 'محلي فقط']] as const;
export const SHEET_LABEL: Record<WarehouseRow['sheet'], string> = { INTERNATIONAL: 'دولي 26', LOCAL: 'محلي 26' };
export const MATCH_LABEL: Record<Match, string> = { MATCHED: 'مربوطة بعميل', AMBIGUOUS: 'أكتر من عميل', LEAD_ONLY: 'ليد بس (مش عميل مسجل)', UNMATCHED: 'مش لاقيين العميل' };
const MATCH_BADGE: Record<Match, string> = {
  MATCHED: 'bg-emerald-100 text-emerald-800', AMBIGUOUS: 'bg-amber-100 text-amber-800', LEAD_ONLY: 'bg-sky-100 text-sky-800', UNMATCHED: 'bg-rose-100 text-rose-700',
};
const BY_LABEL: Record<string, string> = { PHONE: 'بالرقم', NAME: 'بالاسم', PHONE_AND_NAME: 'بالرقم والاسم' };

const COLUMNS: ExportColumn[] = [
  { header: 'الشيت', key: 'sheet', width: 10 }, { header: 'التاريخ', key: 'entryDate', width: 12 }, { header: 'الاسم في الشيت', key: 'clientName', width: 26 },
  { header: 'الرقم', key: 'phone', width: 16 }, { header: 'الكورس', key: 'course', width: 30 }, { header: 'نوع الشهادة', key: 'certificateType', width: 16 },
  { header: 'العنوان', key: 'address', width: 36 }, { header: 'ملاحظات ومتابعة', key: 'notes', width: 40 }, { header: 'الربط', key: 'match', width: 18 },
  { header: 'العميل على السيستم', key: 'clientRecord', width: 26 }, { header: 'كود العميل', key: 'clientCode', width: 12 },
];
const exportRow = (row: WarehouseRow) => ({
  ...row, sheet: SHEET_LABEL[row.sheet], entryDate: row.entryDate || '', match: `${MATCH_LABEL[row.match]}${row.matchBy ? ` (${BY_LABEL[row.matchBy]})` : ''}`,
  clientRecord: row.client?.name || row.candidates.map(person => person.name).join(' / ') || row.lead?.name || '', clientCode: row.client?.clientCode || '',
});
const chip = (on: boolean) => `rounded-lg px-3 py-1.5 text-xs font-bold transition ${on ? 'bg-amber-500 text-white' : 'border border-gray-200 text-gray-600 hover:bg-gray-50'}`;

export default function WarehouseSheetPanel({ notify }: { notify: NotifyFn }) {
  const [sheet, setSheet] = useState<'all' | 'INTERNATIONAL' | 'LOCAL'>('all');
  const [match, setMatch] = useState<'all' | Match>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Sheet | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => { const timer = setTimeout(() => setQ(typed.trim()), 300); return () => clearTimeout(timer); }, [typed]);
  useEffect(() => { setPage(1); }, [sheet, match, q]);

  const query = useCallback((extra: Record<string, string> = {}) => {
    const params: Record<string, string> = { sheet, match, ...extra };
    if (q) params.q = q;
    return params;
  }, [sheet, match, q]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await mysqlAdmin.getWarehouseCertificates(query({ page: String(page) })) as unknown as Sheet); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل شهادات المخزن'); }
    finally { setLoading(false); }
  }, [query, page, notify]);
  useEffect(() => { void load(); }, [load]);

  const downloadExcel = async () => {
    const rows = ((await mysqlAdmin.getWarehouseCertificates(query({ all: '1' }))) as unknown as Sheet).rows;
    if (!rows.length) { notify('error', 'مفيش شهادات للتنزيل.'); return; }
    await exportToExcel(rows.map(exportRow), COLUMNS, { filename: `warehouse-certificates-${cairoDateOnly()}`, title: 'شهادات المخزن' });
  };

  const sheetCount = (key: typeof SHEET_TOGGLE[number][0]) => (key === 'all' ? (data ? data.sheets.INTERNATIONAL + data.sheets.LOCAL : 0) : data?.sheets[key] ?? 0);
  const matchTotal = data ? Object.values(data.counts).reduce((sum, n) => sum + n, 0) : 0;

  return (
    <div className="space-y-3" data-testid="warehouse-sheet">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-gray-900">شهادات المخزن</h3>
          {data?.importedAt && <p className="text-[11px] text-gray-400">آخر تحديث من الشيت: {cairoDay(data.importedAt)}</p>}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void load()} disabled={loading} className="flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50">
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} تحديث
          </button>
          <button type="button" onClick={() => void downloadExcel()} className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"><Download size={12} /> Excel</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="الشيت" data-testid="warehouse-sheet-toggle">
        {SHEET_TOGGLE.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={sheet === key} onClick={() => setSheet(key)} className={chip(sheet === key)}>
            {label} ({sheetCount(key)})
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="الربط بالعميل">
        <button type="button" aria-pressed={match === 'all'} onClick={() => setMatch('all')} className={chip(match === 'all')}>الكل ({matchTotal})</button>
        {(Object.keys(MATCH_LABEL) as Match[]).map(key => (
          <button key={key} type="button" aria-pressed={match === key} onClick={() => setMatch(match === key ? 'all' : key)} className={chip(match === key)} data-testid={`warehouse-match-${key}`}>
            {MATCH_LABEL[key]} ({data?.counts[key] ?? 0})
          </button>
        ))}
        <label className="relative ms-auto">
          <Search size={12} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={typed} onChange={event => setTyped(event.target.value)} placeholder="اسم، رقم، كورس، كود عميل" aria-label="بحث"
            className="w-56 rounded-lg border border-gray-300 py-1.5 pl-2 pr-7 text-xs focus:outline-none focus:ring-2 focus:ring-primary-400" />
        </label>
      </div>

      {loading && !data ? <div className="py-12 text-center text-gray-400"><Loader2 className="mx-auto animate-spin" size={20} /></div> : (
        <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full min-w-[980px] text-xs">
            <thead><tr className="bg-gray-50 text-right font-bold text-gray-500">
              <th className="px-3 py-2">الشيت</th><th className="px-3 py-2">الاسم في الشيت</th><th className="px-3 py-2">الرقم</th><th className="px-3 py-2">الكورس</th>
              <th className="px-3 py-2">نوع الشهادة</th><th className="px-3 py-2">العنوان والملاحظات</th><th className="px-3 py-2">العميل على السيستم</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-100">
              {data?.rows.map(row => (
                <tr key={row.id} className="align-top hover:bg-gray-50" data-testid="warehouse-row">
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${row.sheet === 'INTERNATIONAL' ? 'bg-indigo-100 text-indigo-800' : 'bg-gray-100 text-gray-700'}`}>{SHEET_LABEL[row.sheet]}</span>
                    <div className="mt-1 text-[10px] text-gray-400">سطر {row.sheetRow}{row.entryDate ? ` · ${row.entryDate}` : ''}</div>
                  </td>
                  <td className="px-3 py-2 font-bold text-gray-900">{row.clientName}</td>
                  <td className="px-3 py-2 whitespace-nowrap" dir="ltr">{row.phone ? phoneShown(row.phone) : <span className="text-gray-400">—</span>}</td>
                  <td className="px-3 py-2 max-w-[200px]">{row.course || '—'}</td>
                  <td className="px-3 py-2">{row.certificateType || '—'}</td>
                  <td className="px-3 py-2 max-w-[280px] whitespace-pre-line text-gray-600">
                    {row.address && <div>{row.address}</div>}
                    {row.notes && <div className="mt-1 text-[11px] text-gray-400">{row.notes}</div>}
                    {!row.address && !row.notes && '—'}
                  </td>
                  <td className="px-3 py-2 min-w-[200px]">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${MATCH_BADGE[row.match]}`}>{MATCH_LABEL[row.match]}{row.matchBy && row.match === 'MATCHED' ? ` ${BY_LABEL[row.matchBy]}` : ''}</span>
                    {row.client && (
                      <div className="mt-1">
                        <span className="font-bold text-gray-900">{row.client.name}</span>
                        {row.client.clientCode && <span className="mr-1 text-gray-400">#{row.client.clientCode}</span>}
                        {row.client.phone && <div className="text-right text-[11px] text-gray-500" dir="ltr">{phoneShown(row.client.phone)}</div>}
                      </div>
                    )}
                    {row.match === 'AMBIGUOUS' && (
                      <ul className="mt-1 space-y-0.5 text-[11px] text-amber-900">
                        {row.candidates.map(person => (
                          <li key={person.id}>
                            <span className="font-bold">{person.name || person.id}</span>{person.clientCode && <span className="mr-1 text-amber-700/70">#{person.clientCode}</span>}
                            {person.phone && <div className="text-right text-[10px] text-amber-800/80" dir="ltr">{phoneShown(person.phone)}</div>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {row.match === 'LEAD_ONLY' && row.lead && <div className="mt-1 text-[11px] text-sky-900">ليد: {row.lead.name || row.lead.id}</div>}
                  </td>
                </tr>
              ))}
              {data && data.rows.length === 0 && (
                <tr><td colSpan={7} className="py-8 text-center text-gray-400">{data.sheets.INTERNATIONAL + data.sheets.LOCAL === 0 ? 'لسه الشيت ما اتسحبش على السيستم' : 'مفيش شهادات مطابقة'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
    </div>
  );
}
