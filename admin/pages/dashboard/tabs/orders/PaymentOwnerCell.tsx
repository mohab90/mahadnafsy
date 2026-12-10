import { useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useSiteData } from '../../../../context/SiteDataContext';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «تبع مين»: the sales rep or collection officer a payment counts for (api/lib/paymentKinds.js kindsAndOwners), and — for the administration — «غيّر», which gives it
 * to someone else for that month's bonus and target (REASSIGN_BOOKING, the bonus screen's own change). 10 Dec 2026, the owner: «ضيف عمود اسم السيلز او التحصيل اللى الدفعه
 * تبعه ... واقدر اعمل تعديل الدفعه تتحسب لمين لو محسوبه غلط».
 */
export function PaymentOwnerCell({ paymentId, day, ownerId, ownerName, reassigned, canChange, notify, onChanged }: {
  paymentId: string | null; day: string; ownerId?: string; ownerName?: string; reassigned?: boolean; canChange: boolean; notify: Notify; onChanged: () => void;
}) {
  const { staffMembers } = useSiteData();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const people = staffMembers
    .filter(member => member.status !== 'inactive' && /sales|collection|online_manager|daqqi/i.test(String(member.role || '')))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));

  const save = async () => {
    if (!paymentId || !to || !reason.trim()) return;
    setSaving(true);
    try {
      await mysqlAdmin.adminPost('/admin/hr/bonus-adjustments', { month: day.slice(0, 7), kind: 'REASSIGN_BOOKING', paymentId, toStaffId: to, reason: reason.trim() });
      notify('success', 'اتنقلت الدفعة — بتتحسب له في المكافأة والتارجيت');
      setOpen(false); setTo(''); setReason('');
      onChanged();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر نقل الدفعة');
    } finally { setSaving(false); }
  };

  return (
    <div className="text-[10px]">
      <span data-testid="payment-owner" className="font-bold text-gray-800">{ownerName || '—'}</span>
      {reassigned && <span className="mr-1 rounded-full bg-amber-50 px-1 text-[9px] font-bold text-amber-700" title="الإدارة نقلتها">منقولة</span>}
      {canChange && paymentId && !open && (
        <button type="button" onClick={() => { setOpen(true); setTo(ownerId || ''); }} className="mt-0.5 block w-full rounded border border-indigo-200 px-1 py-0.5 font-bold text-indigo-700 hover:bg-indigo-50">غيّر</button>
      )}
      {open && (
        <div className="mt-1 space-y-1 text-right">
          <select value={to} onChange={event => setTo(event.target.value)} aria-label="تتحسب لمين" className="w-full rounded border border-gray-200 px-1 py-0.5">
            <option value="">— اختار —</option>
            {people.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
          <input value={reason} onChange={event => setReason(event.target.value)} placeholder="السبب" aria-label="سبب النقل" className="w-full rounded border border-gray-200 px-1 py-0.5" />
          <div className="flex gap-1">
            <button type="button" disabled={saving || !to || to === ownerId || !reason.trim()} onClick={() => { void save(); }}
              className="flex-1 rounded bg-indigo-600 px-1 py-0.5 font-bold text-white disabled:opacity-50">حفظ</button>
            <button type="button" onClick={() => setOpen(false)} className="px-1 text-gray-500">إلغاء</button>
          </div>
        </div>
      )}
    </div>
  );
}
