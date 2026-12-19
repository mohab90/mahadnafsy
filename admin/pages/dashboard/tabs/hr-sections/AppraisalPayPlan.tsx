import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

const GRADES = [['A', '90 فأكتر'], ['B', '80 لـ 89'], ['C', '70 لـ 79'], ['D', '60 لـ 69'], ['F', 'أقل من 60']] as const;
type Plan = Record<string, number | string>;

/** The share of the basic salary each grade adds once its appraisal is approved (api/lib/appraisalPay.js). All zero: appraisals move no money. */
export function AppraisalPayPlan({ notify, canEdit }: { notify: (type: 'success' | 'error', text: string) => void; canEdit: boolean }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { mysqlAdmin.adminGet<Plan>('/admin/hr/appraisals/pay-plan').then(setPlan).catch(() => setPlan(null)); }, []);
  if (!plan) return null;
  const paying = GRADES.some(([grade]) => Number(plan[grade]) > 0);

  const save = async () => {
    setBusy(true);
    try {
      setPlan(await mysqlAdmin.adminPut<Plan>('/admin/hr/appraisals/pay-plan', { plan }));
      notify('success', 'اتحفظت نسب مكافأة التقييم');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ النسب');
    } finally { setBusy(false); }
  };

  return (
    <details className="mt-3 text-xs" data-testid="appraisal-pay-plan">
      <summary className="cursor-pointer font-bold text-indigo-700">مكافأة التقييم: {paying ? 'شغالة' : 'مقفولة'}</summary>
      <p className="text-gray-600 my-2">نسبة من الراتب الأساسي لكل تقدير. لما التقييم يتعتمد بتتسجل مكافأة لشهره، وبتستنى اعتماد شخص تاني. صفر يعني من غير مكافأة.</p>
      <div className="flex flex-wrap items-end gap-2">
        {GRADES.map(([grade, range]) => (
          <label key={grade} className="text-gray-700">
            <span className="block mb-1">{grade} ({range})</span>
            <input type="number" min={0} max={100} disabled={!canEdit} value={plan[grade] ?? 0} onChange={event => setPlan({ ...plan, [grade]: event.target.value })}
              className="w-20 border rounded-lg px-2 py-1.5 disabled:bg-gray-50" /> %
          </label>
        ))}
        {canEdit && <button type="button" onClick={save} disabled={busy} className="bg-indigo-600 text-white rounded-lg px-3 py-2 font-bold disabled:opacity-50">حفظ النسب</button>}
      </div>
    </details>
  );
}
