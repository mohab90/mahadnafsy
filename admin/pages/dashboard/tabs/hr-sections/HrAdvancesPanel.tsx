import { useCallback, useEffect, useRef, useState } from 'react';
import { refetchShown } from '../../../../lib/refetchShown';
import { adminAuthHeaders } from '../../../../lib/adminAuthHeaders';
import { cairoMonthStart } from '../../../../../shared/cairoDate';
import PayFromBoxSelect from './PayFromBoxSelect';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { useSiteData } from '../../../../context/SiteDataContext';
import { isLecturerRole } from '../../../../../shared/staffDepartment';

const money = (value: number) => (Math.round(value * 100) / 100).toLocaleString('ar-EG-u-nu-latn');

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type Advance = {
  id: string;
  staff_name: string;
  amount: number;
  recovered_amount?: number | string;
  /** The months the advance is split over (8 Dec 2026); 1 = all in the deduction month. */
  installments?: number | string;
  currency: string;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'DISBURSED' | 'DEDUCTED' | 'REJECTED' | 'CANCELLED';
  deduct_month: number | null;
  deduct_year: number | null;
  created_at: string;
};

/** What was paid out, what came back, what is still owed — one currency (GET …advances?paged=1, routes/hr/records.js#advanceFigures). */
type AdvanceFigure = { currency: string; count: number; amount: number; paid: number; remaining: number };
type OwedByStaff = AdvanceFigure & { staffId: string; staffName: string };

const LABELS: Record<Advance['status'], string> = {
  PENDING: 'بانتظار HR',
  APPROVED: 'بانتظار الصرف',
  DISBURSED: 'تم الصرف / بانتظار الخصم',
  DEDUCTED: 'تم الخصم',
  REJECTED: 'مرفوض',
  CANCELLED: 'اتلغت قبل الصرف',
};

export default function HrAdvancesPanel({
  notify,
  canDisburse,
  financeMode = false,
}: {
  notify: Notify;
  canDisburse: boolean;
  financeMode?: boolean;
}) {
  const [deductPeriod, setDeductPeriod] = useState(() => cairoMonthStart(-1).slice(0, 7));
  const [rows, setRows] = useState<Advance[]>([]);
  // A page at a time with the total from the database (GET /admin/hr/advances and /admin/finance/salary-advances with ?paged=1).
  const [total, setTotal] = useState(0);
  // 18 Dec 2026, the owner: «اجمالى السلفة و المبلغ الى اندفع منها و المتبقى منها دا مهم جدا في الحسابات». Over every advance, not the page on screen.
  const [figures, setFigures] = useState<{ summary: AdvanceFigure[]; owedByStaff: OwedByStaff[] }>({ summary: [], owedByStaff: [] });
  const [showOwed, setShowOwed] = useState(false);
  const listPath = financeMode ? '/api/admin/finance/salary-advances' : '/api/admin/hr/advances';
  const [busy, setBusy] = useState('');
  const [payBox, setPayBox] = useState('');
  // «اضافه سلفه موظف» (owner, 2 Dec 2026): HR or the administration records an advance for the employee they pick. It waits for approval like any other —
  // the server's rules hold (the ceiling, and nobody approves what they raised unless they hold the owner's powers and it is not a large one).
  const { staffMembers } = useSiteData();
  const employees = (staffMembers || []).filter(member => member.status === 'active' && !isLecturerRole(member.role));
  const [draft, setDraft] = useState<{ staffId: string; amount: string; currency: string; reason: string; installments: string } | null>(null);

  // After a decision the list is read again as long as it was on screen (lib/refetchShown.ts).
  const shownRef = useRef(0);
  shownRef.current = rows.length;
  const load = useCallback(async () => {
    try {
      const read = await refetchShown(async (offset, limit) => {
        const response = await fetch(`${listPath}?paged=1&limit=${limit}&offset=${offset}`, { credentials: 'include', headers: adminAuthHeaders() });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'تعذر تحميل السلف');
        if (offset === 0) setFigures({ summary: Array.isArray(payload.summary) ? payload.summary : [], owedByStaff: Array.isArray(payload.owedByStaff) ? payload.owedByStaff : [] });
        return { rows: Array.isArray(payload.rows) ? payload.rows as Advance[] : [], total: Number(payload.total) || 0 };
      }, shownRef.current, 50);
      setRows(read.rows);
      setTotal(read.total);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل السلف');
    }
  }, [listPath, notify]);

  const loadMore = async () => {
    try {
      const response = await fetch(`${listPath}?paged=1&limit=50&offset=${rows.length}`, { credentials: 'include', headers: adminAuthHeaders() });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'تعذر تحميل السلف');
      setRows(current => [...current, ...(Array.isArray(payload.rows) ? payload.rows : [])]);
      setTotal(Number(payload.total) || 0);
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل السلف'); }
  };

  useEffect(() => { load(); }, [load]);

  const changeStatus = async (advance: Advance, status: 'APPROVED' | 'REJECTED' | 'CANCELLED') => {
    setBusy(advance.id);
    try {
      const [year, month] = deductPeriod.split('-').map(Number);
      const response = await fetch(`/api/admin/hr/advances/${advance.id}/status`, {
        method: 'PUT',
        credentials: 'include',
        headers: adminAuthHeaders(true),
        body: JSON.stringify({ status, deduct_month: month, deduct_year: year }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'تعذر تحديث السلفة');
      notify('success', status === 'APPROVED' ? 'تم اعتماد السلفة' : status === 'CANCELLED' ? 'السلفة اتلغت' : 'تم رفض السلفة');
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحديث السلفة');
    } finally {
      setBusy('');
    }
  };

  const disburse = async (advance: Advance) => {
    if (!payBox) { notify('error', 'اختار الخزنة اللي السلفة هتتصرف منها'); return; }
    setBusy(advance.id);
    try {
      const response = await fetch(`/api/admin/hr/advances/${advance.id}/disburse`, {
        method: 'PUT',
        credentials: 'include',
        headers: adminAuthHeaders(true),
        body: JSON.stringify({ box: payBox, currency: advance.currency }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'تعذر صرف السلفة');
      notify('success', `تم صرف السلفة وترحيل القيد رقم ${payload.journal_entry_id}`);
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر صرف السلفة');
    } finally {
      setBusy('');
    }
  };

  const addAdvance = async () => {
    if (!draft) return;
    const amount = Number(draft.amount);
    if (!draft.staffId || !Number.isFinite(amount) || amount <= 0) { notify('error', 'اختار الموظف واكتب مبلغ السلفة'); return; }
    const [year, month] = deductPeriod.split('-').map(Number);
    setBusy('new');
    try {
      const response = await fetch('/api/admin/hr/advances', {
        method: 'POST', credentials: 'include', headers: adminAuthHeaders(true),
        body: JSON.stringify({ staff_id: draft.staffId, amount, currency: draft.currency, reason: draft.reason.trim() || null, deduct_month: month || null, deduct_year: year || null, installments: Number(draft.installments) || 1 }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'تعذر تسجيل السلفة');
      notify('success', 'السلفة اتسجلت وبتستنى الاعتماد');
      setDraft(null);
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تسجيل السلفة');
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-bold text-gray-900">{financeMode ? 'سلف جاهزة للصرف' : 'دورة السلف المحاسبية'}</h3>
          <p className="mt-1 text-xs text-gray-500">HR يعتمد، والحسابات تصرف بقيد مستقل، والخصم يتم فقط مع مسير مدفوع.</p>
        </div>
        {!financeMode && <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-gray-500">
            شهر الخصم
            <input type="month" value={deductPeriod} onChange={event => setDeductPeriod(event.target.value)}
              className="mr-2 rounded-lg border border-gray-200 px-2 py-1.5 text-sm"/>
          </label>
          <button type="button" onClick={() => setDraft(current => current ? null : { staffId: '', amount: '', currency: 'EGP', reason: '', installments: '1' })}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">+ سلفة لموظف</button>
        </div>}
      </div>
      {figures.summary.length > 0 && (
        <div className="mb-4 space-y-2">
          {figures.summary.map(figure => (
            <div key={figure.currency} className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div className="text-[11px] font-bold text-slate-500">إجمالي السلف اللي اتصرفت ({figure.count})</div>
                <div className="text-lg font-black text-slate-800">{money(figure.amount)} {figure.currency}</div>
              </div>
              <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3">
                <div className="text-[11px] font-bold text-emerald-700">اللي اتسدد منها</div>
                <div className="text-lg font-black text-emerald-800">{money(figure.paid)} {figure.currency}</div>
              </div>
              <div className="rounded-xl border border-amber-100 bg-amber-50 p-3">
                <div className="text-[11px] font-bold text-amber-700">المتبقي على الموظفين</div>
                <div className="text-lg font-black text-amber-800">{money(figure.remaining)} {figure.currency}</div>
              </div>
            </div>
          ))}
          {figures.owedByStaff.length > 0 && (
            <div className="rounded-xl border border-gray-100">
              <button type="button" onClick={() => setShowOwed(open => !open)} className="flex w-full items-center justify-between px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50">
                <span>المتبقي على كل موظف ({figures.owedByStaff.length})</span><span>{showOwed ? 'إخفاء' : 'عرض'}</span>
              </button>
              {showOwed && (
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500"><tr><th className="p-2 text-right">الموظف</th><th className="p-2 text-right">إجمالي السلف</th><th className="p-2 text-right">اتسدد</th><th className="p-2 text-right">باقي</th><th className="p-2 text-right">نسبة السداد</th></tr></thead>
                  <tbody>
                    {figures.owedByStaff.map(row => (
                      <tr key={`${row.staffId}-${row.currency}`} className="border-t border-gray-100">
                        <td className="p-2 font-bold text-gray-800">{row.staffName}{row.count > 1 ? ` (${row.count} سلف)` : ''}</td>
                        <td className="p-2">{money(row.amount)} {row.currency}</td>
                        <td className="p-2 text-emerald-700">{money(row.paid)}</td>
                        <td className="p-2 font-black text-amber-700">{money(row.remaining)}</td>
                        <td className="p-2"><div className="h-1.5 w-24 rounded-full bg-gray-100"><div className="h-1.5 rounded-full bg-emerald-500" style={{ width: `${row.amount > 0 ? Math.min(100, Math.round(row.paid / row.amount * 100)) : 0}%` }} /></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
      {!financeMode && draft && (
        <div className="mb-4 grid gap-2 rounded-xl border border-emerald-100 bg-emerald-50/50 p-3 text-sm sm:grid-cols-[2fr_1fr_auto_auto_2fr_auto]">
          <select aria-label="الموظف" value={draft.staffId} onChange={event => setDraft({ ...draft, staffId: event.target.value })} className="rounded-lg border border-gray-200 px-2 py-1.5">
            <option value="">اختار الموظف</option>
            {employees.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
          <input aria-label="المبلغ" type="number" min="1" inputMode="decimal" placeholder="المبلغ" value={draft.amount} onChange={event => setDraft({ ...draft, amount: event.target.value })} className="rounded-lg border border-gray-200 px-2 py-1.5"/>
          <select aria-label="العملة" value={draft.currency} onChange={event => setDraft({ ...draft, currency: event.target.value })} className="rounded-lg border border-gray-200 px-2 py-1.5">
            <option value="EGP">EGP</option><option value="SAR">SAR</option><option value="USD">USD</option>
          </select>
          <label className="flex items-center gap-1 text-xs text-gray-600">تتقسط على
            <select aria-label="عدد شهور التقسيط" value={draft.installments} onChange={event => setDraft({ ...draft, installments: event.target.value })} className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
              {Array.from({ length: 12 }, (_, index) => index + 1).map(count => <option key={count} value={count}>{count === 1 ? 'شهر واحد' : `${count} شهور`}</option>)}
            </select>
            {Number(draft.installments) > 1 && Number(draft.amount) > 0 && <span className="whitespace-nowrap">= {money(Number(draft.amount) / Number(draft.installments))} في الشهر</span>}
          </label>
          <input aria-label="السبب" placeholder="السبب" value={draft.reason} onChange={event => setDraft({ ...draft, reason: event.target.value })} className="rounded-lg border border-gray-200 px-2 py-1.5"/>
          <button type="button" disabled={busy === 'new' || !draft.staffId || !(Number(draft.amount) > 0)} onClick={() => void addAdvance()}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">تسجيل</button>
        </div>
      )}
      {rows.length === 0 ? (
        <div className="py-5 text-center text-sm text-gray-400">لا توجد طلبات سلف</div>
      ) : (
        <div className="space-y-2">
          {rows.map(advance => (
            <div key={advance.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm">
              <div className="min-w-48 flex-1">
                <div className="font-bold text-gray-900">{advance.staff_name}</div>
                <div className="text-xs text-gray-500">{advance.reason || 'بدون سبب مسجل'}</div>
              </div>
              <div className="font-black text-gray-800">{money(Number(advance.amount))} {advance.currency}</div>
              {/* 8 Dec 2026: an advance split over months shows each month's instalment and the months, from the deduction month. */}
              {Number(advance.installments) > 1 && (
                <div className="text-xs text-indigo-700">قسط {money(Number(advance.amount) / Number(advance.installments))} × {Number(advance.installments)} شهور{advance.deduct_month ? ` من ${advance.deduct_month}/${advance.deduct_year}` : ''}</div>
              )}
              {(advance.status === 'DISBURSED' || advance.status === 'DEDUCTED') && (
                // 11 Nov 2026: what the paid payroll runs took back so far, and what is still owed — an advance the salary could not carry comes round in the next run.
                <div className="text-xs text-gray-600">اتسدد {money(Number(advance.recovered_amount || 0))} — باقي {money(Math.max(0, Number(advance.amount) - Number(advance.recovered_amount || 0)))} {advance.currency}</div>
              )}
              <span className="rounded-full bg-white px-2 py-1 text-xs font-bold text-gray-600">{LABELS[advance.status]}</span>
              {!financeMode && advance.status === 'PENDING' && (
                <div className="flex gap-2">
                  <button disabled={busy === advance.id || !deductPeriod} onClick={() => changeStatus(advance, 'APPROVED')}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">اعتماد</button>
                  <button disabled={busy === advance.id} onClick={() => changeStatus(advance, 'REJECTED')}
                    className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50">رفض</button>
                </div>
              )}
              {/* An approved advance not paid out yet can be called off (2 Dec 2026). */}
              {!financeMode && advance.status === 'APPROVED' && (
                <button disabled={busy === advance.id} onClick={async () => { if (await confirmDialog('إلغاء السلفة دي قبل صرفها؟')) void changeStatus(advance, 'CANCELLED'); }}
                  className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50">إلغاء السلفة</button>
              )}
              {advance.status === 'APPROVED' && canDisburse && (
                <PayFromBoxSelect currency={advance.currency} value={payBox} onChange={setPayBox} />
              )}
              {advance.status === 'APPROVED' && canDisburse && (
                <button disabled={busy === advance.id || !payBox} onClick={() => disburse(advance)}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">صرف وترحيل القيد</button>
              )}
            </div>
          ))}
        </div>
      )}
      {rows.length < total && (
        <div className="flex justify-center">
          <button type="button" onClick={() => void loadMore()} className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50">
            عرض تانيين — معروض {rows.length.toLocaleString('ar-EG-u-nu-latn')} من {total.toLocaleString('ar-EG-u-nu-latn')}
          </button>
        </div>
      )}
    </section>
  );
}
