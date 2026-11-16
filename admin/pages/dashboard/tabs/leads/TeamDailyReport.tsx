import { Fragment, useCallback, useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { Kpi } from '../ManagementHubTab';
import { ReportFilterBar, useReportRange } from '../management/reportKit';

/**
 * «أداء الفريق» opens on the day: per rep, what they did and what came of it —
 * calls, the leads they received, follow-ups, bookings and money — for today,
 * yesterday, or the last 7, 15 or 30 days. Figures come from the server
 * (api/lib/teamDailyReport.js), over Cairo days, so they do not depend on how
 * much of the leads list this screen happens to hold.
 */
type RepRow = {
  id: string; name: string;
  calls: number; whatsapp: number; meetings: number; contacts: number; leadsContacted: number;
  newLeads: number; freshLeads: number; followUpsDue: number; followUpsOverdue: number;
  bookings: number; installments: number; moneyEgp: number;
};
/** One lead behind «ليدز استلمها» (GET /admin/crm/team-report/received). */
type ReceivedLead = {
  id: string; name: string; phone: string | null; source: string | null; status: string;
  createdAt: string; assignedAt: string; fresh: boolean; how: string | null;
};
type Report = {
  from: string; to: string; today: string;
  team: {
    newLeads: number; newLeadsUnassigned: number; calls: number; whatsapp: number; contacts: number;
    leadsContacted: number; followUpsDue: number; followUpsOverdue: number;
    bookings: number; installments: number; moneyEgp: number;
  };
  reps: RepRow[];
  unattributed: { bookings: number; installments: number; moneyEgp: number } | null;
};

const n = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');
const when = (value: string) => cairoDateTime(value);

export function TeamDailyReport({ notify }: { notify: (type: 'success' | 'error' | 'info', text: string) => void }) {
  const period = useReportRange();
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  // The rep whose received leads are open under their row, and those leads.
  const [openRep, setOpenRep] = useState<string | null>(null);
  const [received, setReceived] = useState<ReceivedLead[] | null>(null);

  const { from, to } = period.dates;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await mysqlAdmin.adminGet<Report>(`/admin/crm/team-report?from=${from}&to=${to}`));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر تحميل التقرير');
    } finally { setLoading(false); }
  }, [notify, from, to]);
  useEffect(() => { void load(); }, [load, period.refresh]);
  useEffect(() => { setOpenRep(null); setReceived(null); }, [from, to]);

  const toggleReceived = async (repId: string) => {
    if (openRep === repId) { setOpenRep(null); return; }
    setOpenRep(repId);
    setReceived(null);
    if (!report) return;
    try {
      const result = await mysqlAdmin.adminGet<{ rows: ReceivedLead[] }>(
        `/admin/crm/team-report/received?rep=${encodeURIComponent(repId)}&from=${report.from}&to=${report.to}`);
      setReceived(result.rows);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر تحميل الليدز');
      setOpenRep(null);
    }
  };

  const team = report?.team;
  const cards: Array<[string, string, string]> = team ? [
    ['ليدز جديدة دخلت', n(team.newLeads), team.newLeadsUnassigned ? `${n(team.newLeadsUnassigned)} منهم مستنيين توزيع` : 'كلهم اتوزعوا'],
    ['مكالمات', n(team.calls), `${n(team.leadsContacted)} عميل اتكلم · ${n(team.whatsapp)} واتساب`],
    ['حجوزات', n(team.bookings), team.installments ? `+ ${n(team.installments)} قسط` : 'بدون أقساط'],
    ['الفلوس', `${n(team.moneyEgp)} ج.م`, 'اللي اتحصّل في الفترة'],
    ['متابعات', n(team.followUpsDue), `${n(team.followUpsOverdue)} متأخرة لحد النهارده`],
  ] : [];
  const shown = report ? (report.from === report.to ? report.from : `${report.from} → ${report.to}`) : '';

  return (
    <section className="space-y-3" dir="rtl">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-extrabold text-gray-900">
          <CalendarDays size={17} className="text-indigo-600" /> تقرير الفريق — المبيعات
          {shown && <span className="text-xs font-normal text-gray-500">({shown})</span>}
        </h3>
      </header>
      <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} loading={loading} />

      {team && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="team-totals">
          {cards.map(([label, value, hint]) => <Kpi key={label} label={label} value={value} sub={hint} />)}
        </div>
      )}

      {report && (
        <div className="overflow-x-auto rounded-xl border border-gray-100">
          <table className="w-full min-w-[760px] text-xs">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                {['السيلز', 'مكالمات', 'واتساب', 'عملاء اتكلموا', 'ليدز جديدة استلمها', 'متابعات الفترة', 'متأخرة', 'حجوزات', 'أقساط', 'الفلوس (ج.م)'].map(title => (
                  <th key={title} className="px-2 py-2 text-right font-bold">{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.reps.map(rep => (
                <Fragment key={rep.id}>
                <tr className="border-t border-gray-100">
                  <td className="px-2 py-1.5 font-bold text-gray-800">{rep.name}</td>
                  <td className="px-2 py-1.5">{n(rep.calls)}</td>
                  <td className="px-2 py-1.5">{n(rep.whatsapp)}</td>
                  <td className="px-2 py-1.5">{n(rep.leadsContacted)}</td>
                  <td className="px-2 py-1.5">
                    {/* Who they are, not just how many: a lead handed out today
                        may have arrived weeks ago and sits far down the rep's list. */}
                    {rep.newLeads > 0 ? (
                      <button type="button" onClick={() => { void toggleReceived(rep.id); }}
                        className="text-right font-bold text-indigo-700 underline decoration-dotted"
                        aria-expanded={openRep === rep.id}>
                        {n(rep.newLeads)}
                        <span className="block text-[10px] font-normal text-gray-500">
                          {n(rep.freshLeads)} جديدة · {n(rep.newLeads - rep.freshLeads)} من القديم
                        </span>
                      </button>
                    ) : n(0)}
                  </td>
                  <td className="px-2 py-1.5">{n(rep.followUpsDue)}</td>
                  <td className={`px-2 py-1.5 ${rep.followUpsOverdue ? 'font-bold text-red-600' : ''}`}>{n(rep.followUpsOverdue)}</td>
                  <td className="px-2 py-1.5">{n(rep.bookings)}</td>
                  <td className="px-2 py-1.5">{n(rep.installments)}</td>
                  <td className="px-2 py-1.5 font-bold text-emerald-700">{n(rep.moneyEgp)}</td>
                </tr>
                {openRep === rep.id && (
                  <tr className="bg-indigo-50/40">
                    <td colSpan={10} className="px-3 py-2">
                      {!received ? <span className="text-gray-500">جاري التحميل…</span> : received.length === 0 ? (
                        <span className="text-gray-500">مفيش ليدز مسجلة في الفترة دي.</span>
                      ) : (
                        <ul className="divide-y divide-indigo-100">
                          {received.map(lead => (
                            <li key={lead.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1">
                              <span className="font-bold text-gray-800">{lead.name || lead.phone || 'بدون اسم'}</span>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] ${lead.fresh ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                {lead.fresh ? 'جديدة' : `من القديم — دخلت ${when(lead.createdAt)}`}
                              </span>
                              <span className="text-gray-500">اتسلمت {when(lead.assignedAt)}</span>
                              {lead.how && <span className="text-gray-400">{lead.how}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
              {report.unattributed && (report.unattributed.bookings > 0 || report.unattributed.installments > 0) && (
                <tr className="border-t border-gray-100 bg-amber-50/60 text-amber-800">
                  <td className="px-2 py-1.5 font-bold" title="عميل مدفوع مش متسجل عليه سيلز">من غير سيلز</td>
                  <td className="px-2 py-1.5" colSpan={6}>مدفوعات لعملاء مش متسجل عليهم سيلز — حدد السيلز من كارت العميل عشان تتحسب له</td>
                  <td className="px-2 py-1.5">{n(report.unattributed.bookings)}</td>
                  <td className="px-2 py-1.5">{n(report.unattributed.installments)}</td>
                  <td className="px-2 py-1.5 font-bold">{n(report.unattributed.moneyEgp)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
