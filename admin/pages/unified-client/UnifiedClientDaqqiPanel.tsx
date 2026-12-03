import { itemTitle } from '../../lib/itemTitle';
import type { Course, DaqqiRound, SubscriberItem } from '../../types';
import { attendeeMoney } from '../dashboard/tabs/daqqi/daqqiScheduleUtils';

interface UnifiedClientDaqqiPanelProps {
  rounds: DaqqiRound[];
  courses: Course[];
  subscriber: SubscriberItem;
}

const roundStatusClass: Record<DaqqiRound['status'], string> = {
  new: 'bg-blue-100 text-blue-700',
  active: 'bg-green-100 text-green-700',
  finished: 'bg-gray-100 text-gray-600',
};

const roundStatusLabel: Record<DaqqiRound['status'], string> = {
  new: 'جديدة',
  active: 'جارية',
  finished: 'منتهية',
};

export function UnifiedClientDaqqiPanel({ rounds, courses, subscriber }: UnifiedClientDaqqiPanelProps) {
  return (
    <div id="section-daqqi" className="space-y-4">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-1 h-5 rounded-full bg-slate-500 flex-shrink-0" />
        <h3 className="font-extrabold text-gray-800 text-sm flex items-center gap-2 flex-1">
          🗓️ جدول كورسات الدقي
        </h3>
        <span className="text-[11px] font-semibold text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">{rounds.length}</span>
      </div>

      {rounds.map(round => {
        const roundCourse = courses.find(course => course.id === round.courseId);
        const attendee = round.attendees.find(item => item.subscriberId === subscriber.id);
        const coursePrice = roundCourse?.price?.EGP ?? 0;
        // The same figures as the round's roster, from the same function: collected here,
        // paid before the system, against the price this client agreed (their track's when
        // they hold the course in one).
        const money = attendee ? attendeeMoney(attendee, coursePrice) : null;
        const paidToward = money?.paid ?? 0;
        const remaining = money?.remaining ?? 0;

        return (
          <div key={round.id} className="border border-gray-200 rounded-xl p-4 bg-white shadow-sm">
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <p className="font-extrabold text-gray-900 text-sm">{itemTitle(round.courseId)}</p>
                <p className="text-xs text-gray-500 mt-0.5">روند رقم: <span className="font-mono font-bold text-indigo-600">#{round.code}</span></p>
              </div>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${roundStatusClass[round.status] || 'bg-gray-100 text-gray-600'}`}>
                {roundStatusLabel[round.status] || round.status}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="bg-gray-50 rounded-lg p-2">
                <p className="text-gray-400 text-[10px]">اليوم</p>
                <p className="font-bold text-gray-700">{round.dayOfWeek}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-2">
                <p className="text-gray-400 text-[10px]">الموعد</p>
                <p className="font-bold text-gray-700">{round.timeSlot}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-2">
                <p className="text-gray-400 text-[10px]">تاريخ البدء</p>
                <p className="font-bold text-gray-700">{round.startDate}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-2">
                <p className="text-gray-400 text-[10px]">المحاضر</p>
                <p className="font-bold text-gray-700 truncate">{round.instructorName}</p>
              </div>
            </div>

            {attendee && (
              <div className="mt-3 grid grid-cols-3 gap-2">
                <div className="bg-green-50 rounded-lg p-2 text-center border border-green-100">
                  <p className="font-extrabold text-green-700">{paidToward.toLocaleString('ar-EG-u-nu-latn')} ج.م</p>
                  <p className="text-[10px] text-gray-400">مدفوع{(attendee.amountPrior ?? 0) > 0 ? ' (شامل قبل السيستم)' : ''}{attendee.trackTitle ? ` · مسار ${attendee.trackTitle}` : ''}</p>
                </div>
                <div className={`rounded-lg p-2 text-center border ${remaining > 0 ? 'bg-red-50 border-red-100' : 'bg-green-50 border-green-100'}`}>
                  {remaining > 0 ? (
                    <>
                      <p className="font-extrabold text-red-600">{remaining.toLocaleString('ar-EG-u-nu-latn')} ج.م</p>
                      <p className="text-[10px] text-gray-400">متبقي</p>
                    </>
                  ) : (
                    <>
                      <p className="font-bold text-green-700 text-sm">✅</p>
                      <p className="text-[10px] text-gray-400">مكتمل</p>
                    </>
                  )}
                </div>
                <div className="bg-blue-50 rounded-lg p-2 text-center border border-blue-100">
                  <p className="font-extrabold text-blue-700">{attendee.attendedLectures ?? 0}</p>
                  <p className="text-[10px] text-gray-400">محاضرات حضرها</p>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
