// «جدول الدقي» for the sales team: the filter over the rounds the server already narrowed (not started, or on lecture 1 or 2), the options of the filters and the seven
// days of a calendar week. Pure, so each is tested (api/tests/salesDaqqiScheduleModelPinned.test.js).
import type { SalesScheduleRound } from '../../../../lib/mysqlapi';

export type Stage = '' | '0' | '1' | '2';
export type Filters = { course: string; instructor: string; day: string; slot: string; stage: Stage };
export const NO_FILTERS: Filters = { course: '', instructor: '', day: '', slot: '', stage: '' };
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

export const anyFilter = (f: Filters): boolean => Boolean(f.course || f.instructor || f.day || f.slot || f.stage);

/** The rounds that match every filter set, the earliest start first; the input is not reordered. */
export function filterRounds(all: SalesScheduleRound[], f: Filters): SalesScheduleRound[] {
  return all
    .filter(round => (!f.course || round.courseId === f.course) && (!f.instructor || round.instructorId === f.instructor)
      && (!f.day || round.dayOfWeek === f.day) && (!f.slot || round.timeSlot === f.slot) && (f.stage === '' || String(round.lecture) === f.stage))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** The courses to filter by, once each, by id and title (the id when a title is missing). */
export const courseOptions = (all: SalesScheduleRound[]): [string, string][] => [...new Map(all.map(round => [round.courseId, round.courseTitle || round.courseId] as [string, string])).entries()];
/** The instructors to filter by: only rounds that name one. */
export const instructorOptions = (all: SalesScheduleRound[]): [string, string][] => [...new Map(all.filter(round => round.instructorId).map(round => [round.instructorId, round.instructorName] as [string, string])).entries()];

/** The seven days of a week as the calendar draws them: the date, the weekday's name, the day number and the month's name. `dateOf(i)` gives the date `i` days in. */
export function weekDays(dateOf: (index: number) => string, dayNames: string[]) {
  return Array.from({ length: 7 }, (_, index) => {
    const dateStr = dateOf(index);
    const date = new Date(`${dateStr}T00:00:00Z`);
    return { dateStr, dayName: dayNames[date.getUTCDay()], dayNum: date.getUTCDate(), month: MONTHS[date.getUTCMonth()] };
  });
}
