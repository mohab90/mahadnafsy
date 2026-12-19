import { useEffect, useState } from 'react';
import { FileWarning } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useAccess } from '../../../../hooks/useAccess';

type Expiring = { id: string; staff_name: string; title: string; expiry_date: string; expired: boolean; daysLeft: number };

/** Employees' documents that ran out or will within a month (api/lib/documentExpiry.js). Nothing is drawn when there are none. */
export default function HrExpiringDocuments() {
  const { can } = useAccess();
  const allowed = can('view_staff_documents');
  const [rows, setRows] = useState<Expiring[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!allowed) return;
    mysqlAdmin.adminGet<Expiring[]>('/admin/hr/documents/expiring').then(list => setRows(Array.isArray(list) ? list : [])).catch(() => setFailed(true));
  }, [allowed]);

  if (failed) return <p role="alert" className="text-xs text-rose-700 mb-4">تعذر تحميل المستندات اللي بتنتهي</p>;
  if (!rows.length) return null;
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-4" data-testid="expiring-documents">
      <h3 className="font-bold text-amber-900 flex items-center gap-2 mb-2"><FileWarning size={17} /> مستندات محتاجة تجديد ({rows.length})</h3>
      <ul className="space-y-1 text-xs text-amber-900 max-h-60 overflow-y-auto">
        {rows.map(row => (
          <li key={row.id}>
            <span className="font-bold">{row.staff_name}</span> — {row.title}: {row.expired ? `انتهى ${row.expiry_date}` : `هينتهي ${row.expiry_date} (فاضل ${row.daysLeft} يوم)`}
          </li>
        ))}
      </ul>
    </div>
  );
}
