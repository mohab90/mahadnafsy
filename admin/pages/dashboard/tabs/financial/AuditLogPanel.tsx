import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';

type AuditRow = {
  id: string; payment_id: string; action: 'create' | 'update' | 'delete';
  old_status: string | null; new_status: string | null; amount: number | null;
  subscriber_id: string | null; subscriber_name: string | null; client_code: string | null;
  actor: string; created_at: string;
};

const PAGE = 50;
/** A payment's status as the accountant reads it (payments.status is paid / pending / failed / refunded). */
const STATUS_AR: Record<string, string> = { paid: 'مدفوع', pending: 'معلق', failed: 'فشل', refunded: 'مسترجع' };
export const statusAr = (status: string) => STATUS_AR[status] || 'حالة أخرى';

export type AuditFilters = { action: string; dateFrom: string; dateTo: string };

/** The log a page at a time (GET /admin/payment-audit). It is read on opening, again by «بحث» and the pager; `failed` is a refused or lost answer, which is not «no records». */
export function useAuditLog(filters: AuditFilters) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = async (pageNumber = 1) => {
    setLoading(true); setFailed(false);
    try {
      const params = new URLSearchParams({ page: String(pageNumber), limit: String(PAGE) });
      if (filters.action) params.set('action', filters.action);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      const data = await mysqlAdmin.adminGet<{ total: number; rows: AuditRow[] }>(`/admin/payment-audit?${params}`);
      setRows(data.rows || []);
      setTotal(data.total || 0);
      setPage(pageNumber);
    } catch { setFailed(true); } finally { setLoading(false); }
  };
  // Once on opening: the screen used to say «لا توجد سجلات تدقيق» until «بحث» was pressed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(1); }, []);
  return { rows, total, page, loading, failed, load };
}

export function AuditLogPanel({ useLog = useAuditLog }: { useLog?: typeof useAuditLog } = {}) {
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditDateFrom, setAuditDateFrom] = useState('');
  const [auditDateTo, setAuditDateTo] = useState('');
  const { rows: auditRows, total: auditTotal, page: auditPage, loading: auditLoading, failed, load: loadAuditLog } = useLog({ action: auditActionFilter, dateFrom: auditDateFrom, dateTo: auditDateTo });

  return (
    <div className="space-y-4">
      <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">العملية</label>
            <select value={auditActionFilter} onChange={e => setAuditActionFilter(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-300">
              <option value="">كل العمليات</option>
              <option value="create">إنشاء</option>
              <option value="update">تعديل</option>
              <option value="delete">حذف</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">من تاريخ</label>
            <input type="date" value={auditDateFrom} onChange={e => setAuditDateFrom(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-300" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500 font-medium">إلى تاريخ</label>
            <input type="date" value={auditDateTo} onChange={e => setAuditDateTo(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-300" />
          </div>
          <button onClick={() => loadAuditLog(1)} disabled={auditLoading}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold bg-primary-600 text-white hover:bg-primary-700 transition disabled:opacity-60">
            {auditLoading ? <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : <Search size={14} />}
            بحث
          </button>
          {(auditActionFilter || auditDateFrom || auditDateTo) && (
            <button onClick={() => { setAuditActionFilter(''); setAuditDateFrom(''); setAuditDateTo(''); }}
              className="px-3 py-2 rounded-xl text-sm font-bold bg-gray-100 text-gray-500 hover:bg-gray-200 transition">
              مسح الفلاتر
            </button>
          )}
          <span className="text-xs text-gray-400 self-end pb-2">إجمالي: {auditTotal} سجل</span>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl overflow-x-auto shadow-sm">
        {auditLoading ? (
          <div className="flex items-center justify-center py-16"><span className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" /></div>
        ) : failed ? (
          <p role="alert" className="text-sm font-bold text-red-700 text-center py-10">تعذر تحميل سجل التدقيق — اضغط بحث وحاول تاني</p>
        ) : auditRows.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-10">لا توجد سجلات تدقيق</p>
        ) : (
          <table className="w-full text-sm" dir="rtl">
            <thead>
              <tr className="bg-gray-50 text-gray-500 text-xs border-b border-gray-100">
                <th className="px-4 py-3 text-right font-semibold">التاريخ</th>
                <th className="px-4 py-3 text-right font-semibold">العميل</th>
                <th className="px-4 py-3 text-right font-semibold">العملية</th>
                <th className="px-4 py-3 text-right font-semibold">الحالة القديمة</th>
                <th className="px-4 py-3 text-right font-semibold">الحالة الجديدة</th>
                <th className="px-4 py-3 text-right font-semibold">المبلغ</th>
                <th className="px-4 py-3 text-right font-semibold">المنفّذ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {auditRows.map(row => (
                <tr key={row.id} className="hover:bg-gray-50 transition">
                  <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{new Date(row.created_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-800">{row.subscriber_name || '—'}</div>
                    {row.client_code && <div className="text-xs text-gray-400">{row.client_code}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${row.action === 'create' ? 'bg-emerald-100 text-emerald-700' : row.action === 'update' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                      {row.action === 'create' ? 'إنشاء' : row.action === 'update' ? 'تعديل' : 'حذف'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{row.old_status ? statusAr(row.old_status) : '—'}</td>
                  <td className="px-4 py-3 text-xs">
                    {row.new_status ? (
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full font-bold ${row.new_status === 'paid' ? 'bg-emerald-100 text-emerald-700' : row.new_status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
                        {statusAr(row.new_status)}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 font-mono text-gray-700">{row.amount != null ? row.amount.toLocaleString('ar-EG-u-nu-latn') + ' ج.م' : '—'}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{row.actor || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {auditTotal > PAGE && (
        <div className="flex items-center justify-center gap-3">
          <button onClick={() => loadAuditLog(auditPage - 1)} disabled={auditPage <= 1 || auditLoading}
            className="px-4 py-2 rounded-xl text-sm font-bold bg-gray-100 text-gray-600 hover:bg-gray-200 transition disabled:opacity-40">
            السابق
          </button>
          <span className="text-sm text-gray-500">صفحة {auditPage} من {Math.ceil(auditTotal / PAGE)}</span>
          <button onClick={() => loadAuditLog(auditPage + 1)} disabled={auditPage >= Math.ceil(auditTotal / PAGE) || auditLoading}
            className="px-4 py-2 rounded-xl text-sm font-bold bg-gray-100 text-gray-600 hover:bg-gray-200 transition disabled:opacity-40">
            التالي
          </button>
        </div>
      )}
    </div>
  );
}
