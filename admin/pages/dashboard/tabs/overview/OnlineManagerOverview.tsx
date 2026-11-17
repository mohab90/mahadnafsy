import React from 'react';
import {
  Activity, AlertCircle, BarChart3, BookOpen, Briefcase,
  CalendarCheck2, Clock, CreditCard, MessageSquareText, Percent,
  Settings2, TrendingUp, UserCheck, UserPlus, Users, Wallet, X,
} from 'lucide-react';
import { cairoDateOnly, cairoMonthOnly, cairoDateTime, cairoDay, cairoDaysAgo, cairoWeekStart, cairoDaysAhead, cairoMonthProgress, CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';
import { formatWaPhone } from '../../dashboardShared';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { isCollected, toEgp } from '../../../../lib/money';
import type { OverviewContext } from './overviewContext';

/** The online manager's overview of the collection team (it was a block inside the 877-line OverviewTab). */
export default function OnlineManagerOverview(context: OverviewContext) {
  const { currentStaff, staffOverview, collectionMonthlyTarget, subscribers, staffMembers, onlineTeamMembers, onlineUsers, courses, leads, notify, setActiveTab, navigate, setKpiModal, openFetched, isAdmin, isOnlineManager, targetPeriod, setCollectionMonthlyTarget } = context;
  if (!currentStaff) return null;
    // The server adds it all up (GET /api/staff/overview-summary?kind=online_manager): the money, the instalments,
    // the clients and each collection officer's calls, collections, clients, balance and overdue instalments.
    const ovm = staffOverview;
    const totalMonthRevOm = ovm?.money.month ?? 0;
    const totalTodayRevOm = ovm?.money.today ?? 0;
    const totalAllRevOm   = ovm?.money.total ?? 0;
    const totalRemOm      = ovm?.money.remaining ?? 0;
    const overdueCountOm  = ovm?.installments.overdue.count ?? 0;
    const fmtMOm = (n:number) => n>=1000000 ? `${(n/1000000).toFixed(1)}M` : n>=1000 ? `${(n/1000).toFixed(0)}K` : String(Math.round(n));
    const memberStatsOm = (ovm?.team ?? []).map(m => ({
      member: { id: m.id, name: m.name, role: m.role }, subs: m.subs, monthRev: m.monthRev, weekRev: m.weekRev, todayRev: m.todayRev,
      remaining: m.remaining, overdue: m.overdue, callsToday: m.callsToday, callsWeek: m.callsWeek, callsMonth: m.callsMonth,
    }));
    const collTeamOm = memberStatsOm.map(entry => entry.member);
    return (
      <div className="space-y-5 w-full" dir="rtl">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'إيراد اليوم', value: `${fmtMOm(totalTodayRevOm)} ج`, bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200', icon: TrendingUp },
            { label: 'إيراد الشهر', value: `${fmtMOm(totalMonthRevOm)} ج`, bg: 'bg-green-50', text: 'text-green-700', border: 'border-green-200', icon: BarChart3 },
            { label: 'إجمالي الإيراد', value: `${fmtMOm(totalAllRevOm)} ج`, bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200', icon: Wallet },
            { label: 'متأخر السداد', value: overdueCountOm, bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', icon: Clock },
            { label: 'عملاء الأونلاين', value: ovm?.clients ?? 0, bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200', icon: UserCheck },
            { label: 'المتبقي من الأقساط', value: `${fmtMOm(totalRemOm)} ج`, bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200', icon: CreditCard },
            { label: 'عدد الكورسات', value: courses.length, bg: 'bg-cyan-50', text: 'text-cyan-700', border: 'border-cyan-200', icon: BookOpen },
            { label: 'فريق التحصيل', value: collTeamOm.length, bg: 'bg-violet-50', text: 'text-violet-700', border: 'border-violet-200', icon: Users },
          ].map((kpi, i) => {
            const Icon = kpi.icon;
            return (
              <div key={i} className={`${kpi.bg} border ${kpi.border} rounded-2xl p-4 flex items-center gap-3`}>
                <div className={`w-10 h-10 rounded-xl ${kpi.bg} ${kpi.text} grid place-items-center border ${kpi.border}`}><Icon size={18} /></div>
                <div><p className="text-xs text-gray-500">{kpi.label}</p><p className={`text-lg font-extrabold ${kpi.text}`}>{kpi.value}</p></div>
              </div>
            );
          })}
        </div>
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-100">
            <Users size={18} className="text-violet-600" />
            <h3 className="font-bold text-gray-900">أداء فريق التحصيل</h3>
            <span className="text-xs bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full font-bold">{collTeamOm.length} موظف</span>
          </div>
          {collTeamOm.length === 0 ? (
            <div className="text-center py-10 text-gray-400 text-sm">لا يوجد موظفو تحصيل</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[900px]" dir="rtl">
                <thead className="bg-gray-50 border-b border-gray-100">
                  <tr>
                    <th className="text-right px-4 py-3 font-bold text-gray-600" rowSpan={2}>الموظف</th>
                    <th className="text-center px-3 py-2 font-bold text-gray-600 border-l border-gray-200" colSpan={3}>📞 المكالمات</th>
                    <th className="text-center px-3 py-2 font-bold text-gray-600 border-l border-gray-200" colSpan={3}>💰 التحصيل</th>
                    <th className="text-center px-3 py-2 font-bold text-gray-600 border-l border-gray-200">عملاء</th>
                    <th className="text-center px-3 py-2 font-bold text-gray-600 border-l border-gray-200">المتبقي</th>
                    <th className="text-center px-3 py-2 font-bold text-gray-600">متأخر</th>
                  </tr>
                  <tr>
                    <th className="text-center px-2 py-1.5 text-[10px] text-blue-600 font-bold border-l border-gray-100">اليوم</th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-blue-600 font-bold border-l border-gray-100">الأسبوع</th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-blue-600 font-bold border-l border-gray-200">الشهر</th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-emerald-600 font-bold border-l border-gray-100">اليوم</th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-emerald-600 font-bold border-l border-gray-100">الأسبوع</th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-emerald-600 font-bold border-l border-gray-200">الشهر</th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-gray-500 font-bold border-l border-gray-200"></th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-orange-500 font-bold border-l border-gray-200"></th>
                    <th className="text-center px-2 py-1.5 text-[10px] text-red-500 font-bold"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {memberStatsOm.sort((a,b) => b.monthRev - a.monthRev).map(({ member, subs, monthRev, weekRev, todayRev, remaining, overdue, callsToday, callsWeek, callsMonth }) => (
                    <tr key={member.id} className="hover:bg-gray-50 transition">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-full bg-violet-100 text-violet-700 grid place-items-center text-sm font-bold flex-shrink-0">{member.name.charAt(0)}</div>
                          <div>
                            <p className="font-semibold text-gray-900 text-xs">{member.name}</p>
                            <p className="text-[10px] text-gray-400">{member.role}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-center border-l border-gray-100"><span className={`font-extrabold text-sm ${callsToday > 0 ? 'text-blue-700' : 'text-gray-300'}`}>{callsToday}</span></td>
                      <td className="px-3 py-3 text-center border-l border-gray-100"><span className="font-bold text-blue-600">{callsWeek}</span></td>
                      <td className="px-3 py-3 text-center border-l border-gray-200"><span className="font-bold text-blue-500">{callsMonth}</span></td>
                      <td className="px-3 py-3 text-center border-l border-gray-100"><span className={`font-extrabold text-sm ${todayRev > 0 ? 'text-emerald-700' : 'text-gray-300'}`}>{todayRev > 0 ? `${fmtMOm(todayRev)} ج` : '—'}</span></td>
                      <td className="px-3 py-3 text-center border-l border-gray-100"><span className="font-bold text-emerald-600">{weekRev > 0 ? `${fmtMOm(weekRev)} ج` : '—'}</span></td>
                      <td className="px-3 py-3 text-center border-l border-gray-200"><span className="font-bold text-emerald-500">{monthRev > 0 ? `${fmtMOm(monthRev)} ج` : '—'}</span></td>
                      <td className="px-3 py-3 text-center border-l border-gray-200 font-bold text-blue-700">{subs}</td>
                      <td className="px-3 py-3 text-center border-l border-gray-200 font-bold text-orange-600">{fmtMOm(remaining)} ج</td>
                      <td className="px-3 py-3 text-center">{overdue > 0 ? <span className="bg-red-100 text-red-700 font-bold text-xs px-2 py-0.5 rounded-full">{overdue}</span> : <span className="text-gray-300 text-xs">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-gray-50 border-t-2 border-gray-200">
                  <tr>
                    <td className="px-4 py-3 font-extrabold text-gray-700 text-xs">الإجمالي</td>
                    <td className="px-3 py-3 text-center font-extrabold text-blue-800 border-l border-gray-100">{memberStatsOm.reduce((s,m)=>s+m.callsToday,0)}</td>
                    <td className="px-3 py-3 text-center font-bold text-blue-700 border-l border-gray-100">{memberStatsOm.reduce((s,m)=>s+m.callsWeek,0)}</td>
                    <td className="px-3 py-3 text-center font-bold text-blue-600 border-l border-gray-200">{memberStatsOm.reduce((s,m)=>s+m.callsMonth,0)}</td>
                    <td className="px-3 py-3 text-center font-extrabold text-emerald-800 border-l border-gray-100">{fmtMOm(memberStatsOm.reduce((s,m)=>s+m.todayRev,0))} ج</td>
                    <td className="px-3 py-3 text-center font-bold text-emerald-700 border-l border-gray-100">{fmtMOm(memberStatsOm.reduce((s,m)=>s+m.weekRev,0))} ج</td>
                    <td className="px-3 py-3 text-center font-bold text-emerald-600 border-l border-gray-200">{fmtMOm(memberStatsOm.reduce((s,m)=>s+m.monthRev,0))} ج</td>
                    <td className="px-3 py-3 text-center font-bold text-blue-700 border-l border-gray-200">{memberStatsOm.reduce((s,m)=>s+m.subs,0)}</td>
                    <td className="px-3 py-3 text-center font-bold text-orange-600 border-l border-gray-200">{fmtMOm(memberStatsOm.reduce((s,m)=>s+m.remaining,0))} ج</td>
                    <td className="px-3 py-3 text-center font-bold text-red-600">{memberStatsOm.reduce((s,m)=>s+m.overdue,0)||'—'}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
  
        {/* ── Revenue trend: last 30 days ── */}
        {(() => {
          const last30Om = (ovm?.last30 ?? []).map(d => ({ day: d.day.slice(5), rev: d.rev }));
          const maxDayOm = Math.max(...last30Om.map(d=>d.rev),1);
          return (
            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5">
              <h3 className="font-bold text-gray-900 mb-4 flex items-center gap-2">
                <BarChart3 size={16} className="text-teal-600" />
                إيراد آخر 30 يوم
                <span className="text-xs text-gray-400 font-normal mr-auto">إجمالي: {fmtMOm(totalAllRevOm)} ج.م</span>
              </h3>
              <div className="flex items-end gap-0.5 h-24 w-full">
                {last30Om.map((d,i) => (
                  <div key={i} className="flex-1 flex flex-col items-center justify-end gap-0.5 group relative" title={`${d.day}: ${d.rev.toLocaleString('ar-EG-u-nu-latn')} ج.م`}>
                    <div className="w-full rounded-t-sm bg-teal-400 group-hover:bg-teal-600 transition-colors"
                      style={{height: `${Math.round((d.rev/maxDayOm)*96)}%`, minHeight: d.rev>0?'2px':'0'}} />
                    {i%5===0 && <span className="text-[8px] text-gray-400 absolute -bottom-4 whitespace-nowrap">{d.day}</span>}
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-[10px] text-gray-400 mt-5">
                <span>منذ 30 يوم</span><span>اليوم</span>
              </div>
            </div>
          );
        })()}
  
        {/* ── Course enrollment distribution ── */}
        {(() => {
          const courseCountMap: Record<string, {title:string; count:number}> = {};
          Object.entries(ovm?.courseCounts ?? {}).forEach(([cid, count]) => {
            courseCountMap[cid] = { title: courses.find(c=>c.id===cid)?.title || cid, count };
          });
          const topCourses = Object.values(courseCountMap).sort((a,b)=>b.count-a.count).slice(0,8);
          if (topCourses.length === 0) return null;
          const maxC = Math.max(...topCourses.map(x=>x.count),1);
          return (
            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5">
              <h3 className="font-bold text-gray-900 mb-4 flex items-center gap-2">
                <BookOpen size={16} className="text-indigo-600" />
                توزيع الاشتراكات على الكورسات
              </h3>
              <div className="space-y-2">
                {topCourses.map((c,i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-xs text-gray-600 truncate w-36 shrink-0 text-right">{c.title}</span>
                    <div className="flex-1 bg-gray-100 rounded-full h-3">
                      <div className="bg-indigo-400 h-3 rounded-full" style={{width:`${Math.round((c.count/maxC)*100)}%`}} />
                    </div>
                    <span className="text-xs font-bold text-indigo-700 w-6 text-left shrink-0">{c.count}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>
    );
}
