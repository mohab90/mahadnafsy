import { useState } from 'react';
import type { DaqqiRound } from '../../../../types';
import { roundMarks } from './daqqiScheduleUtils';

const CHIP: Record<'held' | 'postponed' | 'unmarked', string> = {
  held: 'bg-green-100 text-green-800 border-green-200',
  postponed: 'bg-red-100 text-red-700 border-red-200',
  unmarked: 'bg-white text-gray-400 border-gray-200',
};
const STATE_LABEL = { held: 'اشتغلت', postponed: 'اتأجلت', unmarked: 'متسجلتش' } as const;

/**
 * The round's weeks, one chip each (3 Dec 2026, the owner): light green a lecture held, light red one postponed, white one nobody
 * marked — red-ringed with «!» a week after its day. A chip opens the three answers, so a past week can be marked too.
 */
export function DaqqiWeekStrip({ round, onMark }: {
  round: DaqqiRound;
  onMark: (roundId: string, held: boolean | null, week: string) => void | Promise<void>;
}) {
  const [open, setOpen] = useState('');
  const { sessions } = roundMarks(round);
  if (!sessions.length) return null;
  const picked = sessions.find(session => session.week === open);
  const pick = async (held: boolean | null) => { await onMark(round.id, held, open); setOpen(''); };
  return (
    <div className="mt-1" onClick={event => event.stopPropagation()}>
      <div className="flex max-w-[9rem] flex-wrap justify-center gap-0.5">
        {sessions.map((session, index) => (
          <button key={session.week} type="button" onClick={() => setOpen(open === session.week ? '' : session.week)}
            title={`أسبوع ${index + 1} — ${session.date}: ${STATE_LABEL[session.state]}${session.overdue ? ' (عدّى عليها أسبوع — مهم)' : ''}`}
            className={`h-4 min-w-4 rounded border px-0.5 text-[9px] font-bold leading-none ${CHIP[session.state]} ${session.overdue ? 'ring-1 ring-red-500 text-red-600' : ''} ${open === session.week ? 'outline outline-1 outline-blue-500' : ''}`}>
            {session.overdue ? '!' : index + 1}
          </button>
        ))}
      </div>
      {picked && (
        <div className="mt-1 flex items-center justify-center gap-0.5 text-[10px] font-bold">
          <span className="text-gray-500">{picked.date}:</span>
          <button type="button" onClick={() => void pick(true)} className="rounded bg-green-100 px-1 text-green-800 hover:bg-green-200">اشتغلت</button>
          <button type="button" onClick={() => void pick(false)} className="rounded bg-red-100 px-1 text-red-700 hover:bg-red-200">اتأجلت</button>
          {picked.state !== 'unmarked' && <button type="button" onClick={() => void pick(null)} className="rounded bg-gray-100 px-1 text-gray-600 hover:bg-gray-200">شيل</button>}
        </div>
      )}
    </div>
  );
}
