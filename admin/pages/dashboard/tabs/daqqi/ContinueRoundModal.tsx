import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import type { Bundle, Course, DaqqiRound } from '../../../../types';
import { itemTitle } from '../../../../lib/itemTitle';
import { courseBundles, nextSlotAfterToday, roundLecture } from './daqqiScheduleUtils';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

export { nextSlotAfterToday };

/** The courses after this one in the path — the first is the one the path goes on to. */
export function nextCoursesInPath(bundles: Bundle[], courseId: string, pathId = ''): Course[] {
  const paths = courseBundles(bundles, courseId);
  const path = paths.find(bundle => bundle.id === pathId) || paths[0];
  if (!path) return [];
  const at = path.courses.findIndex(course => course.id === courseId);
  return path.courses.slice(at + 1);
}

/**
 * «تكملة» (3 Dec 2026, the owner): a round that has run its course goes on to the next course of its path — the old round is
 * finished, and a new one, same day, hour, hall, desk and lecturer, starts with the clients chosen here.
 *
 * 18 Dec 2026, the owner: «كل العملاء بتروح فى الجزء الجديد بدون تاكيد مننا — دا لازم يتعدل وناكد مين العميل اللى اتنقل للكورس الجديد من المسار ومين لاء».
 * Every client was ticked in advance. Now nobody is: each row says whether the client holds the next course (the server's own seat rule), the desk ticks who
 * goes on, and is asked once more with both lists — who goes on and who stays behind — before anything is made.
 */
export function ContinueRoundModal({ round, courses, bundles, coursePath, onClose, addRound, updateRound, notify }: {
  round: DaqqiRound;
  courses: Course[];
  bundles: Bundle[];
  coursePath: string;
  onClose: () => void;
  addRound: (round: DaqqiRound) => Promise<boolean>;
  updateRound: (round: DaqqiRound) => Promise<boolean>;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const options = useMemo(() => nextCoursesInPath(bundles, round.courseId, coursePath), [bundles, round.courseId, coursePath]);
  const [courseId, setCourseId] = useState(options[0]?.id || '');
  const [startDate, setStartDate] = useState(nextSlotAfterToday(round.startDate));
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [holding, setHolding] = useState<Record<string, { holds: boolean; why: string | null }> | null>(null);
  useEffect(() => {
    if (!courseId) return;
    let live = true;
    setHolding(null);
    mysqlAdmin.daqqiContinueCheck(round.id, courseId)
      .then(result => { if (live) setHolding(result.clients || {}); })
      .catch(() => { if (live) setHolding({}); });
    return () => { live = false; };
  }, [round.id, courseId]);
  const holders = round.attendees.filter(attendee => holding?.[attendee.subscriberId]?.holds);

  const toggle = (id: string) => setChosen(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const save = async () => {
    const going = round.attendees.filter(attendee => chosen.has(attendee.subscriberId));
    const staying = round.attendees.filter(attendee => !chosen.has(attendee.subscriberId));
    const unpaidGoing = going.filter(attendee => holding && !holding[attendee.subscriberId]?.holds);
    const names = (list: typeof going) => list.map(attendee => attendee.name).join('، ') || 'مفيش';
    if (!await confirmDialog(`هيكمّلوا في «${itemTitle(courseId, null, courses)}» (${going.length}): ${names(going)}\n\nمش هيكمّلوا (${staying.length}): ${names(staying)}`
      + (unpaidGoing.length ? `\n\nتنبيه: ${names(unpaidGoing)} مش دافعين الكورس ده لسه.` : ''))) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const fresh: DaqqiRound = {
        id: `daqqi-${Date.now()}`, code: '', branch: round.branch,
        courseId, instructorId: round.instructorId, instructorName: round.instructorName,
        receptionId: round.receptionId, receptionName: round.receptionName,
        dayOfWeek: round.dayOfWeek, timeSlot: round.timeSlot, startDate,
        room: round.room, roomId: round.roomId, roomName: round.roomName,
        status: 'new', createdAt: now,
        attendees: round.attendees.filter(attendee => chosen.has(attendee.subscriberId))
          .map(attendee => ({ subscriberId: attendee.subscriberId, name: attendee.name, phone: attendee.phone, bookedAt: now, amountPaid: 0 })),
      };
      if (!await addRound(fresh)) throw new Error('الروند الجديد ماتعملش');
      const finished = { ...round, status: 'finished' as const, currentLecture: Math.max(roundLecture(round), ...round.attendees.map(a => Number(a.attendedLectures) || 0)) };
      if (!await updateRound(finished)) {
        notify('error', 'الروند الجديد اتعمل، بس القديم ماتقفلش — اقفله «منتهي» بإيدك.');
      } else {
        const left = round.attendees.length - fresh.attendees.length;
        notify('success', `اتعملت التكملة: ${itemTitle(courseId, null, courses)} بـ ${fresh.attendees.length} عميل${left ? `، و${left} فضلوا في الروند القديم` : ''}، والروند القديم بقى منتهي.`);
      }
      onClose();
    } catch (error) {
      notify('error', (error as Error).message || 'ماتعملتش التكملة');
    } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} size="md" tone="indigo" closeOnBackdrop={false} icon={<ArrowLeftRight size={16} />}
      title="تكملة الروند للكورس اللي بعده" subtitle={`${itemTitle(round.courseId, null, courses)} — ${round.code || ''}`}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl px-3 py-2 text-xs font-bold text-gray-500 hover:bg-gray-100">إلغاء</button>
          <button type="button" onClick={() => void save()} disabled={saving || !courseId || !startDate || chosen.size === 0}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
            {saving ? 'بيتعمل…' : `اعمل التكملة (${chosen.size} عميل)`}
          </button>
        </div>
      )}>
      <div dir="rtl" className="space-y-3 text-sm">
        {options.length === 0 ? (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">الكورس ده آخر كورس في مساره — مفيش كورس بعده.</p>
        ) : (
          <label className="block text-xs font-bold text-gray-600">الكورس اللي بعده
            <select value={courseId} onChange={event => setCourseId(event.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm">
              {options.map(course => <option key={course.id} value={course.id}>{itemTitle(course.id, null, courses)}</option>)}
            </select>
          </label>
        )}
        <label className="block text-xs font-bold text-gray-600">يبدأ يوم
          <input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        </label>
        <p className="text-[11px] text-gray-500">نفس اليوم والميعاد والقاعة والريسبشن والمحاضر — تقدر تعدّلهم من الروند الجديد بعدين.</p>
        <div>
          <div className="mb-1 flex items-center justify-between text-xs font-bold text-gray-600">
            <span>علّم على العملاء اللي هيكمّلوا</span>
            <span className="flex gap-3">
              <button type="button" disabled={!holders.length} onClick={() => setChosen(new Set(holders.map(a => a.subscriberId)))}
                className="text-emerald-700 hover:underline disabled:opacity-40">اختار الدافعين بس ({holders.length})</button>
              {chosen.size > 0 && <button type="button" onClick={() => setChosen(new Set())} className="text-gray-500 hover:underline">شيل الكل</button>}
            </span>
          </div>
          {holding === null && courseId && <p className="mb-1 text-[11px] text-gray-400">بنشوف مين دافع الكورس ده…</p>}
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-gray-100 p-2">
            {round.attendees.map(attendee => (
              <label key={attendee.subscriberId} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-gray-50">
                <input type="checkbox" checked={chosen.has(attendee.subscriberId)} onChange={() => toggle(attendee.subscriberId)} />
                <span className="font-semibold text-gray-800">{attendee.name}</span>
                <span className="text-gray-400" dir="ltr">{phoneShown(attendee.phone)}</span>
                {holding && (holding[attendee.subscriberId]?.holds
                  ? <span className="ms-auto shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">دافع الكورس ده</span>
                  : <span className="ms-auto shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700" title={holding[attendee.subscriberId]?.why || ''}>مش دافع لسه</span>)}
              </label>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
