// The waiting list of one course: position, name and code, contacts, status, and the actions the status allows.
import { Clock, Mail, Phone, RefreshCw, Send, Users, XCircle } from 'lucide-react';
import { actionsFor, statusColor, statusLabel, type WaitlistEntry, type WaitlistStatus } from './waitlistModel';
import { phoneShown } from '../../../../../shared/phoneDisplay';

type Props = { entries: WaitlistEntry[]; loading: boolean; busyId: string | null; onStatus: (id: string, status: WaitlistStatus, alsoNotify?: boolean) => void };

export function WaitlistTable({ entries, loading, busyId, onStatus }: Props) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
      {loading ? (
        <div className="flex items-center justify-center py-16"><RefreshCw size={24} className="animate-spin text-indigo-400" /></div>
      ) : entries.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-gray-400">
          <Clock size={36} className="mb-2 opacity-30" />
          <p className="text-sm">لا يوجد أحد في قائمة الانتظار لهذا الكورس</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-gray-500 text-xs font-semibold">
                <th className="px-4 py-3 text-right">#</th>
                <th className="px-4 py-3 text-right">الاسم</th>
                <th className="px-4 py-3 text-right">التواصل</th>
                <th className="px-4 py-3 text-right">الحالة</th>
                <th className="px-4 py-3 text-right">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {entries.map(e => {
                const can = actionsFor(e.status);
                return (
                  <tr key={e.id} className="hover:bg-gray-50 transition">
                    <td className="px-4 py-3 text-gray-400">{e.position}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{e.name || '—'}{e.client_code && <span className="text-xs text-gray-400 mr-1">({e.client_code})</span>}</td>
                    <td className="px-4 py-3">
                      <div className="space-y-0.5">
                        {e.email && <div className="flex items-center gap-1 text-gray-600 text-xs"><Mail size={11} />{e.email}</div>}
                        {e.phone && <div className="flex items-center gap-1 text-gray-600 text-xs"><Phone size={11} />{phoneShown(e.phone)}</div>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold ${statusColor(e.status)}`}>{statusLabel(e.status)}</span>
                    </td>
                    <td className="px-4 py-3">
                      {busyId === e.id ? (
                        <RefreshCw size={14} className="animate-spin text-gray-400" />
                      ) : (
                        <div className="flex gap-1">
                          {can.notify && (
                            <button onClick={() => onStatus(e.id, 'notified', true)} className="p-1 rounded-lg hover:bg-blue-50 text-blue-600 transition" title="إشعار بتوفر مقعد"><Send size={14} /></button>
                          )}
                          {can.enroll && (
                            <button onClick={() => onStatus(e.id, 'enrolled')} className="p-1 rounded-lg hover:bg-emerald-50 text-emerald-600 transition" title="تسجيل"><Users size={14} /></button>
                          )}
                          {can.cancel && (
                            <button onClick={() => onStatus(e.id, 'cancelled')} className="p-1 rounded-lg hover:bg-red-50 text-red-400 transition" title="إلغاء"><XCircle size={14} /></button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
