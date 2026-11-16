import type { ReactNode } from 'react';
import { Award, BookOpen, CreditCard, MessageSquare, Play, Share2 } from 'lucide-react';
import type { Course, CourseLectureItem, ItemBalance, SubscriberItem } from '../../types';
import { cdnImg } from '../../../shared/img';
import { isCertificateEarned } from '../../lib/certificateStatus';
import { paidTotals } from '../../lib/paidTotals';
import type { InstallmentModalState } from '../../lib/itemBalance';
import { StudentNextStepCard } from './StudentNextStepCard';
import StudentEngagementHero from './StudentEngagementHero';
import { StudentJourneyTimeline } from './StudentJourneyTimeline';

interface Props {
  subscriber: SubscriberItem | null | undefined;
  displayName: string;
  enrolledCourses: Course[];
  consultationsCount: number;
  completionsCount: number;
  balances: ItemBalance[];
  getCourseLectures: (courseId: string) => CourseLectureItem[];
  onPay: (state: InstallmentModalState) => void;
  onResume: (courseId: string) => void;
  onPlay: (courseId: string) => void;
  onBrowse: () => void;
  onOpenCourses: () => void;
  onOpenConsultations: () => void;
  onOpenCertificates: () => void;
  onOpenPayments: () => void;
  onOpenReferral: () => void;
}

/** حسابي › الرئيسية: the next step, the summary cards, the courses and payments at a glance. (It was 160 lines inside the 1,250-line UserDashboard.) */
export function StudentOverviewTab({
  subscriber, displayName, enrolledCourses, consultationsCount, completionsCount, balances, getCourseLectures,
  onPay, onResume, onPlay, onBrowse, onOpenCourses, onOpenConsultations, onOpenCertificates, onOpenPayments, onOpenReferral,
}: Props): ReactNode {
      const { EGP: totalPaidEGP, SAR: totalPaidSAR, USD: totalPaidUSD } = paidTotals(subscriber?.paymentHistory);
      const earnedCertsCount = (subscriber?.extraCertificateRequests?.filter(r => isCertificateEarned(r.status)).length || 0)
        + completionsCount;
  return (
        <div className="space-y-6">
  
          {/* «خطوتك الجاية» first: the next session, what is owed, the certificate, the next lecture */}
          <StudentNextStepCard
            subscriberId={subscriber?.id}
            balances={balances}
            certificateRequests={subscriber?.extraCertificateRequests || []}
            enrolledCourses={enrolledCourses}
            lectureProgress={subscriber?.lectureProgress || {}}
            getCourseLectures={(id) => getCourseLectures(String(id))}
            onPay={onPay}
            onResume={onResume}
            onCertificates={onOpenCertificates}
          />
  
          {/* Welcome + summary cards */}
          <div className="bg-white rounded-2xl border border-gray-100 p-5 glass-card-premium shadow-xl shadow-gray-200/50 hover:shadow-2xl hover:shadow-primary-500/20 transition-all duration-300 hover:-translate-y-2 border-white/50 backdrop-blur-xl bg-white/70">
            <h2 className="text-lg font-extrabold text-gray-800 mb-1">أهلاً، {displayName} 👋</h2>
            <p className="text-gray-400 text-sm mb-5">هذه نظرة شاملة على حسابك ونشاطك</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'كورس مشترك',  val: enrolledCourses.length,      icon: <BookOpen size={18} />,      color: 'bg-sky-50 text-sky-600',     onClick: onOpenCourses },
                { label: 'استشارة',     val: consultationsCount,    icon: <MessageSquare size={18} />, color: 'bg-violet-50 text-violet-600', onClick: onOpenConsultations },
                { label: 'شهادة',        val: earnedCertsCount,            icon: <Award size={18} />,         color: 'bg-amber-50 text-amber-600',  onClick: onOpenCertificates },
                { label: 'دفعة مسجلة',  val: subscriber?.paymentHistory?.length ?? 0, icon: <CreditCard size={18} />, color: 'bg-green-50 text-green-600', onClick: onOpenPayments },
              ].map((s, i) => (
                <button key={i} onClick={s.onClick}
                  className="flex flex-col items-center gap-1.5 p-4 rounded-2xl border border-gray-100 hover:shadow-md hover:border-gray-200 transition text-center">
                  <span className={`p-2.5 rounded-xl ${s.color}`}>{s.icon}</span>
                  <p className="text-2xl font-extrabold text-gray-800">{s.val}</p>
                  <p className="text-xs text-gray-400">{s.label}</p>
                </button>
              ))}
            </div>
          </div>
  
          {/* Engagement hero — continue learning + progress + certificate */}
          <StudentEngagementHero
            enrolledCourses={enrolledCourses}
            lectureProgress={subscriber?.lectureProgress || {}}
            getCourseLectures={(id) => getCourseLectures(String(id))}
            onResume={onResume}
            onBrowse={onBrowse}
          />
  
          {/* Referral CTA — surfaced on the home tab (was buried in account → referral) */}
          <button
            onClick={onOpenReferral}
            className="w-full text-right bg-gradient-to-l from-emerald-600 to-teal-600 rounded-2xl p-5 text-white shadow flex items-center justify-between gap-3 hover:from-emerald-700 hover:to-teal-700 transition">
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-2xl bg-white/20 grid place-items-center text-2xl">🎁</span>
              <div>
                <p className="font-extrabold text-base">ادعُ أصدقاءك واكسب مكافآت</p>
                <p className="text-xs text-white/80">شارك كود الدعوة — كل صديق يشترك يفيدكما معاً</p>
              </div>
            </div>
            <Share2 size={20} className="shrink-0 opacity-80" />
          </button>
  
          {/* Total paid summary */}
          <div className="bg-gradient-to-br from-primary-600 to-primary-800 rounded-2xl p-5 text-white shadow">
            <p className="text-sm font-bold text-white/70 mb-1">إجمالي ما دفعته</p>
            <div className="flex flex-wrap gap-4 items-end">
              {totalPaidEGP > 0 && <p className="text-3xl font-extrabold">{totalPaidEGP.toLocaleString('ar-EG-u-nu-latn')} <span className="text-base font-medium">ج.م</span></p>}
              {totalPaidSAR > 0 && <p className="text-3xl font-extrabold">{totalPaidSAR.toLocaleString('ar-EG-u-nu-latn')} <span className="text-base font-medium">ر.س</span></p>}
              {totalPaidUSD > 0 && <p className="text-3xl font-extrabold">{totalPaidUSD.toLocaleString('ar-EG-u-nu-latn')} <span className="text-base font-medium">$</span></p>}
              {totalPaidEGP + totalPaidSAR + totalPaidUSD === 0 && <p className="text-xl font-bold text-white/60">لا توجد مدفوعات بعد</p>}
            </div>
            <button onClick={onOpenPayments} className="mt-3 inline-flex min-h-[36px] items-center text-xs text-white/70 hover:text-white underline transition">عرض سجل المدفوعات كاملاً ←</button>
          </div>
  
          {/* Enrolled courses quick view */}
          {enrolledCourses.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-extrabold text-gray-700 text-sm">كورساتي</h3>
                <button onClick={onOpenCourses} className="inline-flex min-h-[36px] items-center text-xs text-primary-600 hover:underline">عرض الكل</button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {enrolledCourses.slice(0, 6).map(course => {
                  const lecs = getCourseLectures(course.id);
                  const total = lecs.length;
                  const watched = total > 0 ? Object.entries(subscriber?.lectureProgress || {}).filter(([lid, pct]) => lecs.some(l => String(l.id) === lid) && (pct as number) >= 90).length : 0;
                  const pct = total > 0 ? Math.round((watched / total) * 100) : 100; // no lectures = fully open course
                  const hasLectures = total > 0;
                  return (
                    <button
                      key={course.id}
                      onClick={() => onPlay(String(course.id))}
                      className="bg-white rounded-2xl overflow-hidden border border-gray-100 flex gap-3 p-3 items-center hover: hover:border-primary-200 text-right w-full group glass-card-premium shadow-xl shadow-gray-200/50 hover:shadow-2xl hover:shadow-primary-500/20 transition-all duration-300 hover:-translate-y-2 border-white/50 backdrop-blur-xl bg-white/70"
                    >
                      <div className="relative flex-shrink-0">
                        {/* A course with no image showed a broken-image box here. */}
                        {course.thumbnail
                          ? <img src={cdnImg(course.thumbnail, 120)} loading="lazy" decoding="async" alt={course.title} className="w-14 h-14 rounded-xl object-cover" />
                          : <div className="w-14 h-14 rounded-xl bg-primary-50 text-primary-500 flex items-center justify-center"><BookOpen size={22} /></div>}
                        <div className="absolute inset-0 rounded-xl bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                          <Play size={18} className="text-white" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-gray-800 line-clamp-1 mb-1 group-hover:text-primary-600 transition">{course.title}</p>
                        {hasLectures ? (
                          <>
                            <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden mb-1">
                              <div className="h-full bg-primary-500 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                            <p className="text-[11px] text-gray-400">{watched}/{total} محاضرة • {pct}% مكتمل</p>
                          </>
                        ) : (
                          <p className="text-[11px] text-primary-500 font-medium">▶ اضغط لمشاهدة الكورس</p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
  
          {/* Recent payments quick view */}
          {(subscriber?.paymentHistory?.length ?? 0) > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-extrabold text-gray-700 text-sm">آخر المدفوعات</h3>
                <button onClick={onOpenPayments} className="inline-flex min-h-[36px] items-center text-xs text-primary-600 hover:underline">عرض الكل</button>
              </div>
              <div className="bg-white rounded-2xl border border-gray-100 overflow-x-auto glass-card-premium shadow-xl shadow-gray-200/50 hover:shadow-2xl hover:shadow-primary-500/20 transition-all duration-300 hover:-translate-y-2 border-white/50 backdrop-blur-xl bg-white/70">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-100">
                      <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">المبلغ</th>
                      <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">طريقة الدفع</th>
                      <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">ملاحظة</th>
                      <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">التاريخ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(subscriber?.paymentHistory ?? []).slice(0, 5).map(p => (
                      <tr key={p.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                        <td className="px-4 py-2.5 font-bold text-primary-700">{p.amount.toLocaleString('ar-EG-u-nu-latn')} {p.currency === 'EGP' ? 'ج.م' : p.currency === 'SAR' ? 'ر.س' : '$'}</td>
                        <td className="px-4 py-2.5 text-gray-500 text-xs">{p.paymentMethod || '—'}</td>
                        <td className="px-4 py-2.5 text-gray-400 text-xs">{p.note || '—'}</td>
                        <td className="px-4 py-2.5 text-gray-400 text-xs">{p.at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
  
          <StudentJourneyTimeline />
  
        </div>
  );
}
