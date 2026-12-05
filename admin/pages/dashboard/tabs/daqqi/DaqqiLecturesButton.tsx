import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CalendarCheck } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import type { DaqqiRound } from '../../../../types';
import { roundMarks, weekEndOf } from './daqqiScheduleUtils';

const STATE_LABEL = { held: 'اشتغلت', postponed: 'اتأجلت', unmarked: 'متسجلتش' } as const;
const STATE_TONE = { held: 'bg-green-100 text-green-800', postponed: 'bg-red-100 text-red-700', unmarked: 'bg-gray-100 text-gray-500' } as const;

/**
 * The round's lectures behind ONE button in the actions column (4 Dec 2026, the owner: the chips in the lecture column
 * «غلط تماما … لازم يكون زر واحد في ازرار الاجراءات فقط»). The button shows how many past weeks nobody marked; it opens
 * the weeks as a list, each answered «اشتغلت» / «اتأجلت» (or cleared).
 */
export function DaqqiLecturesButton({ round, onMark }: {
  round: DaqqiRound;
  onMark: (roundId: string, held: boolean | null, week: string) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  // The money the round's clients paid, by day (GET …/collected); each held lecture takes what was paid from its day up to the next held one (5 Dec 2026).
  const [days, setDays] = useState<{ day: string; course?: number; other?: number }[] | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    mysqlAdmin.adminGet<{ days: { day: string; course?: number; other?: number }[] }>(`/admin/daqqi-rounds/${encodeURIComponent(round.id)}/collected`)
      .then(answer => { if (alive) setDays(answer.days || []); }, () => { if (alive) setDays([]); });
    return () => { alive = false; };
  }, [open, round.id]);
  const marks = roundMarks(round);
  // Up to this week's end, so this week's lecture is listed before its day; «late» stays as of today (Ops review, 4 Dec 2026).
  const sessions = roundMarks(round, weekEndOf()).sessions.map(session => ({ ...session, overdue: marks.sessions.some(past => past.week === session.week && past.overdue) }));
  if (!sessions.length) return null;
  const late = marks.overdue;
  // The held lectures in order: the n-th is lecture n of the attendance marks (presentByLecture).
  const held = sessions.filter(session => session.state === 'held');
  const lectureOf = new Map(held.map((session, index) => [session.week, index + 1]));
  const collectedOf = (week: string) => {
    if (!days) return null;
    const at = held.findIndex(session => session.week === week);
    if (at < 0) return null;
    const from = at === 0 ? '' : held[at].date;
    const until = held[at + 1]?.date || '9999-12-31';
    const inWindow = days.filter(row => row.day >= from && row.day < until);
    if (inWindow.some(row => row.course === undefined)) return null; // not shown to this account
    return { course: inWindow.reduce((sum, row) => sum + (row.course || 0), 0), other: inWindow.reduce((sum, row) => sum + (row.other || 0), 0) };
  };
  const money = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');
  const mark = async (week: string, held: boolean | null) => {
    setBusy(week);
    try { await onMark(round.id, held, week); } finally { setBusy(''); }
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        title={late ? `${late} محاضرة عدّى عليها أسبوع ومتسجلتش — أجر المحاضر بيتحسب منها` : 'تسجيل المحاضرات: اشتغلت ولا اتأجلت'}
        className={`h-6 shrink-0 rounded px-1.5 text-[10px] font-bold whitespace-nowrap transition ${late ? 'bg-red-100 text-red-700 hover:bg-red-200' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'}`}>
        المحاضرات{late ? ` (${late})` : ''}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} size="lg" tone="indigo" icon={<CalendarCheck size={16} />}
          title="محاضرات الروند" subtitle={`${round.code || ''} — اشتغلت ${marks.held} · اتأجلت ${sessions.filter(session => session.state === 'postponed').length} · متسجلتش ${sessions.filter(session => session.state === 'unmarked').length}`}>
          <div dir="rtl" className="max-h-[60vh] space-y-1 overflow-y-auto">
            {sessions.map((session, index) => (
              <div key={session.week} className={`flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${session.overdue ? 'border-red-300 bg-red-50' : 'border-gray-100'}`}>
                <span className="w-16 shrink-0 font-bold text-gray-700">أسبوع {index + 1}</span>
                <span className="w-24 shrink-0 text-gray-500" dir="ltr">{session.date}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${STATE_TONE[session.state]}`}>{STATE_LABEL[session.state]}</span>
                {session.overdue && <span className="shrink-0 text-[10px] font-bold text-red-600">مهم</span>}
                {lectureOf.has(session.week) && (() => {
                  const came = round.presentByLecture?.[String(lectureOf.get(session.week))];
                  const paid = collectedOf(session.week);
                  return (
                    <span className="shrink-0 text-[10px] text-gray-600" title="اللي حضروا، والفلوس اللي اتحصلت من عملاء الروند من يوم المحاضرة لحد المحاضرة اللي بعدها (الكورس + غيره)">
                      حضر <b>{came ?? '—'}</b>
                      {paid && <> · اتحصل <b className="text-emerald-700">{money(paid.course + paid.other)}</b> ج{paid.other > 0 && <span className="text-gray-400"> (منها {money(paid.other)} غير الكورس)</span>}</>}
                    </span>
                  );
                })()}
                <span className="flex-1" />
                <button type="button" disabled={busy === session.week} onClick={() => void mark(session.week, true)}
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${session.state === 'held' ? 'bg-green-600 text-white' : 'bg-green-50 text-green-800 hover:bg-green-100'}`}>اشتغلت</button>
                <button type="button" disabled={busy === session.week} onClick={() => void mark(session.week, false)}
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${session.state === 'postponed' ? 'bg-red-600 text-white' : 'bg-red-50 text-red-700 hover:bg-red-100'}`}>اتأجلت</button>
                {session.state !== 'unmarked' && (
                  <button type="button" disabled={busy === session.week} onClick={() => void mark(session.week, null)}
                    className="rounded bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-600 hover:bg-gray-200">شيل</button>
                )}
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
