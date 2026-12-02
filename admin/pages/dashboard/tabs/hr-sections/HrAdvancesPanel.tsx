import { useCallback, useEffect, useRef, useState } from 'react';
import { refetchShown } from '../../../../lib/refetchShown';
import { adminAuthHeaders } from '../../../../lib/adminAuthHeaders';
import { cairoMonthStart } from '../../../../../shared/cairoDate';
import PayFromBoxSelect from './PayFromBoxSelect';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type Advance = {
  id: string;
  staff_name: string;
  amount: number;
  recovered_amount?: number | string;
  currency: string;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'DISBURSED' | 'DEDUCTED' | 'REJECTED' | 'CANCELLED';
  deduct_month: number | null;
  deduct_year: number | null;
  created_at: string;
};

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
  const listPath = financeMode ? '/api/admin/finance/salary-advances' : '/api/admin/hr/advances';
  const [busy, setBusy] = useState('');
  const [payBox, setPayBox] = useState('');

  // After a decision the list is read again as long as it was on screen (lib/refetchShown.ts).
  const shownRef = useRef(0);
  shownRef.current = rows.length;
  const load = useCallback(async () => {
    try {
      const read = await refetchShown(async (offset, limit) => {
        const response = await fetch(`${listPath}?paged=1&limit=${limit}&offset=${offset}`, { credentials: 'include', headers: adminAuthHeaders() });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'تعذر تحميل السلف');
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

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-bold text-gray-900">{financeMode ? 'سلف جاهزة للصرف' : 'دورة السلف المحاسبية'}</h3>
          <p className="mt-1 text-xs text-gray-500">HR يعتمد، والحسابات تصرف بقيد مستقل، والخصم يتم فقط مع مسير مدفوع.</p>
        </div>
        {!financeMode && <label className="text-xs text-gray-500">
          شهر الخصم
          <input type="month" value={deductPeriod} onChange={event => setDeductPeriod(event.target.value)}
            className="mr-2 rounded-lg border border-gray-200 px-2 py-1.5 text-sm"/>
        </label>}
      </div>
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
              <div className="font-black text-gray-800">{Number(advance.amount).toLocaleString('ar-EG-u-nu-latn')} {advance.currency}</div>
              {(advance.status === 'DISBURSED' || advance.status === 'DEDUCTED') && (
                // 11 Nov 2026: what the paid payroll runs took back so far, and what is still owed — an advance the salary could not carry comes round in the next run.
                <div className="text-xs text-gray-600">اتسدد {Number(advance.recovered_amount || 0).toLocaleString('ar-EG-u-nu-latn')} — باقي {Math.max(0, Number(advance.amount) - Number(advance.recovered_amount || 0)).toLocaleString('ar-EG-u-nu-latn')} {advance.currency}</div>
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
