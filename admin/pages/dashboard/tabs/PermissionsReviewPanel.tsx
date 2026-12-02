import { useEffect, useState } from 'react';
import { apiFetch } from '../../../lib/api/transport';

// «مراجعة الصلاحيات» (2 Dec 2026): who can take data out or move money — read only. A right is changed on the employee's own permissions screen, by the owner.
// A right outside what the job gives is marked: it was set by hand on that employee.

type Right = { key: string; label: string };
type Row = { id: string; name: string; role: string; everything: boolean; held: string[]; beyondRole: string[] };

export default function PermissionsReviewPanel() {
  const [data, setData] = useState<{ rights: Right[]; rows: Row[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    apiFetch<{ rights: Right[]; rows: Row[] }>('/admin/permissions-review', {}, true).then(setData).catch(() => setFailed(true));
  }, []);
  if (failed) return <p className="p-4 text-sm font-bold text-rose-700">تعذّر تحميل مراجعة الصلاحيات — حدّث الصفحة.</p>;
  if (!data) return <p className="p-4 text-sm text-gray-500">بيحمّل…</p>;
  return (
    <div className="space-y-2 p-2">
      <p className="text-xs text-gray-600">مين يقدر يصدّر بيانات أو يحرّك فلوس. العلامة الحمرا: صلاحية متضافة للموظف بالإيد زيادة عن وظيفته. للعرض بس — التعديل من صفحة صلاحيات الموظف.</p>
      <div className="overflow-x-auto rounded-xl border border-gray-200">
        <table className="min-w-full text-xs">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-2 py-1 text-right">الموظف</th>
              <th className="px-2 py-1 text-right">الوظيفة</th>
              {data.rights.map(right => <th key={right.key} className="px-2 py-1 text-center">{right.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.rows.map(row => (
              <tr key={row.id} className="border-t border-gray-100">
                <td className="px-2 py-1 font-bold">{row.name}{row.everything && <span className="mr-1 rounded bg-gray-200 px-1 text-[10px]">كل الصلاحيات</span>}</td>
                <td className="px-2 py-1">{row.role}</td>
                {data.rights.map(right => (
                  <td key={right.key} className="px-2 py-1 text-center">
                    {row.held.includes(right.key) ? <span className={row.beyondRole.includes(right.key) ? 'font-bold text-rose-700' : 'text-emerald-700'}>✓</span> : ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
