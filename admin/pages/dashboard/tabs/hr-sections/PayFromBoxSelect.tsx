import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { fmtMoney } from './hrFormat';

type BoxOption = { method: string; currency: string; balance: number | null };

/**
 * «الخزنة اللي هتتصرف منها»: the cash box a payroll run or an advance leaves (15 Nov 2026 — both used to be booked as cash and leave every box as it was). The boxes are the
 * institute's list (GET /api/admin/finance/box-options), limited to the currency being paid; the box named last is kept for the next payment.
 */
export default function PayFromBoxSelect({ currency = 'EGP', value, onChange, className = '' }: { currency?: string; value: string; onChange: (box: string) => void; className?: string }) {
  const [boxes, setBoxes] = useState<BoxOption[]>([]);
  useEffect(() => {
    let alive = true;
    mysqlAdmin.adminGet<BoxOption[]>('/admin/finance/box-options').then(list => { if (alive) setBoxes(Array.isArray(list) ? list.filter(option => option.currency === currency) : []); }, () => undefined);
    return () => { alive = false; };
  }, [currency]);
  return (
    <select value={value} onChange={event => onChange(event.target.value)} aria-label="الخزنة اللي هتتصرف منها"
      className={`rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs ${className}`}>
      <option value="">— اختار الخزنة —</option>
      {boxes.map(option => (
        <option key={option.method} value={option.method}>{option.method}{option.balance !== null ? ` — ${fmtMoney(option.balance)}` : ''}</option>
      ))}
    </select>
  );
}
