import { Kpi, egp, num } from '../../ManagementHubTab';
import type { Report } from './dokkiTeamRules';

/** The five figures of the period: expected and actual collection, the late clients, the rotation rate and the certificates. */
export function DokkiKpiStrip({ report }: { report: Report }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="dokki-kpis">
      {/* no instalment due in the period (plans are almost unused): a dash and why, not «0 ج» beside the late clients (L9) */}
      <Kpi label="التحصيل المتوقع" value={report.expectedCollection.instalments > 0 ? egp(report.expectedCollection.amount) : '—'}
        sub={report.expectedCollection.instalments > 0 ? `${num(report.expectedCollection.instalments)} قسط مستحق` : 'مفيش أقساط بمواعيد في الفترة'} />
      <Kpi label="التحصيل الفعلي" value={egp(report.actualCollection.amount)} sub={`${num(report.actualCollection.payments)} دفعة (فلوس الكورسات)`} tone="text-emerald-700" />
      <Kpi label="التحصيل المتأخر" value={`${num(report.lateCollection.clients)} عميل`} sub={`${egp(report.lateCollection.amountDue)}`} tone="text-red-600" />
      <Kpi label="معدل التدوير" value={`${report.rotation.ratePercent}%`} sub={`${num(report.rotation.rotated)} من ${num(report.rotation.clients)} عميل حجزوا كورس تاني`} tone="text-indigo-700" />
      <Kpi label="الشهادات" value={`${num(report.certificates.count)} شهادة`} sub={`${egp(report.certificates.amount)} (مش داخلة في التحصيل)`} />
    </div>
  );
}
