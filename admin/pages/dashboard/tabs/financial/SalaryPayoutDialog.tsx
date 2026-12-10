import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, UserRound, Wallet } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly, cairoMonthOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { newIdempotencyKey } from '../../../../lib/idempotencyKey';
import { fmtMoney } from '../hr-sections/hrFormat';

export type Payee = 'employee' | 'lecturer';
type Person = { staffId: string; name: string; role?: string | null; hasSlip: boolean; net: number; paid: number; remaining: number; waiting?: number; runStatus?: string | null };
type Due = { found: boolean; net: number; paid: number; remaining: number; currency: string; payable: boolean; reason: string | null; waitingApproval?: number; inPayroll?: number };
type Payout = { id: string; amount: number; currency: string; box: string; note: string | null; paidBy: string | null; paidAt: string; voided: boolean };
type BoxOption = { method: string; currency: string; balance: number | null };
type DueAnswer = { due: Due; payouts: Payout[]; lastBox: { method: string; currency: string } | null };
type Run = { month: number | string; year: number | string; status: string };

const boxKey = (box: { method: string; currency: string }) => `${box.method}|${box.currency}`;
const money = (value: number, currency = 'EGP') => (currency === 'EGP' ? fmtMoney(value) : `${value.toLocaleString('ar-EG-u-nu-latn')} ${currency}`);
const field = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm bg-white';
const PAYEE_LABEL: Record<Payee, string> = { employee: 'موظف', lecturer: 'محاضر' };

/**
 * «صرف» — one dialog for paying a salary or a lecturer's fees out of a cash box (api/lib/salaryPayout.js). From the HR employee list the person is already chosen; from the
 * accounts it asks first «موظف ولا محاضر؟», then the person from the matching list, then the month, the amount (what is owed by default) and the box (the one used last by default).
 * A month already paid is shown with what was paid and cannot be paid again; one key per opened dialog makes a double click pay once.
 */
export function SalaryPayoutDialog({ payee: fixedPayee = null, staffId = null, staffName = null, initialMonth = null, onClose, onDone }: {
  payee?: Payee | null; staffId?: string | null; staffName?: string | null; initialMonth?: string | null; onClose: () => void; onDone?: () => void;
}) {
  const [payee, setPayee] = useState<Payee | null>(fixedPayee);
  const [month, setMonth] = useState(initialMonth || cairoMonthOnly());
  const [people, setPeople] = useState<Person[]>([]);
  const [chosen, setChosen] = useState<string>(staffId || '');
  const [answer, setAnswer] = useState<DueAnswer | null>(null);
  const [boxes, setBoxes] = useState<BoxOption[]>([]);
  const [box, setBox] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<{ amount: number; after: number | null; repeated: boolean } | null>(null);
  // One key for this dialog: a second press on «صرف» (or a retry after a timeout) is answered with the first payout and pays nothing twice.
  const idempotencyKey = useRef(newIdempotencyKey());
  const inFlight = useRef(false);
  const [year, monthNumber] = month.split('-').map(Number);

  // The default month is the one the screen opened it for (the lecturers' tab), else the open payroll month: the newest approved run, else this month.
  useEffect(() => {
    let alive = true;
    if (!initialMonth) mysqlAdmin.adminGet<Run[]>('/admin/hr/payroll').then(runs => {
      const open = (Array.isArray(runs) ? runs : []).find(run => run.status === 'APPROVED');
      if (alive && open) setMonth(`${open.year}-${String(open.month).padStart(2, '0')}`);
    }, () => undefined);
    mysqlAdmin.adminGet<BoxOption[]>('/admin/finance/box-options').then(list => { if (alive) setBoxes(Array.isArray(list) ? list : []); }, () => undefined);
    return () => { alive = false; };
  }, [initialMonth]);

  useEffect(() => {
    if (!payee || staffId) return undefined;
    let alive = true;
    mysqlAdmin.adminGet<Person[]>(`/admin/hr/payouts/payees?payee=${payee}&month=${monthNumber}&year=${year}`).then(list => { if (alive) setPeople(Array.isArray(list) ? list : []); }, () => { if (alive) setPeople([]); });
    return () => { alive = false; };
  }, [payee, monthNumber, year, staffId]);

  useEffect(() => {
    if (!payee || !chosen) { setAnswer(null); return undefined; }
    let alive = true;
    setError('');
    mysqlAdmin.adminGet<DueAnswer>(`/admin/hr/payouts/due?payee=${payee}&staffId=${encodeURIComponent(chosen)}&month=${monthNumber}&year=${year}`).then(data => {
      if (!alive) return;
      setAnswer(data);
      setAmount(data.due.remaining > 0 ? String(data.due.remaining) : '');
    }, err => { if (alive) { setAnswer(null); setError(err instanceof Error ? err.message : 'تعذر تحميل المستحق'); } });
    return () => { alive = false; };
  }, [payee, chosen, monthNumber, year]);

  // The box used last when it holds the due currency, else the first box of that currency.
  useEffect(() => {
    if (!answer || box) return;
    const currency = answer.due.currency;
    const last = answer.lastBox && boxes.find(option => option.method === answer.lastBox?.method && option.currency === currency);
    const first = boxes.find(option => option.currency === currency);
    const pick = last || first;
    if (pick) setBox(boxKey(pick));
  }, [answer, boxes, box]);

  const currency = answer?.due.currency || 'EGP';
  const options = useMemo(() => boxes.filter(option => option.currency === currency), [boxes, currency]);
  const chosenBox = options.find(option => boxKey(option) === box) || null;
  const value = Number(String(amount).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[,،\s]/g, ''));
  const due = answer?.due || null;
  const tooMuchForBox = Boolean(chosenBox && chosenBox.balance !== null && value > chosenBox.balance);
  const ready = Boolean(payee && chosen && due?.payable && chosenBox && value > 0 && due && value <= due.remaining + 0.001 && !tooMuchForBox);

  const submit = async () => {
    if (inFlight.current || !payee || !chosenBox) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const done = await mysqlAdmin.adminPost<{ amount: number; after: number | null; repeated: boolean }>('/admin/hr/payouts', {
        payee, staffId: chosen, month: monthNumber, year, amount: value, method: chosenBox.method, currency: chosenBox.currency, note, idempotencyKey: idempotencyKey.current,
      });
      setReceipt({ amount: done.amount, after: done.after, repeated: Boolean(done.repeated) });
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الصرف');
    } finally { inFlight.current = false; setBusy(false); }
  };

  const personName = staffName || people.find(person => person.staffId === chosen)?.name || '';
  return (
    <Modal open onClose={onClose} size="md" title={payee ? `صرف ${payee === 'employee' ? 'مرتب' : 'أتعاب محاضر'}${personName ? ` — ${personName}` : ''}` : 'صرف'} icon={<Wallet size={16} />}>
      <div className="space-y-3 text-sm" dir="rtl">
        {receipt ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-3 font-bold text-emerald-800"><CheckCircle2 size={18} /> {receipt.repeated ? 'الصرف ده اتسجل قبل كده — مفيش حاجة اتأخدت تاني' : 'تم الصرف'}</p>
            <dl className="grid grid-cols-2 gap-2 rounded-xl border border-gray-200 p-3 text-xs">
              <dt className="text-gray-500">{payee === 'employee' ? 'الموظف' : 'المحاضر'}</dt><dd className="font-bold">{personName}</dd>
              <dt className="text-gray-500">الشهر</dt><dd className="font-bold">{monthNumber}/{year}</dd>
              <dt className="text-gray-500">المبلغ</dt><dd className="font-bold">{money(receipt.amount, currency)}</dd>
              <dt className="text-gray-500">الخزنة</dt><dd className="font-bold">{chosenBox?.method}</dd>
              {receipt.after !== null && <><dt className="text-gray-500">رصيد الخزنة بعد الصرف</dt><dd className="font-bold">{money(receipt.after, currency)}</dd></>}
            </dl>
            <p className="text-[11px] text-gray-500">اتسجل سطر إيصال في سجل النشاط وقيد محاسبي (مرتبات / نقدية).</p>
            <button type="button" onClick={onClose} className="rounded-lg bg-slate-700 px-4 py-2 text-xs font-bold text-white">تمام</button>
          </div>
        ) : (
          <>
            {!payee ? (
              <div className="space-y-2">
                <p className="text-sm font-bold text-gray-800">هو موظف ولا محاضر؟</p>
                <div className="grid grid-cols-2 gap-3">
                  {(['employee', 'lecturer'] as Payee[]).map(kind => (
                    <button key={kind} type="button" onClick={() => setPayee(kind)} className="flex flex-col items-center gap-1 rounded-xl border-2 border-gray-200 px-3 py-4 text-sm font-extrabold text-gray-800 hover:border-indigo-400 hover:bg-indigo-50">
                      <UserRound size={20} />{PAYEE_LABEL[kind]}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {!fixedPayee && <button type="button" onClick={() => { setPayee(null); setChosen(''); setAnswer(null); setBox(''); }} className="text-[11px] font-bold text-indigo-700">← غيّر (موظف / محاضر)</button>}
                {!staffId && (
                  <label className="block text-xs font-bold text-gray-600">{payee === 'employee' ? 'اختار الموظف من القايمة' : 'اختار المحاضر من القايمة'}
                    <select value={chosen} onChange={event => { setChosen(event.target.value); setBox(''); }} className={`${field} mt-1`}>
                      <option value="">— اختار —</option>
                      {people.map(person => (
                        <option key={person.staffId} value={person.staffId}>{person.name}{person.hasSlip ? ` — المتبقي ${person.remaining.toLocaleString('ar-EG-u-nu-latn')}` : ' — مفيش مستحق'}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block text-xs font-bold text-gray-600">الشهر
                  <input type="month" value={month} onChange={event => { if (event.target.value) { setMonth(event.target.value); setBox(''); } }} className={`${field} mt-1`} />
                </label>
                {due && (
                  <div className={`rounded-xl border px-3 py-2 text-xs ${due.payable ? 'border-indigo-200 bg-indigo-50 text-indigo-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                    {due.found ? (
                      <p className="font-bold">{payee === 'employee' ? 'صافي المرتب المعتمد' : 'الأتعاب المعتمدة'} {money(due.net, currency)} · اتصرف {money(due.paid, currency)} · المتبقي {money(due.remaining, currency)}</p>
                    ) : <p className="font-bold">{due.reason}</p>}
                    {!due.payable && due.found && due.reason && <p className="mt-1">{due.reason}</p>}
                    {payee === 'lecturer' && Number(due.waitingApproval) > 0 && <p className="mt-1">فيه أتعاب {money(Number(due.waitingApproval), currency)} لسه مستنية اعتماد (مش داخلة في الصرف).</p>}
                  </div>
                )}
                {answer && answer.payouts.length > 0 && (
                  <ul className="space-y-1 rounded-xl border border-gray-200 p-2 text-[11px] text-gray-600">
                    {answer.payouts.map(payout => (
                      <li key={payout.id} className={payout.voided ? 'line-through opacity-60' : ''}>{money(payout.amount, payout.currency)} من خزنة {payout.box} — {cairoDateOnly(payout.paidAt)}{payout.paidBy ? ` — ${payout.paidBy}` : ''}</li>
                    ))}
                  </ul>
                )}
                {due?.payable && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block text-xs font-bold text-gray-600">المبلغ ({currency === 'EGP' ? 'ج.م' : currency})
                        <input value={amount} onChange={event => setAmount(event.target.value)} readOnly={payee === 'lecturer'} inputMode="decimal" dir="ltr" className={`${field} mt-1 font-mono ${payee === 'lecturer' ? 'bg-gray-50' : ''}`} />
                      </label>
                      <label className="block text-xs font-bold text-gray-600">الخزنة اللي هتصرف منها
                        <select value={box} onChange={event => setBox(event.target.value)} className={`${field} mt-1`}>
                          <option value="">— اختار الخزنة —</option>
                          {options.map(option => <option key={boxKey(option)} value={boxKey(option)}>{option.method}{option.balance === null ? '' : ` — الرصيد ${option.balance.toLocaleString('ar-EG-u-nu-latn')}`}</option>)}
                        </select>
                      </label>
                    </div>
                    {tooMuchForBox && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-700">المبلغ أكبر من رصيد الخزنة ({chosenBox?.balance?.toLocaleString('ar-EG-u-nu-latn')}). اختار خزنة تانية أو ادخل فلوس الخزنة الأول.</p>}
                    <label className="block text-xs font-bold text-gray-600">ملاحظة (اختياري)
                      <input value={note} onChange={event => setNote(event.target.value)} className={`${field} mt-1`} />
                    </label>
                  </>
                )}
                {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
                <div className="flex gap-2">
                  <button type="button" disabled={busy || !ready} onClick={() => void submit()} className="flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-40">
                    {busy && <Loader2 size={12} className="animate-spin" />} صرف
                  </button>
                  <button type="button" onClick={onClose} className="rounded-lg border border-gray-200 px-4 py-2 text-xs text-gray-600">إلغاء</button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
