import { useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import type { Bundle, Course, DaqqiRound } from '../../../../types';
import { itemTitle } from '../../../../lib/itemTitle';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { courseBundles, roundLecture } from './daqqiScheduleUtils';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The round's first weekly slot after today: where the next course of the path picks up. */
export function nextSlotAfterToday(startDate: string, today: string = cairoDateOnly()): string {
  const start = Date.parse(String(startDate || '').slice(0, 10));
  const now = Date.parse(today);
  if (!Number.isFinite(start)) return today;
  const weeks = start > now ? 0 : Math.floor((now - start) / (7 * DAY_MS)) + 1;
  return new Date(start + weeks * 7 * DAY_MS).toISOString().slice(0, 10);
}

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
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(round.attendees.map(attendee => attendee.subscriberId)));
  const [saving, setSaving] = useState(false);

  const toggle = (id: string) => setChosen(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const save = async () => {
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
        notify('success', `اتعملت التكملة: ${itemTitle(courseId, null, courses)} بـ ${fresh.attendees.length} عميل، والروند القديم بقى منتهي.`);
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
            <span>العملاء اللي هيكمّلوا</span>
            <button type="button" onClick={() => setChosen(chosen.size === round.attendees.length ? new Set() : new Set(round.attendees.map(a => a.subscriberId)))}
              className="text-indigo-600 hover:underline">{chosen.size === round.attendees.length ? 'شيل الكل' : 'اختار الكل'}</button>
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-gray-100 p-2">
            {round.attendees.map(attendee => (
              <label key={attendee.subscriberId} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-gray-50">
                <input type="checkbox" checked={chosen.has(attendee.subscriberId)} onChange={() => toggle(attendee.subscriberId)} />
                <span className="font-semibold text-gray-800">{attendee.name}</span>
                <span className="text-gray-400" dir="ltr">{attendee.phone}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
