import React, { Suspense, useEffect, useRef, useState } from 'react';
import { leadSourceLabel, namedSourceCounts } from '../../../../shared/leadSourceLabel';
import { cairoDateOnly, cairoMonthOnly, cairoDateTime, cairoDay, cairoDaysAgo, cairoWeekStart, cairoDaysAhead, cairoMonthProgress } from '../../../../shared/cairoDate';
import {
  Activity, AlertCircle, BarChart3, BookOpen, Briefcase,
  CalendarCheck2, Clock, CreditCard, MessageSquareText, Percent,
  Settings2, TrendingUp, UserCheck, UserPlus, Users, Wallet, X,
} from 'lucide-react';
import type { ConsultationItem, Course, LeadItem, OrderItem, StaffMember, SubscriberItem, Therapist } from '../../../types';
import { Navigate } from 'react-router-dom';
import { AnalyticsTab } from '../lazyTabs';
import { useStaffOverview } from '../useStaffOverview';
import { formatWaPhone } from '../dashboardShared';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useSubscriberStats } from '../hooks/useSubscriberStats';
import { useCrmData, useStaticData } from '../../../context/siteDataSlices';
import type { TabKey } from '../navigation';
import { isCollected, toEgp } from '../../../lib/money';
import { CAIRO_TIME_ZONE } from '../../../../shared/cairoDate';
import { isOpenLeadStatus } from '../../../../shared/leadStatuses';
import OverviewBoard from './overview/OverviewBoard';
import CollectionOverview from './overview/CollectionOverview';
import OnlineManagerOverview from './overview/OnlineManagerOverview';
import type { OverviewContext } from './overview/overviewContext';
import ManagementReportsSection from './overview/ManagementReportsSection';
import { cardRows, enrollmentsFromStats, salesFromStats, sourcesFromStats, statusCounts, useNewestLeads, type ModalRow } from './overview/overviewFigures';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type OverviewStats = {
  totalRevenue: number;
  leadsBySource: [string, number][];
  courseEnrollments: { id: string; title: string; count: number }[];
  consultsByStatus: Record<string, number>;
  salesStats: { name: string; total: number; converted: number; rate: number }[];
  recentLeads: LeadItem[];
  paidOrders: OrderItem[];
  todayRevenue: number;
  todayNewSubscribers: number;
  todayNewLeads: number;
  monthRevenue: number;
  /** Paid payments in the books; null until they answer. */
  paidCount: number | null;
};

type KpiModal = { title: string; rows: { label: string; sub?: string }[] } | null;
type OnlineUser = { uid: string; email?: string; displayName?: string; lastActiveAt: string };
type CommunityPostSummary = { id: string; authorName?: string; author_name?: string; content?: string };
type OverviewOrder = OrderItem & { subscriberName?: string; subscriber_name?: string; name?: string; date?: string };

interface Props {
  overviewStats: OverviewStats;
  isSalesOnly: boolean;
  currentStaff: StaffMember | null;
  subscribers: SubscriberItem[];
  courses: Course[];
  staffMembers: StaffMember[];
  leads: LeadItem[];
  consultations: ConsultationItem[];
  therapists: Therapist[];
  communityPosts: { id: string }[];
  content: Record<string, string>;
  isAdmin: boolean;
  isOnlineManager: boolean;
  isCollectionRole: boolean;
  isReceptionDaqqi: boolean;
  onlineTeamMembers: StaffMember[];
  onlineUsers: OnlineUser[];
  kpiModal: KpiModal;
  setKpiModal: (m: KpiModal) => void;
  notify: NotifyFn;
  setActiveTab: (tab: TabKey) => void;
  navigate: (path: string) => void;
}

export default function OverviewTab({
  overviewStats, isSalesOnly, currentStaff,
  subscribers, courses, staffMembers, leads, consultations, therapists, communityPosts, 
  isAdmin, isOnlineManager, isCollectionRole, isReceptionDaqqi,
  onlineTeamMembers, onlineUsers, kpiModal, setKpiModal,
  notify, setActiveTab, navigate,
}: Props) {
  const { bundles } = useStaticData();
  // The collection officer's, the online manager's and the Dokki reception's own figures come from the server.
  const staffOverview = useStaffOverview(
    isOnlineManager ? 'online_manager' : 'own',
    Boolean(currentStaff) && (isCollectionRole || isOnlineManager || isReceptionDaqqi),
  );
              // The headline lead figure and the percentages under it describe
              // the whole table, so they come from the database aggregate rather
              // than from however much of the array is loaded. Falls back to the
              // array while the aggregate is in flight — see LeadStats.
              const { leadStats } = useCrmData();
              const leadTotal = leadStats?.total ?? leads.length;
              // Same reasoning for the client tiles, and the same fix: this
              // dashboard is not one of the screens that loads the subscriber
              // table, so subscribers.length is the size of the first page —
              // 500 — not the number of clients. It read 500 against a real
              // 1,361.
              //
              // It used to correct itself: the two-minute background poll
              // re-fetched every subscriber unconditionally, so the tile was
              // wrong for two minutes and right afterwards. That poll now only
              // refreshes a table the session actually loaded, which is what
              // stopped the CRM re-downloading 26,878 leads on a timer — and it
              // left this tile permanently on 500.
              const subscriberStats = useSubscriberStats(true);
              const subscriberTotal = subscriberStats?.total ?? subscribers.length;
              const targetPeriod = cairoMonthOnly();
              // The collection target is read for the «تقدمك نحو هدف التحصيل
              // الشهري» section, which only renders for a collection role (see
              // the isCollectionRole branch below). The fetch was not scoped to
              // it: it ran for everyone who opened الرئيسية, and
              // GET /api/admin/sales-targets needs view_leads — which HR, the
              // accountant, trainers, experts, instructors and «موظف» do not
              // hold. Six roles got a red «تعذر تحميل هدف التحصيل الشهري» every
              // single time they opened the dashboard, about a number their
              // screen never shows.
              const needsCollectionTarget = isCollectionRole || isAdmin || isOnlineManager;
              const [collectionMonthlyTarget, setCollectionMonthlyTarget] = useState(160000);
              useEffect(() => {
                if (!needsCollectionTarget) return;
                mysqlAdmin.listSalesTargets(targetPeriod).then((rows) => {
                  const target = rows.find((row) => row.staffId === '__collection__');
                  if (target) setCollectionMonthlyTarget(Math.max(1, Number(target.revenueTarget) || 160000));
                }).catch(() => {
                  // The default of 160,000 stands. Nothing here is actionable by
                  // the person reading it, so it does not become a toast.
                });
              }, [needsCollectionTarget, targetPeriod]);

              const { totalRevenue, leadsBySource, courseEnrollments, consultsByStatus, salesStats, recentLeads, paidOrders, todayRevenue, todayNewSubscribers, todayNewLeads, monthRevenue } = overviewStats;

              // The 500 newest leads, clients and orders are not loaded for this
              // screen any more (admin siteLists.ts, 11 Oct 2026). Its figures come
              // from the aggregates — whole-table, where the arrays were the first
              // page — and each card's list is fetched when the card is opened.
              const generalView = !isSalesOnly && !isCollectionRole;
              const newestLeads = useNewestLeads(leads, generalView);
              const [showDetailedReports, setShowDetailedReports] = useState(false);
              const openModalTitle = useRef<string | null>(null);
              useEffect(() => { openModalTitle.current = kpiModal?.title ?? null; }, [kpiModal]);
              const openFetched = (title: string, load: () => Promise<ModalRow[]>) => {
                setKpiModal({ title, rows: [{ label: 'جاري التحميل…' }] });
                load()
                  .then(rows => { if (openModalTitle.current === title) setKpiModal({ title, rows: rows.length ? rows : [{ label: 'مفيش بيانات' }] }); })
                  .catch(() => { if (openModalTitle.current === title) setKpiModal({ title, rows: [{ label: 'تعذر التحميل — جرّب تاني' }] }); });
              };

              const overviewContext: OverviewContext = {
                currentStaff, staffOverview, collectionMonthlyTarget, setCollectionMonthlyTarget, targetPeriod, isAdmin, isOnlineManager, subscribers, staffMembers, onlineTeamMembers, onlineUsers, courses, leads, consultations, notify, setActiveTab, navigate, setKpiModal, openFetched,
              };
              // ── A sales rep's own figures are his landing page (StaffHomeTab) ──
              if (isSalesOnly && currentStaff) return <Navigate to="/dashboard/staff_home" replace />;

              // ── Collection personal overview ────────────────────────────
              if (isCollectionRole && currentStaff) return <CollectionOverview {...overviewContext} />;
              // ── End collection overview ─────────────────────────────────

              // ── Online Manager: collection team stats overview ──────────
              if (isOnlineManager && currentStaff) return <OnlineManagerOverview {...overviewContext} />;
              // ── End online manager overview ────────────────────────────

              // ── Reception Daqqi personal overview ───────────────────────
              if (isReceptionDaqqi && currentStaff) {
                const ovr = staffOverview;
                const allSubs = { length: ovr?.clients ?? 0 };
                const todayRev3 = ovr?.money.today ?? 0;
                const weekRev3 = ovr?.money.week ?? 0;
                const monthRev3 = ovr?.money.month ?? 0;
                const totalRem3 = ovr?.money.remaining ?? 0;
                const fmtR = (n: number) => n>=1000 ? `${(n/1000).toFixed(1)}K` : String(Math.round(n));
                return (
                  <div className="space-y-4">
                    <div className="bg-gradient-to-r from-orange-600 to-orange-400 rounded-2xl p-5 text-white">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 bg-white/20 rounded-xl grid place-items-center flex-shrink-0">
                          <UserCheck size={24} />
                        </div>
                        <div>
                          <div className="text-sm text-white/80">مرحباً،</div>
                          <div className="text-xl font-extrabold">{currentStaff.name}</div>
                          <div className="text-xs text-white/70">ريسبشن الدقي</div>
                        </div>
                        <div className="mr-auto text-left">
                          <div className="text-xs text-white/70">إجمالي عملاء الدقي</div>
                          <div className="text-3xl font-black">{allSubs.length}</div>
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { label:'تحصيل اليوم',   value:`${fmtR(todayRev3)} ج`,  icon:'📅', cls:'border-emerald-200 bg-emerald-50 text-emerald-800' },
                        { label:'تحصيل الأسبوع', value:`${fmtR(weekRev3)} ج`,   icon:'📆', cls:'border-blue-200 bg-blue-50 text-blue-800' },
                        { label:'تحصيل الشهر',   value:`${fmtR(monthRev3)} ج`,  icon:'💰', cls:'border-violet-200 bg-violet-50 text-violet-800' },
                        { label:'المتبقي',        value:`${fmtR(totalRem3)} ج`,  icon:'⏳', cls:'border-red-200 bg-red-50 text-red-800' },
                      ].map(m=>(
                        <div key={m.label} className={`border rounded-xl p-4 ${m.cls}`}>
                          <div className="text-2xl mb-1">{m.icon}</div>
                          <div className="text-xl font-extrabold">{m.value}</div>
                          <div className="text-xs font-bold mt-1 opacity-70">{m.label}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }
              // ── End reception_daqqi overview ────────────────────────────

              const { newLeads, contactedLeads, convertedLeads } = statusCounts(leadStats, leads);
              const sourceRows = leadStats?.bySource ? sourcesFromStats(leadStats.bySource) : namedSourceCounts(leadsBySource).slice(0, 6);
              const salesRows = leadStats?.byOwner ? salesFromStats(staffMembers, leadStats.byOwner) : salesStats;
              const enrollmentRows = subscriberStats?.byCourse ? enrollmentsFromStats(courses, subscriberStats.byCourse) : courseEnrollments;
              const newestRows = newestLeads ?? recentLeads;
              const todayClients = subscriberStats?.createdToday ?? todayNewSubscribers;
              const paidCount = overviewStats.paidCount ?? paidOrders.length;
              const maxSource = Math.max(...sourceRows.map(([,n]) => n), 1);
              const maxEnroll = Math.max(...enrollmentRows.map(c => c.count), 1);
              // branch is stored upper case — 'DAQQI' — so this comparison
              // never matched and the tile has always read 0. There are 11.
              // The count comes from the aggregate for the same reason as the
              // total above; the array is still what the detail list shows,
              // since that only ever displayed what was loaded.
              const daqqiClients = subscribers.filter(s => String(s.branch || '').toUpperCase() === 'DAQQI');
              const daqqiTotal = subscriberStats?.byBranch?.DAQQI ?? daqqiClients.length;
              const kpiCards: { title: string; value: string | number; icon: React.ElementType; bg: string; text: string; border: string; onDetail: () => void }[] = [
                {
                  title: 'العملاء', value: subscriberTotal, icon: UserCheck, bg: 'bg-emerald-50', text: 'text-emerald-600', border: 'border-emerald-200',
                  onDetail: () => openFetched('العملاء (آخر 50)', () => cardRows.subscribers()),
                },
                {
                  title: 'عملاء الدقي', value: daqqiTotal, icon: UserCheck, bg: 'bg-indigo-50', text: 'text-indigo-600', border: 'border-indigo-200',
                  onDetail: () => openFetched('عملاء فرع الدقي (آخر 50)', () => cardRows.subscribers('DAQQI')),
                },
                {
                  title: 'العملاء المحتملون', value: leadTotal, icon: UserPlus, bg: 'bg-amber-50', text: 'text-amber-600', border: 'border-amber-200',
                  onDetail: () => openFetched('العملاء المحتملون (آخر 50)', () => cardRows.leads()),
                },
                {
                  title: 'الاستشارات', value: consultations.length, icon: CalendarCheck2, bg: 'bg-blue-50', text: 'text-blue-600', border: 'border-blue-200',
                  onDetail: () => setKpiModal({ title: 'الاستشارات', rows: consultations.slice(0, 50).map(c => ({ label: c.clientName || '', sub: `${c.sessionDate || ''} · ${c.status || ''}` })) }),
                },
                {
                  title: 'الطلبات المكتملة', value: paidCount, icon: CreditCard, bg: 'bg-violet-50', text: 'text-violet-600', border: 'border-violet-200',
                  onDetail: () => openFetched('الطلبات المكتملة (آخر 50)', () => cardRows.paidOrders()),
                },
                {
                  title: 'الكورسات', value: courses.length, icon: BookOpen, bg: 'bg-cyan-50', text: 'text-cyan-600', border: 'border-cyan-200',
                  onDetail: () => setKpiModal({ title: 'الكورسات', rows: [...courses].sort((a, b) => (b.students || 0) - (a.students || 0)).map(c => ({ label: c.title || '', sub: `${c.students || 0} مسجل` })) }),
                },
                {
                  title: 'المحاضرون', value: therapists.length, icon: Users, bg: 'bg-rose-50', text: 'text-rose-600', border: 'border-rose-200',
                  onDetail: () => setKpiModal({ title: 'المحاضرون', rows: therapists.map(t => ({ label: t.name || '', sub: t.specialty || '' })) }),
                },
                {
                  title: 'منشورات المجتمع', value: communityPosts.length, icon: MessageSquareText, bg: 'bg-pink-50', text: 'text-pink-600', border: 'border-pink-200',
                  onDetail: () => setKpiModal({ title: 'منشورات المجتمع', rows: (communityPosts as CommunityPostSummary[]).slice(0, 30).map(p => ({ label: p.authorName || p.author_name || 'مجهول', sub: String(p.content || '').slice(0, 60) })) }),
                },
                {
                  title: 'إجمالي المتحصَّل من أول يوم (ج.م)', value: totalRevenue.toLocaleString('ar-EG-u-nu-latn'), icon: BarChart3, bg: 'bg-green-50', text: 'text-green-600', border: 'border-green-200',
                  // Every paid payment in the books, certificates included, refunds taken out (GET /api/admin/overview/revenue). It used to be called an
                  // estimate and divided by the count of ORDERS, a different population (payments recorded at the desk are not orders), so the
                  // «average order» it showed was not an average of anything. The split by kind and the period comparison are in «تقارير الإدارة» below.
                  onDetail: () => setKpiModal({ title: 'تفاصيل المتحصَّل', rows: [
                    { label: 'إجمالي المتحصَّل', sub: `${totalRevenue.toLocaleString('ar-EG-u-nu-latn')} ج.م — كل المدفوعات (كورسات ومسارات وشهادات وغيرها) بعد خصم المسترد` },
                    { label: 'التقسيم والمقارنة بالفترة اللي قبلها', sub: 'حجوزات / أقساط / شهادات / أخرى في «تقارير الإدارة» تحت' },
                  ] }),
                },
                ...(isAdmin ? [{
                  title: 'عملاء متصلون الآن', value: onlineUsers.length, icon: Activity, bg: 'bg-teal-50', text: 'text-teal-600', border: 'border-teal-200',
                  onDetail: () => setKpiModal({ title: 'عملاء متصلون الآن', rows: onlineUsers.length === 0 ? [{ label: 'لا يوجد عملاء متصلون حالياً' }] : onlineUsers.map(u => ({ label: u.displayName || u.email || u.uid, sub: u.email || '' })) }),
                }] : []),
              ];
              return (
                <div className="space-y-6">
                  {/* ── The board: today against yesterday and last week, the alerts, who is in now (admin only) ── */}
                  {isAdmin && <OverviewBoard />}
                  {/* ── «تقارير الإدارة»: loads nothing until opened; disappears for an account the server refuses ── */}
                  <ManagementReportsSection />
                  {/* KPI Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                    {kpiCards.map(item => {
                      const Icon = item.icon;
                      return (
                        <article key={item.title} onClick={item.onDetail}
                          className={`bg-white border ${item.border} rounded-2xl p-5 shadow-sm flex items-center gap-4 cursor-pointer hover:shadow-md hover:scale-[1.02] transition-all`}>
                          <div className={`w-12 h-12 rounded-2xl ${item.bg} flex items-center justify-center flex-shrink-0`}>
                            <Icon size={22} className={item.text} />
                          </div>
                          <div>
                            <p className="text-xs text-gray-500 leading-tight">{item.title}</p>
                            <h3 className="text-2xl font-extrabold text-gray-900 mt-0.5">{item.value}</h3>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {/* KPI Detail Modal */}
                  {kpiModal && (
                    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4" onClick={() => setKpiModal(null)}>
                      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
                      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-between p-5 border-b border-gray-100">
                          <h3 className="font-extrabold text-gray-900 text-lg">{kpiModal.title}</h3>
                          <button onClick={() => setKpiModal(null)} className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 transition">
                            <X size={16} />
                          </button>
                        </div>
                        <div className="overflow-y-auto flex-1 divide-y divide-gray-50">
                          {kpiModal.rows.map((row, i) => (
                            <div key={i} className="px-5 py-3">
                              <p className="text-sm font-semibold text-gray-800 leading-snug">{row.label}</p>
                              {row.sub && <p className="text-xs text-gray-500 mt-0.5">{row.sub}</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Charts Row 1 */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Leads by Source */}
                    <article className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                      <h3 className="font-bold text-gray-900 mb-5 flex items-center gap-2"><UserPlus size={17} className="text-amber-500" />توزيع العملاء حسب المصدر</h3>
                      {sourceRows.length === 0 ? <p className="text-gray-400 text-sm">لا توجد بيانات بعد.</p> : (
                        <div className="space-y-3">
                          {sourceRows.map(([source, count]) => (
                            <div key={source}>
                              <div className="flex justify-between text-xs mb-1">
                                <span className="text-gray-700 font-medium truncate">{source}</span>
                                <span className="font-bold text-gray-900 ml-2">{count}</span>
                              </div>
                              <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
                                <div className="h-full bg-amber-400 rounded-full" style={{ width: `${(count / maxSource) * 100}%` }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>

                    {/* Leads by Status */}
                    <article className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                      <h3 className="font-bold text-gray-900 mb-5 flex items-center gap-2"><BarChart3 size={17} className="text-primary-500" />حالة العملاء المحتملين</h3>
                      <div className="space-y-4">
                        {[
                          { label: 'جديد', count: newLeads, color: 'bg-blue-500', pill: 'bg-blue-50 text-blue-700' },
                          { label: 'تم التواصل', count: contactedLeads, color: 'bg-amber-500', pill: 'bg-amber-50 text-amber-700' },
                          { label: 'تحول لمشترك', count: convertedLeads, color: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700' },
                        ].map(s => (
                          <div key={s.label}>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${s.pill}`}>{s.label}</span>
                              <span className="text-sm font-bold text-gray-700">{s.count} ({leadTotal > 0 ? Math.round((s.count / leadTotal) * 100) : 0}%)</span>
                            </div>
                            <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                              <div className={`h-full ${s.color} rounded-full`} style={{ width: `${leadTotal > 0 ? (s.count / leadTotal) * 100 : 0}%` }} />
                            </div>
                          </div>
                        ))}
                        <div className="pt-3 border-t border-gray-100 flex justify-between text-sm">
                          <span className="text-gray-500">معدل التحويل</span>
                          <span className="font-bold text-emerald-600">{leadTotal > 0 ? Math.round((convertedLeads / leadTotal) * 100) : 0}%</span>
                        </div>
                      </div>
                    </article>
                  </div>

                  {/* Charts Row 2 */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Top Courses by Enrollment */}
                    <article className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                      <h3 className="font-bold text-gray-900 mb-5 flex items-center gap-2"><BookOpen size={17} className="text-cyan-500" />أكثر الكورسات تسجيلاً</h3>
                      {enrollmentRows.every(c => c.count === 0) ? <p className="text-gray-400 text-sm">لا توجد تسجيلات بعد.</p> : (
                        <div className="space-y-3">
                          {enrollmentRows.map(course => (
                            <div key={course.id}>
                              <div className="flex justify-between text-xs mb-1">
                                <span className="text-gray-700 font-medium truncate">{course.title}</span>
                                <span className="font-bold text-gray-900 ml-2">{course.count}</span>
                              </div>
                              <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
                                <div className="h-full bg-cyan-500 rounded-full" style={{ width: `${(course.count / maxEnroll) * 100}%` }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>

                    {/* Right column: Consultations + Sales */}
                    <div className="space-y-4">
                      <article className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                        <h3 className="font-bold text-gray-900 mb-3 flex items-center gap-2 text-sm"><CalendarCheck2 size={15} className="text-blue-500" />حالات الاستشارات</h3>
                        <div className="flex flex-wrap gap-2">
                          {[
                            { key: 'pending', label: 'في الانتظار', color: 'bg-amber-50 text-amber-700 border-amber-200' },
                            { key: 'confirmed', label: 'مؤكدة', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
                            { key: 'completed', label: 'مكتملة', color: 'bg-blue-50 text-blue-700 border-blue-200' },
                            { key: 'cancelled', label: 'ملغاة', color: 'bg-red-50 text-red-700 border-red-200' },
                          ].map(s => (
                            <div key={s.key} className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold ${s.color}`}>
                              <span>{s.label}</span>
                              <span className="bg-white/70 rounded-full w-6 h-6 flex items-center justify-center text-gray-700 font-extrabold">{consultsByStatus[s.key] || 0}</span>
                            </div>
                          ))}
                        </div>
                      </article>
                      <article className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
                        <h3 className="font-bold text-gray-900 mb-3 flex items-center gap-2 text-sm"><Briefcase size={15} className="text-violet-500" />أداء فريق المبيعات</h3>
                        {salesRows.length === 0 ? <p className="text-xs text-gray-400">لا يوجد موظفو مبيعات بعد.</p> : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-gray-500 border-b">
                                  <th className="text-right pb-2">الموظف</th>
                                  <th className="text-center pb-2">العملاء</th>
                                  <th className="text-center pb-2">محولون</th>
                                  <th className="text-center pb-2">معدل</th>
                                </tr>
                              </thead>
                              <tbody>
                                {salesRows.map(s => (
                                  <tr key={s.name} className="border-b border-gray-50">
                                    <td className="py-2 font-medium text-gray-700 truncate max-w-[100px]">{s.name}</td>
                                    <td className="py-2 text-center">{s.total}</td>
                                    <td className="py-2 text-center text-emerald-600 font-bold">{s.converted}</td>
                                    <td className="py-2 text-center">
                                      <span className={`px-2 py-0.5 rounded-full font-bold ${s.rate >= 50 ? 'bg-emerald-50 text-emerald-700' : s.rate >= 20 ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-600'}`}>{s.rate}%</span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </article>
                    </div>
                  </div>

                  {/* Recent Leads */}
                  <article className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="font-bold text-gray-900 flex items-center gap-2"><UserPlus size={17} className="text-amber-500" />آخر العملاء المحتملين</h3>
                      <button onClick={() => setActiveTab('leads')} className="text-primary-600 text-sm font-bold hover:underline">عرض الكل</button>
                    </div>
                    {newestRows.length === 0 ? <p className="text-gray-400 text-sm text-center py-4">لا توجد بيانات بعد.</p> : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-right text-gray-500 border-b text-xs">
                              <th className="pb-2 pr-2">الاسم</th>
                              <th className="pb-2">الهاتف</th>
                              <th className="pb-2">المصدر</th>
                              <th className="pb-2">الحالة</th>
                              <th className="pb-2">التاريخ</th>
                            </tr>
                          </thead>
                          <tbody>
                            {newestRows.map(lead => (
                              <tr key={lead.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                                <td className="py-2.5 pr-2 font-medium text-gray-800">{lead.name}</td>
                                <td className="py-2.5 text-gray-500 text-xs">{lead.phone}</td>
                                <td className="py-2.5 text-gray-500 text-xs">{leadSourceLabel(lead.source)}</td>
                                <td className="py-2.5">
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${lead.status === 'new' ? 'bg-blue-50 text-blue-700' : lead.status === 'contacted' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                                    {lead.status === 'new' ? 'جديد' : lead.status === 'contacted' ? 'تم التواصل' : 'محول'}
                                  </span>
                                </td>
                                <td className="py-2.5 text-gray-400 text-xs">{cairoDateTime(lead.createdAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </article>

                  {/* ── التقارير التفصيلية ── */}
                  <div className="border-t-2 border-dashed border-gray-200 pt-6">
                    <div className="flex items-center gap-3 mb-5">
                      <div className="w-1 h-8 bg-gradient-to-b from-primary-500 to-violet-500 rounded-full" />
                      <h2 className="text-xl font-extrabold text-gray-900">التقارير والإحصاءات التفصيلية</h2>
                    </div>
                    {/* They count the newest clients, leads and orders in the browser,
                        so they load them — on request, not with الرئيسية. */}
                    {showDetailedReports ? (
                      <Suspense fallback={<div className="flex justify-center py-16"><div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" /></div>}>
                        <AnalyticsTab notify={notify} />
                      </Suspense>
                    ) : (
                      <button type="button" onClick={() => setShowDetailedReports(true)}
                        className="w-full rounded-2xl border border-dashed border-primary-300 bg-primary-50/40 py-6 text-sm font-bold text-primary-700 hover:bg-primary-50">
                        اعرض التقارير التفصيلية
                      </button>
                    )}
                  </div>
                </div>
              );

}
