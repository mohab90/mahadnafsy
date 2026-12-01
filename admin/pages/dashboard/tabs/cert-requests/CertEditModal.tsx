// «تعديل شهادة»: the managers' edit of a request — names, type, course, nationality, the figures and the note. The edit is logged in the client's history by name.
import type React from 'react';
import { Pencil } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import type { Course } from '../../../../types';
import { useSiteData } from '../../../../context/SiteDataContext';
import { NATIONALITIES, type CertRow, type EditDraft } from './certRequestModel';

const input = 'mt-1 w-full rounded-xl border border-gray-300 px-3 py-2 text-sm';

type Props = {
  row: CertRow;
  draft: EditDraft;
  onDraft: (draft: EditDraft) => void;
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
  types: Array<{ key: string; label: string }>;
  courses: Course[];
  parties: string[];
};

export function CertEditModal({ row, draft: d, onDraft, onClose, onSave, saving, types, courses, parties }: Props) {
  const { bundles } = useSiteData();
  const set = (key: keyof EditDraft) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    onDraft({ ...d, [key]: event.target.value });
  return (
    <Modal open onClose={onClose} size="lg" title={`تعديل شهادة — ${row.subscriberName}`}
      icon={<Pencil size={16} className="text-indigo-600" />}
      footer={(
        <>
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-bold border border-gray-200 text-gray-600">إلغاء</button>
          <button disabled={saving} onClick={onSave}
            className="px-5 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">حفظ التعديل</button>
        </>
      )}>
      <div className="grid grid-cols-1 gap-3 text-xs font-bold text-gray-600 sm:grid-cols-2">
        <label>الاسم بالعربي<input value={d.nameAr} onChange={set('nameAr')} className={input} /></label>
        <label>الاسم بالإنجليزي<input value={d.nameEn} onChange={set('nameEn')} dir="ltr" className={input} /></label>
        <label>نوع الشهادة
          <select value={d.type} onChange={set('type')} className={input}>
            {types.map(({ key, label }) => <option key={key} value={key.toUpperCase()}>{label}</option>)}
          </select>
        </label>
        <label>اسم الشهادة (لو «أخرى»)<input value={d.customName} onChange={set('customName')} className={input} /></label>
        <label>الكورس
          <select value={d.courseId} onChange={set('courseId')} className={input}>
            <option value="">—</option>
            {bundles.map(bundle => <option key={bundle.id} value={bundle.id}>مسار: {bundle.title}</option>)}
            {courses.map(course => <option key={course.id} value={course.id}>{course.titleAr || course.title}</option>)}
          </select>
        </label>
        <label>الجنسية
          <select value={d.nationality} onChange={set('nationality')} className={input}>
            <option value="">—</option>
            {Object.entries(NATIONALITIES).map(([key, label]) => <option key={key} value={key.toUpperCase()}>{label}</option>)}
          </select>
        </label>
        <label>رقم البطاقة<input value={d.idNumber} onChange={set('idNumber')} dir="ltr" className={input} /></label>
        <label>جهة التحصيل
          <input value={d.collectionParty} onChange={set('collectionParty')} list="cert-parties" placeholder="خزنة الدقي، فودافون كاش …" className={input} />
          <datalist id="cert-parties">{parties.map(party => <option key={party} value={party} />)}</datalist>
        </label>
        <label>السعر ({row.currency})<input type="number" min="0" value={d.price} onChange={set('price')} className={input} /></label>
        <label>المدفوع (قبل السيستم)<input type="number" min="0" value={d.paidAmount} onChange={set('paidAmount')} className={input} /></label>
        <label className="sm:col-span-2">ملاحظات
          <textarea value={d.adminNote} onChange={set('adminNote')} rows={3} className={input} />
        </label>
        {row.note && (
          <p className="sm:col-span-2 rounded-xl bg-gray-50 p-2 text-[11px] font-normal leading-5 text-gray-500">{row.note}</p>
        )}
        <p className="sm:col-span-2 text-[11px] font-normal text-gray-400">السعر والمدفوع بيتعدلوا هنا لو مفيش دفعة مربوطة بالشهادة — لو فيه، بيتعدلوا من الدفعة نفسها. التعديل بيتسجل في هيستوري العميل باسمك.</p>
      </div>
    </Modal>
  );
}
