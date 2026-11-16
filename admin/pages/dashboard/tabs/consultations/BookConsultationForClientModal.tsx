import { useMemo, useState } from 'react';
import { CalendarPlus, Loader2 } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { ConsultationItem, Therapist } from '../../../../types';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

const SESSION_TYPES: { key: 'individual' | 'couple' | 'family'; label: string }[] = [
  { key: 'individual', label: 'فردية' },
  { key: 'couple', label: 'زوجية' },
  { key: 'family', label: 'أسرية' },
];

/**
 * «حجز استشارة لعميل»: a client rings customer service to book a consultation (16 Nov 2026 full test: the desk had no way to). The booking goes through the same route and
 * rules as every booking — a real phone, an active therapist who gives consultations, a day that has not passed — and waits «في الانتظار» for the desk to confirm.
 */
export function BookConsultationForClientModal({ therapists, notify, onClose, onCreated }: {
  therapists: Therapist[];
  notify: NotifyFn;
  onClose: () => void;
  onCreated: (item: ConsultationItem) => void;
}) {
  const today = cairoDateOnly();
  // Only a therapist who gives consultations can be booked.
  const bookable = useMemo(() => therapists.filter(therapist => therapist.consultationSettings?.enabled), [therapists]);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [therapistId, setTherapistId] = useState('');
  const [sessionDate, setSessionDate] = useState('');
  const [sessionType, setSessionType] = useState<'individual' | 'couple' | 'family'>('individual');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const problem = !clientName.trim() ? 'اكتب اسم العميل'
    : !clientPhone.trim() ? 'اكتب رقم تليفون العميل'
      : !therapistId ? 'اختار المعالج'
        : !sessionDate ? 'اختار اليوم'
          : sessionDate < today ? 'اليوم ده عدّى'
            : '';

  const save = async () => {
    if (problem || saving) return;
    setSaving(true);
    setError('');
    try {
      const therapist = bookable.find(item => item.id === therapistId);
      const result = await mysqlAdmin.adminPost<{ id: string }>('/admin/consultations', {
        clientName: clientName.trim(), clientPhone: clientPhone.trim(), clientEmail: clientEmail.trim(),
        therapistId, therapistName: therapist?.name, sessionDate, sessionType, status: 'pending', notes: notes.trim(),
      });
      notify('success', 'اتسجّل الحجز وبانتظار التأكيد');
      onCreated({
        id: result.id, clientName: clientName.trim(), clientPhone: clientPhone.trim(), clientEmail: clientEmail.trim(),
        therapistId, therapistName: therapist?.name, sessionDate, sessionType, status: 'pending', notes: notes.trim(),
        createdAt: new Date().toISOString(),
      } as unknown as ConsultationItem);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذّر تسجيل الحجز');
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-blue-400 focus:outline-none';
  const label = 'mb-1 block text-xs font-bold text-gray-600';
  return (
    <Modal open onClose={onClose} title="حجز استشارة لعميل" subtitle="العميل اتصل وعايز يحجز — الحجز بيستنى تأكيدك" icon={<CalendarPlus size={18} className="text-blue-600" />} size="md">
      <div className="space-y-3 p-4" dir="rtl">
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={label}>اسم العميل *</label><input value={clientName} onChange={event => setClientName(event.target.value)} className={field} /></div>
          <div><label className={label}>تليفون العميل *</label><input value={clientPhone} onChange={event => setClientPhone(event.target.value)} dir="ltr" inputMode="tel" className={`${field} font-mono`} /></div>
          <div className="sm:col-span-2"><label className={label}>الإيميل (اختياري)</label><input value={clientEmail} onChange={event => setClientEmail(event.target.value)} dir="ltr" className={field} /></div>
          <div>
            <label className={label}>المعالج *</label>
            <select value={therapistId} onChange={event => setTherapistId(event.target.value)} className={field}>
              <option value="">— اختار المعالج —</option>
              {bookable.map(therapist => <option key={therapist.id} value={therapist.id}>{therapist.name}</option>)}
            </select>
            {bookable.length === 0 && <p className="mt-1 text-[11px] font-bold text-amber-700">مفيش معالج متفعّل له الاستشارات — فعّله من «إعدادات الاستشارات».</p>}
          </div>
          <div><label className={label}>اليوم *</label><input type="date" min={today} value={sessionDate} onChange={event => setSessionDate(event.target.value)} className={field} /></div>
          <div>
            <label className={label}>نوع الجلسة</label>
            <select value={sessionType} onChange={event => setSessionType(event.target.value as typeof sessionType)} className={field}>
              {SESSION_TYPES.map(type => <option key={type.key} value={type.key}>{type.label}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2"><label className={label}>ملاحظات</label><textarea value={notes} onChange={event => setNotes(event.target.value)} rows={2} className={`${field} resize-none`} /></div>
        </div>
        {(error || problem) && <p role="alert" className="text-xs font-bold text-red-600">{error || problem}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-gray-600">إلغاء</button>
          <button type="button" onClick={() => { void save(); }} disabled={Boolean(problem) || saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} احجز
          </button>
        </div>
      </div>
    </Modal>
  );
}
