import { useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

type Settlement = {
  lastDay: string; month: number; year: number; paidDays: number; noSalary: boolean; salary: number;
  leaveDays: number; leavePay: number; leaveStatus: string | null; bonuses: number; deductions: number; advancesOwed: number;
  waiting: number; total: number; monthClosed: boolean;
};
const egp = (value: number) => `${Number(value || 0).toLocaleString('ar-EG-u-nu-latn')} ج.م`;

/** What a leaver is owed and owes (api/lib/finalSettlement.js), opened by whoever may read salaries. */
export function LeaverSettlement({ caseId }: { caseId: string }) {
  const [data, setData] = useState<Settlement | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    if (data) { setData(null); return; }
    setBusy(true); setError('');
    try { setData(await mysqlAdmin.adminGet<Settlement>(`/admin/hr/offboarding/${caseId}/settlement`)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'تعذر تحميل كشف التصفية'); }
    finally { setBusy(false); }
  };
  const lines: Array<[string, number]> = data ? [
    [`مرتب ${data.paidDays} يوم من ${data.month}/${data.year}`, data.salary],
    [`بدل ${data.leaveDays} يوم إجازات متبقية${data.leaveStatus === 'PENDING' ? ' (مستني الاعتماد)' : ''}`, data.leavePay],
    ['مكافآت معتمدة', data.bonuses],
    ['خصومات معتمدة', -data.deductions],
    ['باقي السلف', -data.advancesOwed],
  ] : [];

  return (
    <div className="mb-2">
      <button type="button" onClick={toggle} disabled={busy} aria-expanded={!!data} className="text-xs font-bold text-indigo-700 hover:underline disabled:opacity-50">
        {busy ? 'جاري الحساب…' : data ? 'إخفاء كشف التصفية' : 'كشف التصفية'}
      </button>
      {error && <p role="alert" className="text-xs text-rose-700 mt-1">{error}</p>}
      {data && (
        <div className="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs space-y-1" data-testid="leaver-settlement">
          <p className="text-gray-600">آخر يوم عمل: {data.lastDay}</p>
          {lines.filter(([, value], index) => index === 0 || value !== 0).map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3"><span className="text-gray-700">{label}</span><span dir="rtl" className={value < 0 ? 'text-rose-700' : 'text-gray-900'}>{egp(value)}</span></div>
          ))}
          <div className="flex justify-between gap-3 border-t border-gray-200 pt-1 font-bold"><span>{data.total < 0 ? 'الباقي على الموظف' : 'الصافي للموظف'}</span><span>{egp(Math.abs(data.total))}</span></div>
          <p className="text-gray-600">الرقم قبل خصم تأخير وغياب الشهر؛ النهائي بيطلع من المسير.</p>
          {data.noSalary && <p className="text-amber-800">الموظف من غير راتب أساسي، فالمرتب والبدل محسوبين صفر.</p>}
          {data.waiting > 0 && <p className="text-amber-800">{data.waiting} مكافأة أو خصم لسه مستنيين قرار ومش محسوبين.</p>}
          {data.monthClosed && <p className="text-rose-700 font-bold">مرتبات {data.month}/{data.year} معتمدة، فالتصفية مش هتنزل في مسير — لازم تتصرف من الخزنة.</p>}
        </div>
      )}
    </div>
  );
}
