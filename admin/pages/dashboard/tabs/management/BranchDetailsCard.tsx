import { Landmark } from 'lucide-react';
import { Card, ChangeBadge, Stat, dueInstalments, egp, num } from '../ManagementHubTab';
import type { Change } from './managementTypes';

/**
 * «تفاصيل الفروع»: each department apart — Online and Dokki (and Tagamoa once it is switched on) — with what it sold, what it collected,
 * how its clients rotate and its certificates (api/lib/managementHub.js `branches`). The same four questions for every department, side by side.
 */
export type BranchBoard = {
  departments: {
    key: string; label: string;
    sales: { revenue: number; previous: number; change: Change; bookings: number; leads: number; converted: number; conversionRate: number };
    collection: { due: { count: number; egp: number; paidEgp: number; paidCount: number; rate: number | null }; overdue: { count: number; clients: number; egp: number } };
    rotation: { clients: number; rotated: number; ratePercent: number };
    certificates: { count: number; amount: number; openRequests: number | null };
    other?: { amount: number };
  }[];
};

export default function BranchDetailsCard({ board, loading, error, onOpen }: { board: BranchBoard | null; loading: boolean; error: string; onOpen: (to: string) => void }) {
  const DESK: Record<string, string> = { dokki: '/dashboard/daqqi_team', tagamoa: '/dashboard/tagamoa_team', online: '/dashboard/online_clients' };
  return (
    <Card title="تفاصيل الفروع" icon={<Landmark size={16} className="text-teal-600" />} loading={loading} error={error}>
      {board && (
        <div className={`grid gap-4 ${board.departments.length > 2 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`} data-testid="branch-details">
          {board.departments.map(department => (
            <section key={department.key} className="rounded-2xl border border-gray-100 bg-gray-50/60 p-3">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-gray-800">{department.label}</h4>
                {DESK[department.key] && <button type="button" onClick={() => onOpen(DESK[department.key])} className="text-[11px] font-bold text-indigo-600 hover:underline">الصفحة</button>}
              </div>

              <p className="mb-1 text-[11px] font-bold text-gray-500">المبيعات</p>
              <div className="mb-3 grid grid-cols-2 gap-2">
                <Stat label="دخل الكورسات" value={egp(department.sales.revenue)} tone="text-emerald-700" />
                <div className="rounded-xl bg-white p-2.5"><p className="text-[10px] font-bold text-gray-500">مقارنة بالفترة اللي قبلها</p><p className="text-base font-extrabold"><ChangeBadge change={department.sales.change} /></p></div>
                <Stat label="حجوزات جديدة" value={num(department.sales.bookings)} />
                <Stat label="ليدز جديدة" value={`${num(department.sales.leads)} · تحويل ${department.sales.conversionRate}%`} />
              </div>

              <p className="mb-1 text-[11px] font-bold text-gray-500">التحصيل</p>
              <div className="mb-3 grid grid-cols-2 gap-2">
                <Stat label="أقساط مستحقة في الفترة" value={dueInstalments(department.collection.due).value} hint={dueInstalments(department.collection.due).hint} />
                <Stat label="اتحصّل منها" value={dueInstalments(department.collection.due).rate}
                  tone={department.collection.due.rate !== null && department.collection.due.rate < 50 ? 'text-red-600' : 'text-emerald-700'} />
                <Stat label="متأخر دلوقتي" value={egp(department.collection.overdue.egp)} tone="text-red-600" />
                <Stat label="عملاء متأخرين" value={num(department.collection.overdue.clients)} />
              </div>

              <p className="mb-1 text-[11px] font-bold text-gray-500">التدوير والشهادات</p>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="معدل التدوير" value={`${department.rotation.ratePercent}%`} />
                <Stat label="عملاء دوّروا" value={`${num(department.rotation.rotated)} من ${num(department.rotation.clients)}`} />
                <Stat label="شهادات اتباعت" value={`${num(department.certificates.count)} (${egp(department.certificates.amount)})`} />
                {!!department.other?.amount && <Stat label="استشارات وكارنيهات وكتب" value={egp(department.other.amount)} />}
                <Stat label="طلبات شهادات مفتوحة" value={department.certificates.openRequests === null ? '—' : num(department.certificates.openRequests)} />
              </div>
            </section>
          ))}
          {!board.departments.length && <p className="py-4 text-center text-xs text-gray-400">مفيش فروع شغالة</p>}
        </div>
      )}
    </Card>
  );
}
