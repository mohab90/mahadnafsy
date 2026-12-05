import { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { cairoDateOnly, cairoDaysAgo } from '../../../../shared/cairoDate';
import { ReportCard } from './reports/ReportCard';
import { OwnerWhatsappReportCard } from './reports/OwnerWhatsappReportCard';
import type { ReportCatalogEntry } from './reports/reportFormat';

/**
 * «تقارير الإدارة» (5 Dec 2026, the owner: «صفحه للتقارير خاصه بالادارة فقط ويظهر فيها تقرير يومي وبالامس وخلال اسبوع و15 يوم وشهر و3 شهور وسنه لكل شئ واقدر اعمل
 * تحميل لتقرير معين مفصل ... للمبيعات والاسترداد والتحصيل والدقي والاونلاين وخدمه العملاء وكل شئ»). The administration's only (admin/lib/access.ts, and the server's
 * requireAdmin). Every report is one card of api/lib/reportRunner.js — shown, downloaded as Excel/CSV or printed for the period picked here — and the daily WhatsApp
 * message has its own section, where it is seen as it goes and changed.
 */
const PERIODS = [
  { key: 'today', label: 'النهارده', from: 0, to: 0 },
  { key: 'yesterday', label: 'امبارح', from: 1, to: 1 },
  { key: 'week', label: 'أسبوع', from: 6, to: 0 },
  { key: '15', label: '15 يوم', from: 14, to: 0 },
  { key: 'month', label: 'شهر', from: 29, to: 0 },
  { key: '3months', label: '3 شهور', from: 89, to: 0 },
  { key: 'year', label: 'سنة', from: 364, to: 0 },
  { key: 'custom', label: 'من — إلى', from: 0, to: 0 },
] as const;
type PeriodKey = typeof PERIODS[number]['key'];

const GROUPS = [
  ['sales', 'المبيعات والأونلاين'], ['dokki', 'الدقي'], ['collections', 'التحصيل'], ['refunds', 'الاسترداد'], ['support', 'خدمة العملاء'],
  ['finance', 'المالية'], ['marketing', 'التسويق'], ['hr', 'الموظفين'], ['operations', 'العمليات'], ['whatsapp', 'الرسالة اليومية'],
] as const;
type GroupKey = typeof GROUPS[number][0];

export default function AdminReportsTab({ notify }: { notify: (type: 'success' | 'error' | 'info', text: string) => void }) {
  const [period, setPeriod] = useState<PeriodKey>('today');
  const [group, setGroup] = useState<GroupKey>('sales');
  const [custom, setCustom] = useState(() => ({ from: cairoDaysAgo(6), to: cairoDateOnly() }));
  const [catalog, setCatalog] = useState<ReportCatalogEntry[]>([]);

  useEffect(() => {
    mysqlAdmin.adminGet<ReportCatalogEntry[]>('/admin/reports/catalog').then(setCatalog).catch(() => notify('error', 'تعذّر تحميل قائمة التقارير'));
  }, [notify]);

  const preset = PERIODS.find(item => item.key === period) || PERIODS[0];
  const from = period === 'custom' ? custom.from : cairoDaysAgo(preset.from);
  const to = period === 'custom' ? custom.to : cairoDaysAgo(preset.to);
  const pill = (active: boolean) => `whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition ${active ? 'bg-white text-slate-800' : 'bg-white/10 text-white hover:bg-white/20'}`;

  return (
    <div className="space-y-4" dir="rtl" data-testid="admin-reports">
      <header className="space-y-3 rounded-2xl bg-gradient-to-l from-slate-800 to-slate-700 p-5 text-white print:hidden">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold"><BarChart3 size={22} /> تقارير الإدارة</h2>
          <p className="text-sm text-white/70">اختار الفترة، وبعدين اعرض أي تقرير أو نزّله Excel أو اطبعه — {from === to ? from : `${from} → ${to}`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="الفترة">
          {PERIODS.map(item => <button key={item.key} type="button" aria-pressed={period === item.key} onClick={() => setPeriod(item.key)} className={pill(period === item.key)}>{item.label}</button>)}
          {period === 'custom' && (
            <span className="flex flex-wrap items-center gap-1 text-xs">
              من <input type="date" value={custom.from} max={custom.to} onChange={event => event.target.value && setCustom(c => ({ ...c, from: event.target.value }))} className="rounded-lg px-2 py-1 text-gray-800" />
              إلى <input type="date" value={custom.to} min={custom.from} max={cairoDateOnly()} onChange={event => event.target.value && setCustom(c => ({ ...c, to: event.target.value }))} className="rounded-lg px-2 py-1 text-gray-800" />
            </span>
          )}
        </div>
      </header>

      <nav className="flex flex-wrap gap-1 print:hidden" aria-label="أقسام التقارير">
        {GROUPS.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setGroup(key)} data-testid={`report-group-${key}`}
            className={`rounded-xl px-4 py-2 text-sm font-bold ${group === key ? 'bg-slate-800 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-slate-50'}`}>{label}</button>
        ))}
      </nav>

      {group === 'whatsapp'
        ? <OwnerWhatsappReportCard notify={notify} />
        : (
          <section className="space-y-3">
            {catalog.filter(entry => entry.group === group).map(entry => <ReportCard key={`${entry.key}:${from}:${to}`} entry={entry} from={from} to={to} notify={notify} />)}
          </section>
        )}
    </div>
  );
}
