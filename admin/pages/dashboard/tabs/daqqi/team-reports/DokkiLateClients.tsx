import { AlertTriangle } from 'lucide-react';
import { Card, egp, num } from '../../ManagementHubTab';
import { lateKey, type LateReply } from './dokkiTeamRules';
import { nameShown } from '../../../../../../shared/nameDisplay';
import { phoneShown } from '../../../../../../shared/phoneDisplay';

/** The clients who attended three lectures without paying an instalment: name (opens the client), phone, course and round, lectures since the last payment, what they owe. */
export function DokkiLateClients({ late, loading, onOpenClient }: { late: LateReply | null; loading: boolean; onOpenClient: (subscriberId: string) => void }) {
  return (
    <Card title={`العملاء المتأخرين (${late ? num(late.count) : '…'}) — حضروا 3 محاضرات من غير ما يدفعوا قسط`} icon={<AlertTriangle size={16} className="text-red-600" />} loading={loading}>
      <div className="overflow-x-auto" data-testid="dokki-late">
        <table className="w-full min-w-[620px] text-xs">
          <thead className="text-gray-500"><tr><th className="py-1.5 text-right">العميل</th><th className="text-right">التليفون</th><th className="text-right">الكورس</th><th className="text-right">محاضرات من آخر دفعة</th><th className="text-right">المستحق</th></tr></thead>
          <tbody>
            {(late?.clients || []).map(client => (
              <tr key={lateKey(client)} className="border-t border-gray-100">
                <td className="py-1.5"><button type="button" onClick={() => onOpenClient(client.subscriberId)} className="font-bold text-gray-800 hover:text-indigo-700">{nameShown(client.name)}</button></td>
                <td dir="ltr" className="text-right text-gray-600">{phoneShown(client.phone)}</td>
                <td className="text-gray-700">{client.course} <span className="text-[10px] text-gray-400">({client.roundCode})</span></td>
                <td className="font-bold text-red-600">{num(client.lecturesSinceLastPayment)}</td>
                <td>{egp(client.amountDue)}</td>
              </tr>
            ))}
            {late && !late.clients.length && <tr><td colSpan={5} className="py-4 text-center text-gray-400">مفيش متأخرين دلوقتي</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
