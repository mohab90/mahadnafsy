import React, { useEffect, useState } from 'react';
import { Trash2, UserX } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { branchLabel } from '../hr-sections/applicantLabels';

type Unheld = Awaited<ReturnType<typeof mysqlAdmin.listUnheldApplicants>>[number];

/** Which list a candidate belongs on: the employees' interviews or the lecturers'. */
export const unheldInGroup = (row: Pick<Unheld, 'applicant_type'>, group: 'staff' | 'teaching'): boolean =>
  (String(row.applicant_type || '').toUpperCase() === 'EMPLOYEE') === (group === 'staff');

/**
 * «لسه متقدّم — من غير طلب» (17 Dec 2026 live test). Every website application makes its candidate the moment it arrives; deleting the
 * application used to leave that candidate on no screen and with no delete. A deletion now takes the candidate too while it is still at
 * «applied» (api/lib/recruitmentLink.js); the ones left from before are listed here, to look at and remove. Shown only when there are any.
 */
const UnheldApplicants: React.FC<{
  group: 'staff' | 'teaching';
  version: number;
  canRemove: boolean;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}> = ({ group, version, canRemove, notify }) => {
  const [rows, setRows] = useState<Unheld[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mysqlAdmin.listUnheldApplicants()
      .then(list => { if (!cancelled) setRows(list.filter(row => unheldInGroup(row, group))); })
      .catch(() => { if (!cancelled) setRows([]); });
    return () => { cancelled = true; };
  }, [group, version]);

  if (!rows.length) return null;

  const remove = async (row: Unheld) => {
    if (!await confirmDialog(`حذف ${row.name} نهائيًا؟ طلبه اتمسح قبل كده، ومالوش انترفيو ولا تقييم.`)) return;
    setBusyId(row.id);
    try {
      await mysqlAdmin.deleteHrApplicant(row.id);
      setRows(current => current.filter(item => item.id !== row.id));
      notify('success', `اتمسح ${row.name}`);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر الحذف');
    } finally { setBusyId(null); }
  };

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3" dir="rtl">
      <h3 className="flex items-center gap-1.5 text-sm font-black text-amber-900">
        <UserX size={15} /> لسه متقدّم — من غير طلب ({rows.length.toLocaleString('ar-EG-u-nu-latn')})
      </h3>
      <p className="mt-0.5 text-[11px] text-amber-800">مرشحين طلبهم اتمسح من طلبات الانضمام وفضلوا هنا من غير ما حد يشتغل عليهم.</p>
      <ul className="mt-2 divide-y divide-amber-100">
        {rows.map(row => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
            <span className="min-w-0">
              <b className="text-gray-900">{row.name}</b>
              {(row.specialty || row.job_title) && <span className="text-gray-600"> · {row.job_title || row.specialty}</span>}
              {row.branch && <span className="text-gray-500"> · {branchLabel(row.branch)}</span>}
              {row.phone && <span className="text-gray-500" dir="ltr"> · {row.phone}</span>}
            </span>
            {canRemove && (
              <button onClick={() => { void remove(row); }} disabled={busyId === row.id}
                className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2 py-1 font-bold text-red-600 hover:bg-red-100 disabled:opacity-40">
                <Trash2 size={12} /> حذف
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

export default UnheldApplicants;
