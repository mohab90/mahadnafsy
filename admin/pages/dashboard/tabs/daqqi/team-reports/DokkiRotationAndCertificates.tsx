import { Award, Repeat2 } from 'lucide-react';
import { Card, Stat, egp, num } from '../../ManagementHubTab';
import type { Report } from './dokkiTeamRules';

/**
 * The rotation of the period (clients who booked a second course) and the certificates sent — the certificates' money is counted apart from collection.
 * «شهادات المعهد للدقي» is Dokki's own screen: another branch passes no `onOpenCertificates` and gets no link to it (live test, 17 Dec 2026).
 */
export function DokkiRotationAndCertificates({ report, onOpenCertificates }: { report: Report; onOpenCertificates?: () => void }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="التدوير" icon={<Repeat2 size={16} className="text-indigo-600" />}>
        <div className="grid grid-cols-3 gap-2">
          <Stat label="معدل التدوير" value={`${report.rotation.ratePercent}%`} tone="text-indigo-700" />
          <Stat label="عملاء حجزوا في الفترة" value={num(report.rotation.clients)} />
          <Stat label="منهم دوّروا" value={num(report.rotation.rotated)} />
        </div>
        <p className="mt-2 text-[10px] text-gray-400">التدوير: العميل اللي دفع في الفترة لكورس وكان دافع قبل كده لكورس تاني في الفرع.</p>
      </Card>
      <Card title="الشهادات" icon={<Award size={16} className="text-violet-600" />}
        action={onOpenCertificates && <button type="button" onClick={onOpenCertificates} className="text-[11px] font-bold text-indigo-600 hover:underline">شهادات المعهد للدقي</button>}>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="شهادات اتباعت" value={num(report.certificates.count)} />
          <Stat label="قيمتها" value={egp(report.certificates.amount)} />
        </div>
        <p className="mt-2 text-[10px] text-gray-400">فلوس الشهادات حسابها لوحده، مش داخلة في التحصيل.{onOpenCertificates && ' طلبات شهادات المعهد للعملاء بتتعمل من «شهادات المعهد للدقي».'}</p>
      </Card>
    </div>
  );
}
