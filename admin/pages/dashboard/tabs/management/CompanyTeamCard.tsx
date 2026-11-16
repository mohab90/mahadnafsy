import { Users } from 'lucide-react';
import { Card, egp, num } from '../ManagementHubTab';

/**
 * «أداء الفريق»: the whole company's team grouped by department — per person the leads they received, the contacts they made, their bookings,
 * their instalments and their collection (api/lib/managementHub.js `company`). A figure a department does not record reads «—», never 0.
 */
export type CompanyTeam = {
  note: string;
  groups: {
    key: string; label: string;
    totals: Totals;
    people: (Totals & { id: string; name: string; detail: string | null })[];
  }[];
};
type Totals = { leadsReceived: number | null; contacts: number | null; bookings: number | null; installments: number | null; collectedEgp: number | null };

const cell = (value: number | null) => (value === null ? <span className="text-gray-300">—</span> : num(value));
const instalments = (value: number | null) => (value === null ? <span className="text-gray-300">—</span> : value === 0 ? <span className="text-gray-400">مفيش</span> : num(value));

export default function CompanyTeamCard({ team, loading, error, onOpen }: { team: CompanyTeam | null; loading: boolean; error: string; onOpen: (to: string) => void }) {
  return (
    <Card title="أداء الفريق — الشركة كلها" icon={<Users size={16} className="text-indigo-600" />} loading={loading} error={error}
      action={<button type="button" onClick={() => onOpen('/dashboard/staff_performance')} className="text-[11px] font-bold text-indigo-600 hover:underline">تفاصيل الأداء</button>}>
      {team && (
        <>
          <div className="overflow-x-auto" data-testid="company-team">
            <table className="w-full min-w-[620px] text-xs">
              <thead className="text-gray-500">
                <tr><th className="py-1.5 text-right">الموظف</th><th className="text-right">ليدز استلمها</th><th className="text-right">تواصل</th><th className="text-right">حجوزات</th><th className="text-right">أقساط</th><th className="text-right">التحصيل</th></tr>
              </thead>
              {team.groups.map(group => (
                <tbody key={group.key}>
                  <tr className="bg-indigo-50/60">
                    <td className="py-1.5 pr-2 font-extrabold text-indigo-900">{group.label} <span className="font-normal text-indigo-400">({num(group.people.length)})</span></td>
                    <td className="font-bold text-indigo-900">{cell(group.totals.leadsReceived)}</td><td className="font-bold text-indigo-900">{cell(group.totals.contacts)}</td>
                    <td className="font-bold text-indigo-900">{cell(group.totals.bookings)}</td><td className="font-bold text-indigo-900">{instalments(group.totals.installments)}</td>
                    <td className="font-bold text-emerald-700">{group.totals.collectedEgp === null ? <span className="text-gray-300">—</span> : egp(group.totals.collectedEgp)}</td>
                  </tr>
                  {group.people.map(person => (
                    <tr key={person.id} className="border-t border-gray-100">
                      <td className="py-1.5 pr-2 font-bold text-gray-800">{person.name}{person.detail && <span className="mr-2 text-[10px] font-normal text-gray-400">{person.detail}</span>}</td>
                      <td>{cell(person.leadsReceived)}</td><td>{cell(person.contacts)}</td><td>{cell(person.bookings)}</td><td>{instalments(person.installments)}</td>
                      <td className="text-emerald-700">{person.collectedEgp === null ? <span className="text-gray-300">—</span> : egp(person.collectedEgp)}</td>
                    </tr>
                  ))}
                  {!group.people.length && <tr><td colSpan={6} className="py-2 pr-2 text-gray-400">مفيش موظفين في القسم ده</td></tr>}
                </tbody>
              ))}
              {!team.groups.length && <tbody><tr><td colSpan={6} className="py-4 text-center text-gray-400">مفيش أقسام للفلتر ده</td></tr></tbody>}
            </table>
          </div>
          <p className="mt-2 text-[10px] text-gray-400">{team.note}</p>
        </>
      )}
    </Card>
  );
}
