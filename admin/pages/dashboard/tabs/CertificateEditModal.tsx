import { useState } from 'react';
import { Modal } from '../../../../shared/ui/Modal';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { arabicReason } from '../../../lib/apiErrorText';

type CertificateEditRow = {
  id: string; subscriberName: string; courseTitle: string;
  /** What the certificate prints now, and what was changed on this certificate (null = as the sources say). */
  printed: { name: string | null; course: string | null; duration: string; trainer: string };
  edits: { nameEn: string | null; courseEn: string | null; duration: string | null; trainer: string | null };
};

/**
 * «زر تعديل للاسم او المدة او اي حاجه تخص الشهادة»: the name, the course, its
 * duration and the trainer exactly as they will print — changed for THIS
 * certificate only (the client's file and the course keep theirs; an emptied
 * field goes back to what they say). The distances on the pre-printed paper are the
 * institute's, set once in «مقاسات النموذج» (FormLayoutModal).
 */
export function CertificateEditModal({ row, onClose, onSaved, notify }: {
  row: CertificateEditRow;
  onClose: () => void;
  onSaved: () => void;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  // The field starts as what prints now, so the desk edits it rather than retyping it.
  const [nameEn, setNameEn] = useState(row.edits.nameEn ?? row.printed.name ?? '');
  const [courseEn, setCourseEn] = useState(row.edits.courseEn ?? row.printed.course ?? '');
  const [duration, setDuration] = useState(row.edits.duration ?? row.printed.duration ?? '');
  const [trainer, setTrainer] = useState(row.edits.trainer ?? row.printed.trainer ?? '');
  const [saving, setSaving] = useState(false);

  const field = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-200';
  const save = async () => {
    setSaving(true);
    try {
      // Only what the desk changed becomes this certificate's own (QA 63): a field left as it prints keeps following the client's file and
      // the course, so a later correction there still reaches this certificate. An edit already on the certificate stays as it was.
      const kept = (value: string, edit: string | null, printed: string | null) => (value === (edit ?? printed ?? '') ? (edit ?? '') : value);
      await mysqlAdmin.adminPut(`/admin/institute-certificates/${encodeURIComponent(row.id)}/edit`, {
        nameEn: kept(nameEn, row.edits.nameEn, row.printed.name),
        courseEn: kept(courseEn, row.edits.courseEn, row.printed.course),
        duration: kept(duration, row.edits.duration, row.printed.duration),
        trainer: kept(trainer, row.edits.trainer, row.printed.trainer),
      });
      notify('success', 'اتحفظ تعديل الشهادة');
      onSaved();
    } catch (error) {
      notify('error', arabicReason(error, 'تعذّر حفظ تعديل الشهادة'));
    } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title="تعديل الشهادة" subtitle={`${row.subscriberName} — ${row.courseTitle}`} size="md">
      <div className="space-y-3 text-sm" dir="rtl">
        <label className="block text-xs font-bold text-gray-700">الاسم على الشهادة (بالإنجليزي)
          <input value={nameEn} onChange={event => setNameEn(event.target.value)} dir="ltr" placeholder="MOHAMED AHMED ALI" className={`${field} mt-1`} />
        </label>
        <label className="block text-xs font-bold text-gray-700">اسم الكورس / الدبلومة (بالإنجليزي)
          <input value={courseEn} onChange={event => setCourseEn(event.target.value)} dir="ltr" placeholder="Clinical Psychology Diploma" className={`${field} mt-1`} />
        </label>
        <label className="block text-xs font-bold text-gray-700">مدة الكورس (بتتكتب تحت اسم الكورس)
          <input value={duration} onChange={event => setDuration(event.target.value)} dir="ltr" placeholder="60 Hours" className={`${field} mt-1`} />
        </label>
        <label className="block text-xs font-bold text-gray-700">اسم المحاضر (بيظهر في شهادة العميل — في طباعة السيستم بيتساب فاضي)
          <input value={trainer} onChange={event => setTrainer(event.target.value)} className={`${field} mt-1`} />
        </label>
        <p className="text-[11px] text-gray-400">التعديل ده على الشهادة دي بس — ملف العميل والكورس زي ما هم. امسح الخانة وهترجع للأصل.</p>
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 rounded-xl border border-gray-200 py-2 text-sm hover:bg-gray-50">إلغاء</button>
          <button disabled={saving} onClick={() => void save()} className="flex-1 rounded-xl bg-amber-600 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50">
            {saving ? '⏳…' : 'حفظ التعديل'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
