import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../../types';
import { API, errorText, type StatRow } from './waTypes';

/** «عدّاد الرسايل»: the messages of the last seven days, per day (and per employee when the account sees the team). */
export default function StatsPanel({ notify }: { notify: NotifyFn }) {
  const [data, setData] = useState<{ rows: StatRow[]; everyone: boolean } | null>(null);
  useEffect(() => {
    mysqlAdmin.adminGet<{ rows: StatRow[]; everyone: boolean }>(`${API}/stats`).then(setData, error => notify('error', errorText(error)));
  }, [notify]);
  if (!data) return <div className="flex justify-center py-6"><Loader2 className="animate-spin text-green-600" /></div>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <h3 className="mb-3 font-bold text-gray-800">الرسايل — آخر 7 أيام{data.everyone ? ' (كل الفريق)' : ''}</h3>
      {data.rows.length === 0 ? <p className="text-sm text-gray-400">مفيش رسايل في الفترة دي.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-right text-xs text-gray-500">
            <th className="py-1">اليوم</th>{data.everyone && <th>الموظف</th>}
            <th>اتبعتت من السيستم</th><th>اتبعتت من الموبايل</th><th>وصلت</th>
          </tr></thead>
          <tbody>
            {data.rows.map(row => (
              <tr key={`${row.staffId}-${row.day}`} className="border-t border-gray-50">
                <td className="py-1.5">{row.day}</td>{data.everyone && <td>{row.staffName || row.staffId}</td>}
                <td className="font-bold text-green-700">{row.sentBySystem}</td><td>{row.sentFromPhone}</td><td>{row.received}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
