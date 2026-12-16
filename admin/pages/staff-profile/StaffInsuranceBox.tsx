// Insurance and tax, entered by hand (the owner, 14 Dec 2026: «خليه مانيول لان معظمهم مش عاوز يتامن عليه اللي أتامن عليه بنسجل في حسابه انه متامن ومبلغ خصم التأمين»).
//
// Read from the salary structure in force; a change is a new structure from the first of next month, sent for approval like any salary change. Only the figures
// on this box travel: the server keeps the salary and allowances of the structure in force.

import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { cairoMonthStart } from '../../../shared/cairoDate';

type Structure = { is_insured?: number | boolean | null; deduction_social_insurance?: number | string | null; deduction_tax?: number | string | null };

export default function StaffInsuranceBox({ staffId }: { staffId: string }) {
  const [loaded, setLoaded] = useState(false);
  const [hasStructure, setHasStructure] = useState(false);
  const [insured, setInsured] = useState(false);
  const [insurance, setInsurance] = useState('');
  const [tax, setTax] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const body = await mysqlAdmin.adminGet(`/admin/hr/employees/${encodeURIComponent(staffId)}`) as { salary?: Structure | null };
        if (!live) return;
        const salary = body?.salary || null;
        setHasStructure(!!salary);
        // Not set yet (a structure from before the box): insured when it takes insurance off.
        setInsured(salary?.is_insured == null ? Number(salary?.deduction_social_insurance) > 0 : Number(salary.is_insured) === 1 || salary.is_insured === true);
        setInsurance(Number(salary?.deduction_social_insurance) > 0 ? String(Number(salary?.deduction_social_insurance)) : '');
        setTax(Number(salary?.deduction_tax) > 0 ? String(Number(salary?.deduction_tax)) : '');
      } catch { /* the box stays closed: it needs the HR file */ }
      if (live) setLoaded(true);
    })();
    return () => { live = false; };
  }, [staffId]);

  const save = async () => {
    if (insured && !(Number(insurance) > 0)) { setMessage('❌ اكتب مبلغ خصم التأمين الشهري'); return; }
    setSaving(true);
    setMessage('');
    try {
      await mysqlAdmin.adminPost('/admin/hr/salary', {
        staff_id: staffId,
        is_insured: insured,
        deduction_social_insurance: insured ? Number(insurance) || 0 : 0,
        deduction_tax: Number(tax) || 0,
        effective_from: cairoMonthStart(-1),
      });
      setMessage('ℹ️ اتبعت للاعتماد، ويبدأ من أول الشهر الجاي');
    } catch (err: unknown) {
      setMessage(`❌ ${err instanceof Error ? err.message : 'ماتحفظش'}`);
    }
    setSaving(false);
  };

  if (!loaded) return null;
  return (
    <div className="bg-white border border-gray-100 rounded-2xl shadow-sm p-6 space-y-3">
      <h3 className="text-base font-bold text-gray-800">التأمينات والضرايب</h3>
      <p className="text-xs text-gray-500">بتتكتب يدوي. الخصم بيتعمل كل شهر بالمبلغ المكتوب، والتأمين بيتخصم من المتأمّن عليه بس.</p>
      {!hasStructure ? (
        <p className="text-sm text-amber-700">مفيش هيكل مرتب معتمد للموظف ده لسه، فمفيش مكان يتحفظ فيه.</p>
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700">
            <input type="checkbox" checked={insured} onChange={e => setInsured(e.target.checked)} />
            متأمّن عليه
          </label>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {insured && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">مبلغ خصم التأمين في الشهر</label>
                <input type="number" min="0" step="0.01" className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm"
                  value={insurance} onChange={e => setInsurance(e.target.value)} />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">الضريبة في الشهر</label>
              <input type="number" min="0" step="0.01" className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm"
                value={tax} onChange={e => setTax(e.target.value)} />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" disabled={saving} onClick={() => void save()}
              className="px-4 py-2 rounded-xl bg-primary-600 text-white text-sm font-bold disabled:opacity-50">
              حفظ التأمينات والضرايب
            </button>
            {message && <span className="text-sm text-gray-700">{message}</span>}
          </div>
        </>
      )}
    </div>
  );
}
