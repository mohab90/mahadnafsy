import { useRememberedPage } from '../../../../lib/rememberedState';
import { CalendarDays } from 'lucide-react';
import { InstallmentActions } from './InstallmentActions';
import { InstallmentPlansList } from './InstallmentPlansList';
import { fetchAllInstallmentClients, installmentFigures, useInstallmentsOverview, type InstallmentsOverview } from './useInstallmentsOverview';

interface Props {
  /** 'daqqi' | 'tagamoa' for a branch's accounts; nothing for every branch. */
  branch?: string;
  today: string;
  toEGP: (amount: number, currency: string) => number;
  exportCSV: (filename: string, rows: string[][], headers: string[]) => void;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  /** The data hook; a test hands in one that answers with known figures. */
  useOverview?: (branch: string | undefined, page: number) => InstallmentsOverview;
}

/**
 * Every figure here is the database's, over all the clients with a plan (api/lib/installmentsOverview.js); the list is a page of them at a time.
 * The totals used to be added up in the browser from the first 500 clients it held.
 */
export function FinancialInstallmentsPanel({ branch, today, toEGP, exportCSV, notify, useOverview = useInstallmentsOverview }: Props) {
  const [page, setPage] = useRememberedPage('installments.page', branch || 'all');
  const { summary, late, rows, total, loading, failed } = useOverview(branch, page);
  const { totalOutstanding, totalOverdue, overdueCount, pages } = installmentFigures(summary, toEGP, total);
  const exportDebts = async () => {
    try { return await fetchAllInstallmentClients(branch); } catch { notify('error', 'تعذر تحميل كل خطط الأقساط للتصدير — لم يتم إنشاء ملف.'); return null; }
  };
  return (
  <div className="space-y-4">
    <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      هنا عرض الأقساط وتصديرها فقط. خطة القسط وتسجيل دفعاتها من نافذة الدفع بتاعة العميل.
    </div>
    {failed && (
      <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">تعذر تحميل الأقساط. أعد فتح الشاشة بعد قليل — لا نعرض أرقامًا ناقصة.</div>
    )}
    {/* Summary */}
    <div className="grid grid-cols-3 gap-4">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
        <p className="text-xs text-amber-700 font-bold mb-1" title="كل أقساط خطط التقسيط اللي لسه متدفعتش، اللي جه ميعادها واللي لسه — مش كل اللي على العملاء (ده في «أرصدة مستحقة» و«تقرير التقادم»)">أقساط مجدولة مش مدفوعة</p>
        <p className="text-xl font-extrabold text-amber-900">{summary ? `${Math.round(totalOutstanding).toLocaleString('ar-EG-u-nu-latn')} ج.م` : '…'}</p>
      </div>
      <div className="bg-red-50 border border-red-200 rounded-xl p-4">
        <p className="text-xs text-red-700 font-bold mb-1" title="عملاء عليهم فلوس ومدفعوش ولا دفعة من أكتر من 28 يوم — نفس رقم «تقرير التقادم»">متأخرين (مدفعوش من {late?.days ?? 28} يوم)</p>
        <p className="text-xl font-extrabold text-red-900">{late ? `${late.egp.toLocaleString('ar-EG-u-nu-latn')} ج.م` : summary ? '—' : '…'}</p>
        {late && <p className="text-xs text-red-500 mt-0.5">{late.clients.toLocaleString('ar-EG-u-nu-latn')} عميل — التفاصيل في «تقرير التقادم»</p>}
        <p className="text-[11px] text-red-400 mt-0.5">{summary ? `أقساط فات ميعادها في الخطط: ${Math.round(totalOverdue).toLocaleString('ar-EG-u-nu-latn')} ج.م (${overdueCount} قسط)` : ''}</p>
      </div>
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
        <p className="text-xs text-emerald-700 font-bold mb-1">خطط الأقساط</p>
        <p className="text-xl font-extrabold text-emerald-900">{summary ? summary.plans.toLocaleString('ar-EG-u-nu-latn') : '…'}</p>
        <p className="text-xs text-emerald-600 mt-0.5">{summary ? summary.clients.toLocaleString('ar-EG-u-nu-latn') : '…'} عميل</p>
      </div>
    </div>

    <InstallmentActions loadClients={exportDebts} exportCSV={exportCSV} />

    {/* Plans list */}
    {!loading && rows.length === 0 ? (
      <div className="bg-gray-50 border border-gray-200 rounded-xl py-12 text-center text-gray-400">
        <CalendarDays size={32} className="mx-auto mb-2 opacity-40" />
        <p>{failed ? 'تعذر تحميل خطط الأقساط' : 'لا توجد خطط أقساط مسجلة بعد'}</p>
      </div>
    ) : (
      <InstallmentPlansList subscribersWithPlans={rows} today={today} notify={notify} />
    )}
    {pages > 1 && (
      <div className="flex items-center justify-center gap-3 text-sm">
        <button type="button" disabled={page === 0 || loading} onClick={() => setPage(page - 1)} className="px-3 py-1.5 rounded-lg border border-gray-200 disabled:opacity-40">السابق</button>
        <span className="text-gray-600">صفحة {(page + 1).toLocaleString('ar-EG-u-nu-latn')} من {pages.toLocaleString('ar-EG-u-nu-latn')} · {total.toLocaleString('ar-EG-u-nu-latn')} عميل</span>
        <button type="button" disabled={page + 1 >= pages || loading} onClick={() => setPage(page + 1)} className="px-3 py-1.5 rounded-lg border border-gray-200 disabled:opacity-40">التالي</button>
      </div>
    )}
  </div>
  );
}
