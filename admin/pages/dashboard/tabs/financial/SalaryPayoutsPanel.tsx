import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Wallet } from 'lucide-react';
import { cairoDateOnly, cairoMonthOnly } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { SalaryPayoutDialog } from './SalaryPayoutDialog';
import { fmtMoney } from '../hr-sections/hrFormat';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type Row = { id: string; payee: 'employee' | 'lecturer'; staffId: string; name: string | null; amount: number; currency: string; box: string; note: string | null; paidBy: string | null; paidAt: string; voided: boolean };

/** The month's payouts (GET /admin/hr/payouts). `failed` is a refused or lost answer: it is said as such and never drawn as «nothing paid». */
export function usePayouts(month: string, notify: Notify) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const [year, monthNumber] = month.split('-').map(Number);
    setLoading(true); setFailed(false);
    try {
      const list = await mysqlAdmin.adminGet<Row[]>(`/admin/hr/payouts?month=${monthNumber}&year=${year}`);
      setRows(Array.isArray(list) ? list : []);
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل الصرف'); setRows([]); setFailed(true); } finally { setLoading(false); }
  }, [month, notify]);
  useEffect(() => { void load(); }, [load]);
  return { rows, loading, failed, load };
}

/**
 * «صرف مرتبات» (الفلوس الخارجة): the month's salary and lecturer payouts, and the button that opens the payout — which asks first «موظف ولا محاضر؟»
 * (SalaryPayoutDialog → api/lib/salaryPayout.js, the same payout as the «صرف» button on the HR employee list).
 */
export default function SalaryPayoutsPanel({ notify, usePayoutRows = usePayouts }: { notify: Notify; usePayoutRows?: typeof usePayouts }) {
  const [month, setMonth] = useState(cairoMonthOnly());
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState('');
  const { rows, loading, failed, load } = usePayoutRows(month, notify);

  // Each currency on its own: a riyal payout is never added into the pounds.
  const paidByCurrency = rows.filter(row => !row.voided).reduce<Record<string, number>>((all, row) => ({ ...all, [row.currency]: (all[row.currency] || 0) + row.amount }), {});
  const total = Object.entries(paidByCurrency).map(([currency, amount]) => (currency === 'EGP' ? fmtMoney(amount) : `${amount} ${currency}`)).join(' + ') || fmtMoney(0);
  const cancel = async (row: Row) => {
    if (!await confirmDialog(`إلغاء صرف ${row.name || ''} (${fmtMoney(row.amount)})؟ الفلوس هترجع للخزنة.`)) return;
    setVoiding(row.id);
    try { await mysqlAdmin.adminPost(`/admin/hr/payouts/${encodeURIComponent(row.id)}/void`, {}); notify('success', 'اتلغى الصرف'); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الإلغاء'); } finally { setVoiding(''); }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-gray-900"><Wallet size={16} className="text-red-600" /> صرف مرتبات وأتعاب محاضرين</h3>
        <div className="flex items-center gap-2">
          <input type="month" value={month} onChange={event => event.target.value && setMonth(event.target.value)} className="rounded-xl border border-gray-200 px-3 py-1.5 text-sm" />
          <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-bold text-white"><Plus size={13} /> صرف جديد</button>
        </div>
      </div>
      <p className="text-xs text-gray-500">اتصرف في الشهر ده: <b className="text-gray-900">{total}</b> — بيتخصم من الخزنة اللي تختارها وبيتسجل قيد (رواتب / نقدية) وسطر في سجل النشاط.</p>
      {loading ? <p className="flex items-center gap-2 text-xs text-gray-500"><Loader2 size={13} className="animate-spin" /> بنحمّل…</p> : failed ? (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-6 text-center text-xs font-bold text-red-700">تعذر تحميل الصرف — غيّر الشهر أو حدّث الصفحة وحاول تاني.</p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl bg-gray-50 px-3 py-6 text-center text-xs text-gray-500">مفيش صرف اتسجل في الشهر ده.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead><tr className="border-b border-gray-200 text-gray-500"><th className="px-2 py-2">التاريخ</th><th className="px-2 py-2">النوع</th><th className="px-2 py-2">الاسم</th><th className="px-2 py-2">المبلغ</th><th className="px-2 py-2">الخزنة</th><th className="px-2 py-2">بواسطة</th><th /></tr></thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id} className={`border-b border-gray-100 ${row.voided ? 'text-gray-400 line-through' : ''}`}>
                  <td className="px-2 py-2 tabular-nums">{cairoDateOnly(row.paidAt)}</td>
                  <td className="px-2 py-2">{row.payee === 'employee' ? 'موظف' : 'محاضر'}</td>
                  <td className="px-2 py-2 font-bold">{row.name || row.staffId}</td>
                  <td className="px-2 py-2 tabular-nums">{row.currency === 'EGP' ? fmtMoney(row.amount) : `${row.amount} ${row.currency}`}</td>
                  <td className="px-2 py-2">{row.box}</td>
                  <td className="px-2 py-2">{row.paidBy || '—'}</td>
                  <td className="px-2 py-2">{!row.voided && <button type="button" disabled={voiding === row.id} onClick={() => void cancel(row)} className="rounded-lg bg-gray-100 px-2 py-1 text-[11px] font-bold text-gray-600 hover:bg-red-50 hover:text-red-600">إلغاء</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <SalaryPayoutDialog onClose={() => setOpen(false)} onDone={() => { notify('success', 'تم الصرف'); void load(); }} />}
    </section>
  );
}
