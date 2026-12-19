import { isCollectionJob } from '../../../constants/permissions';
import { useEffect, useState } from 'react';
import { CalendarRange, HandCoins, Users } from 'lucide-react';
import type { StaffMember } from '../../../types';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useStaffHomeSummary } from '../useStaffHomeSummary';
import MyWorkRecordPanel from '../staff-settings/MyWorkRecordPanel';
import MyTargetCard from './MyTargetCard';

type Notify = (kind: 'success' | 'error' | 'warning' | 'info', message: string) => void;

const egp = (value: number) => `${Math.round(value).toLocaleString('ar-EG-u-nu-latn')} ج.م`;

/** The month's signups week by week, counted by the database (GET /api/staff/home-summary). The target itself is MyTargetCard's. */
function SignupWeeks({ staff }: { staff: StaffMember }) {
  const { summary } = useStaffHomeSummary(staff);
  const weeksData = (summary?.signups.weeks ?? [0, 0, 0, 0]).map((count, index) => ({ label: `أسبوع ${index + 1}`, count }));
  const m = { weeksData, maxWeekCount: Math.max(...weeksData.map(week => week.count), 1) };
  return (
    <div>
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <h3 className="mb-4 flex items-center gap-2 font-extrabold text-gray-900"><CalendarRange size={16} className="text-indigo-500" /> أسابيع الشهر</h3>
        <div className="flex h-32 items-end gap-3 px-1">
          {m.weeksData.map((week, index) => (
            <div key={week.label} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-xs font-bold text-gray-700">{week.count}</span>
              <div className="w-full rounded-t-lg"
                style={{ height: `${Math.max(8, (week.count / m.maxWeekCount) * 96)}px`, opacity: week.count ? 1 : 0.3,
                  background: index === m.weeksData.length - 1 ? 'linear-gradient(180deg,#10b981,#059669)' : 'linear-gradient(180deg,#6366f1,#4f46e5)' }} />
              <span className="text-[10px] text-gray-400">{week.label}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

type PaymentFigures = { today: number; week: number; month: number; paying: number };

function CollectionFigures({ staff }: { staff: StaffMember }) {
  // The money of the person's own clients, summed by the database (GET /api/staff/payments?summary=1).
  const { summary } = useStaffHomeSummary(staff);
  const [figures, setFigures] = useState<PaymentFigures>({ today: 0, week: 0, month: 0, paying: 0 });
  useEffect(() => {
    let cancelled = false;
    mysqlAdmin.adminGet<{ summary?: PaymentFigures }>('/staff/payments?summary=1&limit=1')
      .then(answer => { if (!cancelled && answer.summary) setFigures(answer.summary); })
      .catch(() => { /* the cards stay at zero */ });
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        { label: 'اتحصّل النهارده', value: egp(figures.today), icon: HandCoins, tone: 'from-emerald-500 to-teal-600' },
        { label: 'الأسبوع ده', value: egp(figures.week), icon: HandCoins, tone: 'from-sky-500 to-blue-600' },
        { label: 'الشهر ده', value: egp(figures.month), icon: HandCoins, tone: 'from-indigo-500 to-violet-600' },
        { label: 'عملاء دفعوا الشهر ده', value: `${figures.paying} من ${summary?.clients ?? 0}`, icon: Users, tone: 'from-amber-400 to-orange-500' },
      ].map(({ label, value, icon: Icon, tone }) => (
        <div key={label} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <span className={`mb-2 grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br ${tone} text-white`}><Icon size={17} /></span>
          <div className="text-lg font-black text-gray-900">{value}</div>
          <div className="text-[11px] font-bold text-gray-500">{label}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * أدائي — the numbers of the job, whichever job it is, then the server's record
 * of achievements and targets month by month.
 */
export function MyPerformanceSection({ staff, notify }: {
  staff: StaffMember; notify: Notify;
}) {
  const role = String(staff.role || '').toLowerCase();
  return (
    <div className="space-y-5">
      {/* «هدف الشهر» (8 Dec 2026): the target the bonus is paid on, from the same source as «إحصائياتي» — every round, what is left, what a day needs. */}
      <MyTargetCard />
      {isCollectionJob(role) && <CollectionFigures staff={staff} />}
      {role !== 'collection' && <SignupWeeks staff={staff} />}
      <MyWorkRecordPanel notify={notify} part="record" />
    </div>
  );
}
