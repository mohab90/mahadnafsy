import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { usePhysicalBranch } from '../../../../lib/physicalBranch';
import type { NotifyFn } from '../../../../types';

/**
 * «تقارير الدقي» (15 Nov 2026, the owner): the figures of a period — expected, actual and late collection, the rotation rate, the certificates (their own money) —
 * and «التحصيل المتأخر»: the clients who owe and attended three lectures without paying an instalment, each with a link to the client page (api/lib/dokkiReports.js,
 * api/lib/dokkiLateCollection.js).
 */
type Period = 'today' | 'yesterday' | 'week' | 'month' | 'three_months' | 'custom';
const PERIODS: Array<[Period, string]> = [
  ['today', 'النهاردة'], ['yesterday', 'امبارح'], ['week', 'الأسبوع ده'], ['month', 'الشهر'], ['three_months', '3 شهور'], ['custom', 'فترة محددة'],
];
type Report = {
  from: string; to: string; period: Period;
  expectedCollection: { amount: number; instalments: number };
  actualCollection: { amount: number; payments: number };
  lateCollection: { clients: number; amountDue: number; overdueInstalments: number; overdueInstalmentsAmount: number };
  rotation: { clients: number; rotated: number; ratePercent: number };
  certificates: { count: number; amount: number };
};
type LateClient = { subscriberId: string; name: string; phone: string; roundCode: string; course: string; lecturesSinceLastPayment: number; amountDue: number; lastPaymentDate: string | null };
type LateReply = { count: number; amountDue: number; clients: LateClient[] };
const money = (value: number) => `${Number(value || 0).toLocaleString('ar-EG-u-nu-latn')} ج.م`;

export default function DokkiReportsTab({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const branch = usePhysicalBranch().key;
  const [period, setPeriod] = useState<Period>('week');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [late, setLate] = useState<LateReply | null>(null);
  const showLate = params.get('view') === 'late';

  const load = useCallback(async () => {
    const base = branch ? `branch=${encodeURIComponent(branch)}&` : '';
    if (period === 'custom' && (!from || !to)) return;
    try {
      setReport(await mysqlAdmin.adminGet<Report>(`/admin/dokki/reports?${base}period=${period}${period === 'custom' ? `&from=${from}&to=${to}` : ''}`));
    } catch { notify('error', 'تعذر تحميل التقرير (راجع التواريخ)'); }
  }, [branch, period, from, to, notify]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!showLate) return;
    mysqlAdmin.adminGet<LateReply>(`/admin/dokki/late-collection${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`).then(setLate).catch(() => notify('error', 'تعذر تحميل المتأخرين'));
  }, [showLate, branch, notify]);

  const cards: Array<[string, string, string]> = report ? [
    ['التحصيل المتوقع', money(report.expectedCollection.amount), `${report.expectedCollection.instalments} قسط مستحق`],
    ['التحصيل الفعلي', money(report.actualCollection.amount), `${report.actualCollection.payments} دفعة (فلوس الكورسات)`],
    ['التحصيل المتأخر', `${report.lateCollection.clients} عميل`, `${money(report.lateCollection.amountDue)} · اضغط للقايمة`],
    ['معدل التدوير', `${report.rotation.ratePercent}%`, `${report.rotation.rotated} من ${report.rotation.clients} عميل حجزوا كورس تاني`],
    ['الشهادات', `${report.certificates.count} شهادة`, `${money(report.certificates.amount)} (مش داخلة في التحصيل)`],
  ] : [];

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold text-gray-900">تقارير الدقي</h2>
        <button onClick={() => { void load(); }} className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:bg-gray-50" title="تحديث"><RefreshCw size={15} /></button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {PERIODS.map(([value, label]) => (
          <button key={value} onClick={() => setPeriod(value)} className={`rounded-full px-3 py-1 text-xs font-bold ${period === value ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-600'}`}>{label}</button>
        ))}
        {period === 'custom' && (
          <>
            <input type="date" value={from} onChange={event => setFrom(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-xs" aria-label="من" />
            <input type="date" value={to} onChange={event => setTo(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-xs" aria-label="إلى" />
          </>
        )}
        {report && <span className="text-xs text-gray-500">{report.from} ← {report.to}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cards.map(([label, value, note]) => {
          const isLate = label === 'التحصيل المتأخر';
          return (
            <button key={label} type="button" disabled={!isLate} onClick={() => isLate && setParams({ view: 'late' })}
              className={`rounded-2xl border p-3 text-right ${isLate ? 'border-rose-200 bg-rose-50 hover:bg-rose-100' : 'border-gray-100 bg-white'}`}>
              <p className="text-[11px] font-bold text-gray-500">{label}</p>
              <p className={`text-lg font-black ${isLate ? 'text-rose-700' : 'text-gray-900'}`}>{value}</p>
              <p className="text-[11px] text-gray-500">{note}</p>
            </button>
          );
        })}
      </div>

      {showLate && (
        <section className="space-y-2 rounded-2xl border border-rose-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-rose-700"><AlertTriangle size={16} />متأخرين — حضروا 3 محاضرات من غير ما يدفعوا قسط ({late?.count ?? '…'})</h3>
            <button onClick={() => setParams({})} className="text-xs text-gray-500 hover:underline">إخفاء</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="text-xs text-gray-500">
                <tr><th className="px-2 py-1">الاسم</th><th className="px-2 py-1">التليفون</th><th className="px-2 py-1">الكورس</th><th className="px-2 py-1">محاضرات من آخر دفعة</th><th className="px-2 py-1">المستحق</th><th /></tr>
              </thead>
              <tbody>
                {(late?.clients || []).map(client => (
                  <tr key={`${client.subscriberId}:${client.roundCode}`} className="border-t border-gray-50">
                    <td className="px-2 py-1.5 font-bold text-gray-900">{client.name}</td>
                    <td className="px-2 py-1.5" dir="ltr">{client.phone}</td>
                    <td className="px-2 py-1.5">{client.course} <span className="text-xs text-gray-400">({client.roundCode})</span></td>
                    <td className="px-2 py-1.5 font-bold text-rose-700">{client.lecturesSinceLastPayment}</td>
                    <td className="px-2 py-1.5">{money(client.amountDue)}</td>
                    <td className="px-2 py-1.5"><button onClick={() => navigate(`/client/${encodeURIComponent(client.subscriberId)}`)} className="text-xs font-bold text-teal-700 hover:underline">صفحة العميل</button></td>
                  </tr>
                ))}
                {late && !late.clients.length && <tr><td colSpan={6} className="py-6 text-center text-gray-400">مفيش متأخرين دلوقتي</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
