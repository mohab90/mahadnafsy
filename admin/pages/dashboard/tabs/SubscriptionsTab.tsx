import { itemTitle } from '../../../lib/itemTitle';
import { useEffect, useState } from 'react';
import { BookOpen, Users, DollarSign, BarChart3, Star } from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { useAccess } from '../../../hooks/useAccess';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

type Range = 'month' | '3months' | '6months' | 'all';

const STATUS_LABEL: Record<string, string> = {
  active: 'نشط', finished: 'منتهي', paused: 'متوقف', refunded: 'مسترد', leads: 'ليد',
};

interface Summary {
  total: number;
  byStatus: Record<string, number>;
  filtered: { count: number; active: number; revenue: number };
  months: Array<{ month: string; subscriptions: number; revenue: number }>;
  /** every course joined in the range: the courses' shares are of this */
  enrolments: number;
  courses: Array<{ courseId: string; count: number; revenue: number }>;
}

/**
 * The sign-up analytics, counted by the database over every client (GET /api/admin/subscriptions-summary): the screen used to download the whole client table with each
 * client's total paid — 6 MB on the lab — to add it up here.
 */
export default function SubscriptionsTab() {
  const { courses } = useSiteData();
  // Whoever the summary route serves (GET /api/admin/subscriptions-summary: view_subscribers or view_financial) and the tab gate opens it for (view_financial).
  const access = useAccess();
  const mayReadClients = access.can('view_subscribers') || access.can('view_financial');
  const [range, setRange] = useState<Range>('6months');
  const [statusFilter, setStatusFilter] = useState('all');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!mayReadClients) return undefined;
    let current = true;
    setFailed(false);
    mysqlAdmin.adminGet<Summary>(`/admin/subscriptions-summary?range=${range}&status=${statusFilter}`)
      .then(answer => { if (current) setSummary(answer); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [mayReadClients, range, statusFilter]);

  const total = summary?.total ?? 0;
  const monthlyData = (summary?.months ?? []).map(row => ({ month: row.month.slice(5), اشتراكات: row.subscriptions, إيراد: row.revenue }));
  const courseBreakdown = (summary?.courses ?? []).map(row => ({ name: itemTitle(row.courseId, null, courses), count: row.count, revenue: row.revenue }));
  const filteredCount = summary?.filtered.count ?? 0;
  const totalRevenue = summary?.filtered.revenue ?? 0;
  const avgRevenue = filteredCount > 0 ? Math.round(totalRevenue / filteredCount) : 0;
  const activeCount = summary?.filtered.active ?? 0;
  const enrolments = summary?.enrolments ?? 0;

  const statusOptions = ['all', 'active', 'finished', 'paused', 'refunded', 'leads'];

  // The page is the clients' sign-ups and what they paid: without the right to read the clients it has nothing to draw, and says so instead of drawing zeros.
  if (!mayReadClients) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800" dir="rtl">
        الشاشة دي بتعرض اشتراكات العملاء وإيراد كل واحد، ومحتاجة صلاحية «عرض العملاء». كلّم الإدارة لو محتاجها.
      </div>
    );
  }

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header */}
      <div className="bg-gradient-to-l from-blue-600 to-sky-600 rounded-2xl p-5 text-white">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2"><BookOpen size={22} />تحليل الاشتراكات</h2>
            <p className="text-blue-100 text-sm mt-1">نظرة تفصيلية على الاشتراكات والإيرادات</p>
          </div>
          <div className="flex gap-1 bg-white/10 rounded-xl p-1">
            {([['month','الشهر'], ['3months','3 أشهر'], ['6months','6 أشهر'], ['all','الكل']] as [Range,string][]).map(([k,l]) => (
              <button key={k} onClick={() => setRange(k)} className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${range === k ? 'bg-white text-blue-700' : 'text-white hover:bg-white/20'}`}>{l}</button>
            ))}
          </div>
        </div>
      </div>

      {failed && <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">تعذر تحميل تحليل الاشتراكات — الأرقام أدناه غير محدّثة.</div>}

      {/* Filters */}
      <div className="bg-white border border-gray-200 rounded-2xl p-3 flex gap-2 flex-wrap">
        {statusOptions.map(s => (
          <button key={s} onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${statusFilter === s ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
            {s === 'all' ? `كل العملاء في كل الفروع (${total.toLocaleString('ar-EG-u-nu-latn')})` : `${STATUS_LABEL[s] || s} (${(summary?.byStatus[s] ?? 0).toLocaleString('ar-EG-u-nu-latn')})`}
          </button>
        ))}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'اشتركوا في الفترة', val: filteredCount.toLocaleString('ar-EG-u-nu-latn'), color: 'blue', icon: Users },
          { label: 'منهم نشطين دلوقتي', val: activeCount.toLocaleString('ar-EG-u-nu-latn'), color: 'emerald', icon: Star },
          { label: 'دفعوا (اللي اشتركوا في الفترة)', val: `${(totalRevenue / 1000).toFixed(1)}ك ج`, color: 'violet', icon: DollarSign },
          { label: 'متوسط الاشتراك', val: `${avgRevenue.toLocaleString('ar-EG-u-nu-latn')} ج`, color: 'amber', icon: BarChart3 },
        ].map(k => {
          const Icon = k.icon;
          return (
            <div key={k.label} className={`bg-${k.color}-50 border border-${k.color}-100 rounded-2xl p-4 flex items-center gap-3`}>
              <div className={`w-10 h-10 rounded-xl bg-${k.color}-100 flex items-center justify-center flex-shrink-0`}>
                <Icon size={18} className={`text-${k.color}-600`} />
              </div>
              <div>
                <div className="text-xl font-extrabold text-gray-900">{k.val}</div>
                <div className="text-xs text-gray-500">{k.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Monthly chart */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5">
        <h3 className="font-bold text-gray-800 mb-4">📈 الاشتراكات الشهرية — آخر 6 أشهر</h3>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={monthlyData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} />
            <YAxis yAxisId="subs" tick={{ fontSize: 11 }} />
            <YAxis yAxisId="rev" orientation="left" hide />
            <Tooltip />
            <Bar yAxisId="subs" dataKey="اشتراكات" fill="#3b82f6" radius={[4,4,0,0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Course breakdown */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-gray-100"><h3 className="font-bold text-gray-800">🎓 الكورسات اللي اتسجلت في الفترة</h3><p className="mt-1 text-xs text-gray-500">الإيراد = اللي اتدفع على الكورس نفسه. النسبة من كل تسجيلات الكورسات في الفترة.</p></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">الكورس</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">عدد المشتركين</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">الإيراد</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">النسبة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {courseBreakdown.map(c => (
                <tr key={c.name} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-semibold text-gray-800 truncate max-w-[200px]">{c.name}</td>
                  <td className="px-4 py-3 font-bold text-blue-700">{c.count}</td>
                  <td className="px-4 py-3 font-bold text-emerald-700">{c.revenue.toLocaleString('ar-EG-u-nu-latn')} ج</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 bg-gray-100 rounded-full h-1.5 min-w-[60px]">
                        <div className="h-1.5 rounded-full bg-blue-400"
                          style={{ width: `${(c.count / (courseBreakdown[0]?.count || 1)) * 100}%` }} />
                      </div>
                      <span className="text-xs text-gray-500">{enrolments > 0 ? Math.round((c.count / enrolments) * 100) : 0}%</span>
                    </div>
                  </td>
                </tr>
              ))}
              {courseBreakdown.length === 0 && (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-400">لا توجد اشتراكات</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
