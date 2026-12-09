// «مصروف الإعلانات يدخل كل يوم … أو إدخال يومي بسيط» (9 Dec 2026, the plan the owner approved): one line on «مركز التسويق» that files the day's ad spend as an
// expense of the marketing item, from the box it was paid from — the same expense the books and «تكلفة الليد» read (api/lib/teamHubMarketing.js spendOf). Until Meta's
// ad account is linked, this is how the cost of a lead stops reading «1 ج».
import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { cairoDateOnly } from '../../../../../shared/cairoDate';

type BoxOption = { method: string; currency: string };
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export function DailyAdSpendCard({ notify, onSaved }: { notify: NotifyFn; onSaved?: () => void }) {
  const [boxes, setBoxes] = useState<BoxOption[]>([]);
  const [day, setDay] = useState(cairoDateOnly());
  const [amount, setAmount] = useState('');
  const [box, setBox] = useState('');
  const [note, setNote] = useState('إعلانات ميتا');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    mysqlAdmin.adminGet<BoxOption[]>('/admin/finance/box-options')
      .then(rows => { if (alive) setBoxes((Array.isArray(rows) ? rows : []).filter(row => row.currency === 'EGP')); })
      .catch(() => { if (alive) setBoxes([]); });
    return () => { alive = false; };
  }, []);
  const save = async () => {
    const value = Number(amount);
    if (!(value > 0)) return notify('error', 'اكتب المبلغ اللي اتصرف على الإعلانات');
    if (!box) return notify('error', 'اختار الخزنة اللي اتدفع منها');
    setBusy(true);
    try {
      await mysqlAdmin.adminPost('/admin/expenses', {
        date: day, amount: value, currency: 'EGP', category: 'MARKETING', boxMethod: box, description: note.trim() || 'إعلانات',
        idempotencyKey: `ad-spend-${day}-${box}-${value}-${Date.now()}`,
      });
      notify('success', `اتسجل ${value.toLocaleString('ar-EG-u-nu-latn')} ج مصروف إعلانات يوم ${day}`);
      setAmount('');
      onSaved?.();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'المصروف ما اتسجلش'); }
    finally { setBusy(false); }
  };
  const field = 'rounded-lg border border-gray-200 px-2 py-1.5 text-xs';
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-pink-100 bg-pink-50/50 p-3 text-xs" data-testid="daily-ad-spend">
      <span className="font-bold text-pink-800">مصروف الإعلانات:</span>
      <input type="date" className={field} value={day} max={cairoDateOnly()} onChange={event => setDay(event.target.value)} aria-label="اليوم" />
      <input type="number" min={1} className={`${field} w-28`} placeholder="المبلغ بالجنيه" value={amount} onChange={event => setAmount(event.target.value)} aria-label="المبلغ" />
      <select className={field} value={box} onChange={event => setBox(event.target.value)} aria-label="الخزنة">
        <option value="">اتدفع من…</option>
        {boxes.map(item => <option key={item.method} value={item.method}>{item.method}</option>)}
      </select>
      <input className={`${field} w-36`} value={note} onChange={event => setNote(event.target.value)} aria-label="البيان" maxLength={120} />
      <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg bg-pink-600 px-3 py-1.5 font-bold text-white hover:bg-pink-700 disabled:opacity-40">سجّل</button>
      <span className="text-gray-500">بيتسجل في المصروفات (بند التسويق)، ومنه بتتحسب تكلفة الليد والعميل.</span>
    </div>
  );
}
