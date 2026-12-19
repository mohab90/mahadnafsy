import React from 'react';
import { AlertCircle, CheckCircle2, Download, RefreshCw } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { toDialable } from '../../../../../shared/links/whatsappLink';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { ClientNameLink } from '../../../../components/ClientNameLink';

/** One client who owes (api/routes/finance-documents.js ar-aging): what they owe in pounds, what is owed in a currency with no rate kept apart, and how long since they paid. */
export type AgingRow = {
  subscriberId: string;
  subscriberName: string;
  subscriberPhone?: string;
  code?: string | null;
  branch?: string | null;
  outstanding: number;
  unconverted?: Record<string, number>;
  lastPaid: string | null;
  sinceDays: number | null;
  daysOverdue: number;
  officerName?: string | null;
};
export type AgingBand = { key: string; label: string; late: boolean; count: number; egp: number; unconverted?: Record<string, number> };
type AgingSum = { clients: number; egp: number; unconverted?: Record<string, number> };
export type AgingTotal = AgingSum & { late: AgingSum; lateOnline?: AgingSum };
export type AgingAnswer = { bands: AgingBand[]; total: AgingTotal; rows: AgingRow[]; count: number; lateDays: number };

interface AgingReportPanelProps {
  branchFilter?: string;
  /** Kept for the callers: the server gives every figure in pounds already. */
  toEGP?: (amount: number, currency: string) => number;
  exportCSV: (filename: string, rows: string[][], headers: string[]) => void;
}

export const AGING_PAGE = 50;
const TONE: Record<string, string> = {
  current: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  d60: 'bg-yellow-50 border-yellow-200 text-yellow-700',
  d90: 'bg-amber-50 border-amber-200 text-amber-700',
  d180: 'bg-orange-50 border-orange-200 text-orange-700',
  older: 'bg-red-50 border-red-200 text-red-700',
};
const num = (value: number) => Math.round(value || 0).toLocaleString('ar-EG-u-nu-latn');
/** Money in a currency with no rate, each on its own — never added into the pounds. */
const otherCurrencies = (amounts?: Record<string, number>) => Object.entries(amounts || {}).filter(([, amount]) => amount > 0).map(([currency, amount]) => `${num(amount)} ${currency}`).join(' + ');

function agingBadgeColor(daysOverdue: number) {
  if (daysOverdue >= 152) return 'bg-red-100 text-red-700';
  if (daysOverdue >= 62) return 'bg-orange-100 text-orange-700';
  if (daysOverdue >= 32) return 'bg-amber-100 text-amber-700';
  if (daysOverdue >= 1) return 'bg-yellow-100 text-yellow-700';
  return 'bg-emerald-100 text-emerald-700';
}

const agingPath = (branchFilter: string | undefined, band: string, limit: number, offset: number) => {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (branchFilter) query.set('branch', branchFilter);
  if (band) query.set('band', band);
  return `/admin/finance/ar-aging?${query.toString()}`;
};

/**
 * «تقرير التقادم» from GET /admin/finance/ar-aging: the bands and the totals over everybody, and one page of the clients. `data` is null until the first answer, so
 * the screen never says «nobody is late» before it has asked (it did, 17 Dec 2026 live test); `failed` is a refused or lost answer.
 */
export function useAgingRows(branchFilter?: string, band = '', page = 0) {
  const [data, setData] = React.useState<AgingAnswer | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const load = React.useCallback(async () => {
    setLoading(true); setFailed(false);
    try {
      setData(await mysqlAdmin.adminGet<AgingAnswer>(agingPath(branchFilter, band, AGING_PAGE, page * AGING_PAGE)));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [branchFilter, band, page]);
  React.useEffect(() => { void load(); }, [load]);
  return { data, loading, failed, load };
}

/** Every client of the band, a page at a time, for the file; throws when a page cannot be read, so no file is made of part of the list. */
async function fetchAllAging(branchFilter: string | undefined, band: string): Promise<AgingRow[]> {
  const all: AgingRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const answer = await mysqlAdmin.adminGet<AgingAnswer>(agingPath(branchFilter, band, 1000, offset));
    all.push(...answer.rows);
    if (offset + 1000 >= answer.count || !answer.rows.length) return all;
  }
}

/**
 * The table is one page of AGING_PAGE clients: the whole list (thousands of rows, 5.5 million characters) stopped the browser answering.
 * `useAging` is the data hook; a test hands in one that answers with known figures.
 */
export function AgingReportPanel({ branchFilter, exportCSV, useAging = useAgingRows }: AgingReportPanelProps & { useAging?: typeof useAgingRows }) {
  const [band, setBand] = React.useState('');
  const [page, setPage] = React.useState(0);
  const { data, loading, failed, load } = useAging(branchFilter, band, page);
  const [exporting, setExporting] = React.useState(false);
  const pickBand = (key: string) => { setBand(current => (current === key ? '' : key)); setPage(0); };
  const pages = data ? Math.max(1, Math.ceil(data.count / AGING_PAGE)) : 1;
  const lateDays = data?.lateDays ?? 28;
  const exportAll = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllAging(branchFilter, band);
      exportCSV('aging-report.csv', rows.map(row => [
        row.subscriberName, row.subscriberPhone || '', String(Math.round(row.outstanding)), otherCurrencies(row.unconverted),
        row.lastPaid || 'ولا دفعة', String(row.sinceDays ?? ''), String(row.daysOverdue),
      ]), ['الاسم', 'الهاتف', 'عليه (ج.م)', 'عملات تانية', 'آخر دفعة', 'أيام من آخر دفعة', 'أيام التأخير']);
    } catch { /* nothing half-made: the button is pressed again */ } finally { setExporting(false); }
  };

  if (!data) {
    return failed
      ? <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-10 text-center text-sm font-bold text-red-700">تعذر تحميل تقرير التقادم — <button type="button" onClick={load} className="underline">اضغط تحديث وحاول تاني</button></div>
      : <div className="py-16 text-center text-sm text-gray-400" aria-busy="true">جارٍ تحميل تقرير التقادم…</div>;
  }

  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-[11px] leading-relaxed text-sky-900">
        كل عميل عليه فلوس (نفس رقم «أرصدة مستحقة»: {num(data.total.egp)} ج.م على {num(data.total.clients)} عميل)، متقسّم بعدد الأيام من آخر دفعة دفعها (أو من تسجيله لو مدفعش).
        المتأخر = مدفعش من أكتر من {num(lateDays)} يوم: {num(data.total.late.egp)} ج.م على {num(data.total.late.clients)} عميل
        {data.total.lateOnline && <>، منهم أونلاين {num(data.total.lateOnline.egp)} ج.م على {num(data.total.lateOnline.clients)} عميل — ده رقم «المتأخرين» في لوحة الإدارة</>}.
        الحسابات اللي اسمها إيميل متألف ورقمها مش حقيقي (من الاستيراد القديم) مش محسوبة.
      </p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {data.bands.map(entry => (
          <button key={entry.key} type="button" onClick={() => pickBand(entry.key)} aria-pressed={band === entry.key}
            className={`rounded-xl border p-3 text-center ${TONE[entry.key] || 'bg-gray-50 border-gray-200 text-gray-700'} ${band === entry.key ? 'ring-2 ring-indigo-400' : ''}`}>
            <p className="mb-1 text-xs font-bold">{entry.label}</p>
            <p className="text-lg font-extrabold">{num(entry.egp)} ج.م</p>
            {otherCurrencies(entry.unconverted) && <p className="text-[11px]">+ {otherCurrencies(entry.unconverted)}</p>}
            <p className="text-xs text-gray-500">{num(entry.count)} عميل</p>
          </button>
        ))}
      </div>

      <article className="overflow-x-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h4 className="flex items-center gap-2 font-bold text-gray-800">
            <AlertCircle size={16} className="text-red-500" />
            {band ? `العملاء في «${data.bands.find(entry => entry.key === band)?.label || ''}»` : 'العملاء اللي عليهم فلوس — الأقدم من غير دفع الأول'}
            <span className="text-xs font-normal text-gray-500">({num(data.count)})</span>
          </h4>
          <div className="flex gap-2">
            <button type="button" onClick={load} disabled={loading} className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 disabled:opacity-60">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> تحديث
            </button>
            <button type="button" onClick={exportAll} disabled={exporting || !data.count}
              className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-60">
              <Download size={13} /> تصدير CSV
            </button>
          </div>
        </div>

        {data.count === 0 ? (
          <div className="py-12 text-center text-gray-400">
            <CheckCircle2 size={32} className="mx-auto mb-2 text-emerald-500 opacity-40" />
            <p>{band ? 'مفيش عملاء في الفترة دي' : 'مفيش عملاء عليهم فلوس'}</p>
          </div>
        ) : (
          <table className="w-full text-sm" dir="rtl">
            <thead>
              <tr className="border-b-2 border-gray-100 text-right text-xs text-gray-500">
                <th className="py-2 font-bold">العميل</th>
                <th className="py-2 font-bold">عليه</th>
                <th className="py-2 font-bold">آخر دفعة</th>
                <th className="py-2 font-bold">التأخير</th>
                <th className="py-2 font-bold">مسئول التحصيل</th>
                <th className="py-2 font-bold">تواصل</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map(row => (
                <tr key={row.subscriberId} className="border-b border-gray-50 hover:bg-gray-50/50">
                  <td className="py-2.5">
                    <p><ClientNameLink id={row.subscriberId} name={row.subscriberName} /></p>
                    <p className="text-xs text-gray-500">{phoneShown(row.subscriberPhone)}</p>
                  </td>
                  <td className="py-2.5 font-bold text-red-600">
                    {row.outstanding > 0 && <>{num(row.outstanding)} ج.م</>}
                    {otherCurrencies(row.unconverted) && <span className="block text-xs">{otherCurrencies(row.unconverted)}</span>}
                  </td>
                  <td className="py-2.5 text-xs text-gray-500">{row.lastPaid || 'ولا دفعة'}{row.sinceDays != null && ` · من ${num(row.sinceDays)} يوم`}</td>
                  <td className="py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${agingBadgeColor(row.daysOverdue)}`}>
                      {row.daysOverdue === 0 ? 'مش متأخر' : `متأخر ${num(row.daysOverdue)} يوم`}
                    </span>
                  </td>
                  <td className="py-2.5 text-xs text-gray-600">{row.officerName || 'من غير مسئول'}</td>
                  <td className="py-2.5">
                    {toDialable(row.subscriberPhone || '') && (
                      <a
                        href={`https://wa.me/${toDialable(row.subscriberPhone || '')}?text=${encodeURIComponent(`مرحباً ${row.subscriberName}، نذكركم بالمبلغ المتبقي عليكم للمعهد. شكراً لتعاملكم معنا.`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2 py-1 text-xs font-bold text-green-700 transition hover:bg-green-100"
                      >
                        واتساب
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-center gap-3 text-sm">
            <button type="button" disabled={page === 0 || loading} onClick={() => setPage(page - 1)} className="rounded-lg border border-gray-200 px-3 py-1.5 disabled:opacity-40">السابق</button>
            <span className="text-gray-600">صفحة {num(page + 1)} من {num(pages)}</span>
            <button type="button" disabled={page + 1 >= pages || loading} onClick={() => setPage(page + 1)} className="rounded-lg border border-gray-200 px-3 py-1.5 disabled:opacity-40">التالي</button>
          </div>
        )}
      </article>
    </div>
  );
}
