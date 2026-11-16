import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Award, RefreshCw, Repeat2, Users } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { usePhysicalBranch } from '../../../../lib/physicalBranch';
import type { NotifyFn } from '../../../../types';
import { Card, Kpi, Stat, egp, num } from '../ManagementHubTab';
import { ReportFilterBar, useReportRange } from '../management/reportKit';
import { TeamReportTable } from '../reports/TeamReportTable';
import DaqqiTeamTab from '../DaqqiTeamTab';

/**
 * «فريق وتقارير الدقي» (17 Nov 2026, the owner): «تقارير الدقي» and «فريق الدقي» are ONE page — the branch's figures for the period (expected, actual and late
 * collection, rotation, certificates), its team's table, the late clients and the certificates — under the same period buttons as «لوحة الإدارة». The old team screen
 * (the members, their stats and the schedule) is the second tab. Tagamoa has the same page.
 */
type Report = {
  from: string; to: string;
  expectedCollection: { amount: number; instalments: number };
  actualCollection: { amount: number; payments: number };
  lateCollection: { clients: number; amountDue: number; overdueInstalments: number; overdueInstalmentsAmount: number };
  rotation: { clients: number; rotated: number; ratePercent: number };
  certificates: { count: number; amount: number };
};
type LateClient = { subscriberId: string; name: string; phone: string; roundCode: string; course: string; lecturesSinceLastPayment: number; amountDue: number; lastPaymentDate: string | null };
type LateReply = { count: number; amountDue: number; clients: LateClient[] };
type TeamReply = { rows: Record<string, string | number | null>[]; totals: Record<string, number | null> };

export default function DokkiTeamAndReportsTab({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const branch = usePhysicalBranch();
  const period = useReportRange();
  const { from, to } = period.dates;
  const [view, setView] = useState<'reports' | 'team'>('reports');
  const [report, setReport] = useState<Report | null>(null);
  const [late, setLate] = useState<LateReply | null>(null);
  const [team, setTeam] = useState<TeamReply | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const base = `branch=${encodeURIComponent(branch.key)}`;
    try {
      const [reportReply, lateReply, teamReply] = await Promise.all([
        mysqlAdmin.adminGet<Report>(`/admin/dokki/reports?${base}&period=custom&from=${from}&to=${to}`),
        mysqlAdmin.adminGet<LateReply>(`/admin/dokki/late-collection?${base}`),
        mysqlAdmin.adminGet<TeamReply>(`/admin/reports/teams/${branch.filter}?from=${from}&to=${to}`).catch(() => null),
      ]);
      setReport(reportReply); setLate(lateReply); setTeam(teamReply);
    } catch { notify('error', 'تعذر تحميل التقرير (راجع التواريخ)'); }
    finally { setLoading(false); }
  }, [branch.key, branch.filter, from, to, notify]);
  useEffect(() => { void load(); }, [load, period.refresh]);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-extrabold text-gray-800"><Users size={22} className="text-teal-600" /> فريق وتقارير {branch.label}</h2>
        <div className="flex gap-1">
          {([['reports', 'التقارير والفريق'], ['team', 'الفريق والجدول']] as const).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setView(key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold ${view === key ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{label}</button>
          ))}
        </div>
      </div>

      {view === 'team' ? <DaqqiTeamTab notify={notify} /> : (
        <>
          <ReportFilterBar range={period.range} from={period.from} to={period.to} set={period.set} reload={period.reload} loading={loading} />
          {report && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="dokki-kpis">
              <Kpi label="التحصيل المتوقع" value={egp(report.expectedCollection.amount)} sub={`${num(report.expectedCollection.instalments)} قسط مستحق`} />
              <Kpi label="التحصيل الفعلي" value={egp(report.actualCollection.amount)} sub={`${num(report.actualCollection.payments)} دفعة (فلوس الكورسات)`} tone="text-emerald-700" />
              <Kpi label="التحصيل المتأخر" value={`${num(report.lateCollection.clients)} عميل`} sub={`${egp(report.lateCollection.amountDue)}`} tone="text-red-600" />
              <Kpi label="معدل التدوير" value={`${report.rotation.ratePercent}%`} sub={`${num(report.rotation.rotated)} من ${num(report.rotation.clients)} عميل حجزوا كورس تاني`} tone="text-indigo-700" />
              <Kpi label="الشهادات" value={`${num(report.certificates.count)} شهادة`} sub={`${egp(report.certificates.amount)} (مش داخلة في التحصيل)`} />
            </div>
          )}

          <Card title={`فريق ${branch.label}`} icon={<Users size={16} className="text-teal-600" />} loading={loading}>
            {team ? <TeamReportTable team={branch.filter} rows={team.rows} totals={team.totals} /> : <p className="py-3 text-center text-xs text-gray-400">تقرير الفريق مش متاح لحسابك</p>}
          </Card>

          <Card title={`العملاء المتأخرين (${late ? num(late.count) : '…'}) — حضروا 3 محاضرات من غير ما يدفعوا قسط`} icon={<AlertTriangle size={16} className="text-red-600" />} loading={loading}>
            <div className="overflow-x-auto" data-testid="dokki-late">
              <table className="w-full min-w-[620px] text-xs">
                <thead className="text-gray-500"><tr><th className="py-1.5 text-right">العميل</th><th className="text-right">التليفون</th><th className="text-right">الكورس</th><th className="text-right">محاضرات من آخر دفعة</th><th className="text-right">المستحق</th></tr></thead>
                <tbody>
                  {(late?.clients || []).map(client => (
                    <tr key={`${client.subscriberId}:${client.roundCode}`} className="border-t border-gray-100">
                      <td className="py-1.5"><button type="button" onClick={() => navigate(`/client/${encodeURIComponent(client.subscriberId)}`)} className="font-bold text-gray-800 hover:text-indigo-700">{client.name}</button></td>
                      <td dir="ltr" className="text-right text-gray-600">{client.phone}</td>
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

          {report && (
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
                action={<button type="button" onClick={() => navigate('/dashboard/cert_requests')} className="text-[11px] font-bold text-indigo-600 hover:underline">شهادات المعهد للدقي</button>}>
                <div className="grid grid-cols-2 gap-2">
                  <Stat label="شهادات اتباعت" value={num(report.certificates.count)} />
                  <Stat label="قيمتها" value={egp(report.certificates.amount)} />
                </div>
                <p className="mt-2 text-[10px] text-gray-400">فلوس الشهادات حسابها لوحده، مش داخلة في التحصيل. طلبات شهادات المعهد للعملاء بتتعمل من «شهادات المعهد للدقي».</p>
              </Card>
            </div>
          )}
          <button type="button" onClick={period.reload} className="hidden" aria-hidden="true"><RefreshCw size={1} /></button>
        </>
      )}
    </div>
  );
}
