import { AlertTriangle } from 'lucide-react';
import { Card, Stat, num } from '../ManagementHubTab';
import { nameShown } from '../../../../../shared/nameDisplay';
import { cairoDateLabel } from '../../../../../shared/cairoDate';

/**
 * «المتأخرين في الدفع»: the 28-day rule's list (api/lib/installmentLate.js) — every client with an instalment plan who has not paid within 28 days of their last
 * payment (or of the plan's start): what they owe, how many days late, when they last paid, who is responsible. Management follows this list; the responsible
 * employee and management are also told every day (api/lib/installmentLateAlert.js).
 */
export type LateInstalments = {
  count: number; clients: number; withoutOwner: number; neverPaid?: number; byCurrency: Record<string, number>;
  rows: { planId: string; subscriberId: string; name: string; code: string | null; phone: string | null; branchLabel: string; title: string | null; currency: string; amount: number; dueDate: string | null;
    lastPaymentDate: string | null; daysLate: number; ownerName: string | null }[];
};

const CURRENCY_AR: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', USD: 'دولار' };
const money = (value: number, currency: string) => `${num(value)} ${CURRENCY_AR[currency] || currency}`;

export default function LateInstalmentsCard({ late, loading, error, onOpen }: { late: LateInstalments | null; loading: boolean; error: string; onOpen: (to: string) => void }) {
  return (
    <Card title="المتأخرين في الدفع (28 يوم)" icon={<AlertTriangle size={16} className="text-red-600" />} loading={loading} error={error}>
      {late && (
        <>
          <p className="mb-3 text-[11px] text-gray-500">عميل الأونلاين اللي عليه باقي لازم يدفع كل 28 يوم. لو عدّى 28 يوم من آخر دفعة (أو من تسجيله لو مدفعش) يبقى متأخر — نفس حساب «اللي عليهم فلوس» في كل الشاشات، ومسؤول التحصيل والإدارة بيوصلهم تنبيه كل يوم.</p>
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat label="عملاء متأخرين" value={num(late.clients)} tone="text-red-600" />
            <Stat label="لسه مادفعوش خالص" value={num(late.neverPaid ?? 0)} />
            <Stat label="المطلوب منهم" value={Object.entries(late.byCurrency).map(([currency, value]) => money(value, currency)).join(' + ') || '—'} tone="text-red-600" />
            <Stat label="منهم من غير مسؤول تحصيل" value={num(late.withoutOwner)} tone={late.withoutOwner ? 'text-amber-600' : undefined} />
          </div>
          <div className="overflow-x-auto" data-testid="late-instalments">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="text-gray-500"><tr>
                <th className="py-1.5 text-right">العميل</th><th className="text-right">المسؤول</th><th className="text-right">عليه</th><th className="text-right">أيام التأخير</th><th className="text-right">آخر دفعة</th><th className="text-right">الفرع</th>
              </tr></thead>
              <tbody>
                {late.rows.map(row => (
                  <tr key={row.planId} className="border-t border-gray-100">
                    <td className="py-1.5"><button type="button" onClick={() => onOpen(`/client/${encodeURIComponent(row.subscriberId)}`)} className="text-right font-bold text-gray-800 hover:text-indigo-700">
                      {nameShown(row.name)}{row.code && <span className="mr-1 text-[10px] font-normal text-gray-400">{row.code}</span>}
                    </button></td>
                    <td className={row.ownerName ? 'text-gray-700' : 'text-amber-600'}>{row.ownerName || 'من غير مسؤول'}</td>
                    <td className="font-bold text-red-600">{money(row.amount, row.currency)}</td>
                    <td className={row.daysLate > 30 ? 'font-bold text-red-600' : 'text-amber-700'}>{num(row.daysLate)} يوم</td>
                    <td className="text-gray-600">{row.lastPaymentDate ? cairoDateLabel(row.lastPaymentDate) : <span className="text-gray-400">لسه ما دفعش</span>}</td>
                    <td className="text-gray-500">{row.branchLabel}</td>
                  </tr>
                ))}
                {!late.rows.length && <tr><td colSpan={6} className="py-4 text-center text-gray-400">مفيش متأخرين دلوقتي</td></tr>}
              </tbody>
            </table>
          </div>
          {late.count > late.rows.length && <p className="mt-2 text-[10px] text-gray-400">معروض أقدم {num(late.rows.length)} من {num(late.count)} — القايمة كاملة في «الحسابات ← اللي عليهم فلوس».</p>}
        </>
      )}
    </Card>
  );
}
