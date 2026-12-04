// «اعملي بعض الارقام التحليله في اعلي الصفحه عن الدقي»: the branch at a glance,
// above the schedule. The figures come from daqqiOverview() and, for the two
// that count clients, from the server; this only lays them out.

import type { daqqiOverview } from './daqqiScheduleUtils';
import { usePhysicalBranch } from '../../../../lib/physicalBranch';

const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');
/** A figure the server has not answered yet reads as a dash, not as a zero. */
const numOrDash = (value: number | null) => (value === null ? '—' : num(value));

export function DaqqiOverviewStrip({ overview, clients, waiting, waitingOld = 0, waitDays = 120 }: {
  overview: ReturnType<typeof daqqiOverview>;
  /** How many clients the branch has, and how many wait for a seat — null until the server answers. */
  clients: number | null;
  waiting: number | null;
  /** Unseated with only older bookings (before `waitDays`): told apart, not counted as waiting now. */
  waitingOld?: number;
  waitDays?: number;
}) {
  const physicalBranch = usePhysicalBranch();
  const share = clients ? Math.round((overview.placed / clients) * 100) : 0;
  const tiles: { label: string; value: string; note: string; tone?: 'attention' }[] = [
    { label: `عملاء ${physicalBranch.label}`, value: numOrDash(clients), note: 'كل عملاء الفرع' },
    { label: 'مسكّنين في روندات', value: num(overview.placed), note: clients === null ? '' : `${num(share)}% من العملاء` },
    {
      label: 'حاجزين ومش مسكّنين', value: numOrDash(waiting), note: `حجزوا آخر ${num(waitDays)} يوم وكورسهم له روند مفتوح${waitingOld > 0 ? ` · غيرهم ${num(waitingOld)} حجز أقدم` : ''}`,
      tone: waiting && waiting > 0 ? 'attention' : undefined,
    },
    {
      label: 'روندات شغالة', value: num(overview.rounds.active),
      // What the running count does not include, said as that: «2 شغالة» above «2 منتهي» read as the same two rounds.
      note: `مش محسوبين: ${num(overview.rounds.fresh)} لسه ما بدأتش · ${num(overview.rounds.finished)} خلصت`,
    },
    {
      label: 'محاضرات الأسبوع ده', value: `${num(overview.week.held)} اشتغلت`,
      note: `${num(overview.week.postponed)} اتأجلت · ${num(overview.week.unanswered)} لسه متسجلتش${overview.week.overdue > 0 ? ` · ${num(overview.week.overdue)} أسبوع فات من غير تسجيل (أجر المحاضر مستنيه)` : ''}`,
      tone: overview.week.unanswered > 0 || overview.week.overdue > 0 ? 'attention' : undefined,
    },
    { label: 'محصّل الروندات المفتوحة', value: `${num(overview.collected)} ج.م`, note: `المتبقي ${num(overview.remaining)} ج.م${overview.prior > 0 ? ` · قبل السيستم ${num(overview.prior)}` : ''}` },
  ];
  return (
    <div className="hidden grid-cols-2 gap-2 md:grid sm:grid-cols-3 xl:grid-cols-6">
      {tiles.map(tile => (
        <div key={tile.label}
          className={`min-w-0 rounded-xl border px-3 py-2.5 ${tile.tone === 'attention' ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
          <p className="truncate text-[11px] font-semibold text-gray-500">{tile.label}</p>
          <p className={`mt-0.5 truncate text-lg font-extrabold ${tile.tone === 'attention' ? 'text-amber-800' : 'text-gray-900'}`}>{tile.value}</p>
          <p className="truncate text-[10px] text-gray-500">{tile.note}</p>
        </div>
      ))}
    </div>
  );
}
