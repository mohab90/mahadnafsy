// «جوجل أناليتكس» in the marketing hub (30 Nov 2026): the site's own property, read by the server (api/lib/googleAnalytics.js).
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { useReportRange } from '../management/reportKit';

type Pair = { name: string; users: number };
type Report = {
  configured: boolean;
  totals?: { users: number; newUsers: number; sessions: number; views: number; purchases: number; revenue: number };
  days?: Array<Pair & { sessions: number }>; channels?: Array<Pair & { sessions: number }>; pages?: Array<Pair & { views: number }>; events?: Array<Pair & { count: number }>;
};
const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');
const CHANNELS: Record<string, string> = { Direct: 'مباشر', 'Organic Search': 'بحث جوجل', 'Paid Search': 'إعلان بحث', 'Organic Social': 'سوشيال', 'Paid Social': 'إعلان سوشيال', Referral: 'موقع تاني', Email: 'إيميل', Unassigned: 'غير محدد' };
const EVENTS: Record<string, string> = {
  page_view: 'فتح صفحة', session_start: 'زيارة', first_visit: 'أول زيارة', user_engagement: 'تفاعل', scroll: 'نزل لآخر الصفحة', generate_lead: 'سجّل اهتمام', sign_up: 'عمل حساب',
  begin_checkout: 'بدأ شراء', login_wall: 'اتطلب منه يسجل دخول', add_payment_info: 'اختار الدفع', receipt_sent: 'بعت إيصال تحويل', purchase: 'اشترى', click: 'ضغط رابط',
};

export function GoogleAnalyticsPanel({ period }: { period: ReturnType<typeof useReportRange> }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const { from, to } = period.dates;
  useEffect(() => {
    let alive = true;
    setError(''); setReport(null);
    const query = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
    mysqlAdmin.adminGet<Report>(`/admin/google-analytics?${query}`)
      .then(value => { if (alive) setReport(value); })
      .catch(reason => { if (alive) setError(reason instanceof Error ? reason.message : 'تعذر قراءة الأرقام'); });
    return () => { alive = false; };
  }, [from, to, period.refresh]);

  if (error) return <p className="rounded-2xl bg-rose-50 p-4 text-sm font-bold text-rose-700">{error}</p>;
  if (!report) return <div className="py-16 text-center text-gray-400"><Loader2 size={20} className="mx-auto animate-spin" /></div>;
  if (!report.configured) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900" data-testid="ga-not-connected">
        <b>جوجل أناليتكس شغال على الموقع وبيسجل، بس السيستم لسه مش مربوط بيه علشان يعرض الأرقام هنا.</b>
        <p>الربط بيتعمل مرة واحدة بحساب جوجل بتاع المعهد، بصلاحية قراءة بس.</p>
      </div>
    );
  }
  const totals = report.totals as NonNullable<Report['totals']>;
  const peak = Math.max(1, ...(report.days || []).map(day => day.users));
  const table = (title: string, rows: Array<[string, number, number]>, first: string) => (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <h3 className="mb-2 text-sm font-bold text-gray-800">{title}</h3>
      <table className="w-full table-fixed text-xs">
        <thead className="text-gray-500"><tr><th className="py-1 text-right" /><th className="w-20 py-1 text-right">{first}</th><th className="w-20 py-1 text-right">زوار</th></tr></thead>
        <tbody>{rows.map(([name, a, b]) => <tr key={name} className="border-t border-gray-100"><td className="truncate py-1.5 font-bold text-gray-700" title={name}>{name}</td><td>{num(a)}</td><td>{num(b)}</td></tr>)}</tbody>
      </table>
      {!rows.length && <p className="py-4 text-center text-xs text-gray-400">مفيش أرقام في الفترة دي</p>}
    </section>
  );
  return (
    <div className="space-y-4" data-testid="ga-report">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {([['زوار', totals.users], ['زوار جداد', totals.newUsers], ['زيارات', totals.sessions], ['صفحات اتفتحت', totals.views], ['عمليات شراء', totals.purchases], ['قيمة الشراء', Math.round(totals.revenue)]] as const).map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"><div className="text-xl font-black text-gray-900">{num(value)}</div><div className="text-xs text-gray-600">{label}</div></div>
        ))}
      </div>
      <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-sm font-bold text-gray-800">الزوار يوم بيوم</h3>
        <div className="flex h-28 items-end gap-1" dir="ltr">
          {(report.days || []).map(day => <div key={day.name} title={`${day.name}: ${num(day.users)} زائر، ${num(day.sessions)} زيارة`} className="min-w-[3px] flex-1 rounded-t bg-indigo-400 hover:bg-indigo-600" style={{ height: `${Math.max(2, (day.users / peak) * 100)}%` }} />)}
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-3">
        {table('جايين منين', (report.channels || []).map(row => [CHANNELS[row.name] || row.name, row.sessions, row.users]), 'زيارات')}
        {table('الصفحات', (report.pages || []).map(row => [row.name, row.views, row.users]), 'فتحات')}
        {table('حركة العميل', (report.events || []).map(row => [EVENTS[row.name] || row.name, row.count, row.users]), 'مرات')}
      </div>
    </div>
  );
}
