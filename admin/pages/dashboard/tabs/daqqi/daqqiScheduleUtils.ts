import { itemTitle } from '../../../../lib/itemTitle';
import type { Bundle, CommunicationRecord, Course, DaqqiDayOfWeek, DaqqiRound, DaqqiRoundAttendee, DaqqiTimeSlot, SubscriberItem } from '../../../../types';
import { cairoDateOnly, cairoWeekStart } from '../../../../../shared/cairoDate';

export type DaqqiDraftType = {
  courseId: string;
  instructorId: string;
  receptionId: string;
  roomId: string;
  dayOfWeek: DaqqiDayOfWeek;
  startDate: string;
  timeSlot: DaqqiTimeSlot;
};

export const blankDaqqiDraft = (): DaqqiDraftType => ({
  courseId: '',
  instructorId: '',
  receptionId: '',
  roomId: '',
  dayOfWeek: 'الأحد' as DaqqiDayOfWeek,
  startDate: cairoDateOnly(),
  timeSlot: 'مساءً' as DaqqiTimeSlot,
});

const DAY_MS = 24 * 60 * 60 * 1000;
// Calendar days as UTC midnights: a day-only date has no zone to drift in, and
// cairoDateOnly of a UTC midnight names that same day.
const isoDay = (at: number) => cairoDateOnly(at);
const dayAt = (value?: string | null) => (value ? Date.parse(String(value).slice(0, 10)) : NaN);
const mondayOf = (at: number) => at - ((new Date(at).getUTCDay() + 6) % 7) * DAY_MS;

/** The postponed weeks as Monday keys; a Sunday key (filed by the old UTC week key) is the Monday after it. */
const postponedMondays = (postponedWeeks?: string[]): Set<string> => new Set((postponedWeeks || [])
  .map(dayAt)
  .filter(Number.isFinite)
  .map(at => isoDay(new Date(at).getUTCDay() === 0 ? at + DAY_MS : mondayOf(at))));

/**
 * The lecture a round is on: the lectures HELD up to today — one a week from
 * the start date, a postponed week not counted and not moving the course on —
 * 1 while the first is still to come. Counted as the server counts it
 * (api/lib/daqqiLecture.js lectureToday); the schedule reads the server's
 * figure (round.lecture) and this only stands in when a row has none.
 */
export const calcCurrentLecture = (startDate: string, postponedWeeks?: string[], today: string = cairoDateOnly()): number => {
  const start = dayAt(startDate);
  if (!Number.isFinite(start)) return 1;
  const days = Math.floor((dayAt(today) - start) / DAY_MS);
  if (days < 0) return 1;
  const postponed = postponedMondays(postponedWeeks);
  let held = 0;
  for (let week = 0; week <= Math.floor(days / 7); week++) {
    if (!postponed.has(isoDay(mondayOf(start + week * 7 * DAY_MS)))) held += 1;
  }
  return Math.max(1, held);
};

/** «الجديدة بس»: the server's flag, or, for a row without it, not finished and at most two lectures held. */
export const roundIsNew = (round: Pick<DaqqiRound, 'startDate' | 'postponedWeeks' | 'status' | 'isNew'>): boolean =>
  typeof round.isNew === 'boolean' ? round.isNew
    : (round.status || 'new') !== 'finished' && calcCurrentLecture(round.startDate, round.postponedWeeks) <= 2;

export type RoundSession = NonNullable<DaqqiRound['sessions']>[number];

/**
 * The round's weeks as the desk marked them — the server's roundMarks (api/lib/daqqiLecture.js), counted the same way here so a
 * week marked on this screen shows at once (an edit drops the server's figures until the next read). 3 Dec 2026, the owner:
 * the count moves only on «اشتغلت»; a past week nobody marked is overdue a week after its day.
 */
/** The Sunday that closes this week (Cairo): a lecture later this week can be answered before its day («اتأجلت» ahead), as the old ✓/✗ allowed. */
export const weekEndOf = (today: string = cairoDateOnly()) => isoDay(mondayOf(dayAt(today)) + 6 * DAY_MS);

export const roundMarks = (round: Pick<DaqqiRound, 'startDate' | 'postponedWeeks' | 'heldWeeks'>, today: string = cairoDateOnly()) => {
  const start = dayAt(round.startDate);
  const empty = { sessions: [] as RoundSession[], held: 0, overdue: 0 };
  if (!Number.isFinite(start)) return empty;
  const postponedKeys = postponedMondays(round.postponedWeeks);
  const heldKeys = postponedMondays(round.heldWeeks);
  const startMonday = isoDay(mondayOf(start));
  const todayMonday = isoDay(mondayOf(dayAt(today)));
  if (todayMonday < startMonday) return empty;
  const weekAgo = isoDay(dayAt(today) - 7 * DAY_MS);
  const sessions: RoundSession[] = [];
  for (let at = start, n = 1; n <= 200; at += 7 * DAY_MS, n++) {
    const date = isoDay(at);
    const week = isoDay(mondayOf(at));
    if (week > todayMonday) break;
    const state: RoundSession['state'] = heldKeys.has(week) ? 'held' : postponedKeys.has(week) ? 'postponed' : 'unmarked';
    if (state === 'unmarked' && date > today) break;
    sessions.push({ week, date, state, overdue: state === 'unmarked' && date < weekAgo });
  }
  const held = [...heldKeys].filter(key => key >= startMonday && key <= todayMonday).length;
  return { sessions, held, overdue: sessions.filter(session => session.overdue).length };
};

/** The round's first weekly slot after today — where «تكملة» to the next course of the path picks up. */
export const nextSlotAfterToday = (startDate: string, today: string = cairoDateOnly()): string => {
  const start = dayAt(startDate);
  const now = dayAt(today);
  if (!Number.isFinite(start)) return today;
  const weeks = start > now ? 0 : Math.floor((now - start) / (7 * DAY_MS)) + 1;
  return isoDay(start + weeks * 7 * DAY_MS);
};

/** The round's lecture: a finished round's as the server sent it; a running one's, the weeks marked held (roundMarks). */
export const roundLecture = (round: Pick<DaqqiRound, 'startDate' | 'postponedWeeks' | 'heldWeeks' | 'lecture' | 'status' | 'currentLecture'>): number =>
  round.status === 'finished'
    ? (typeof round.lecture === 'number' ? round.lecture : Number(round.currentLecture) || 0)
    : roundMarks(round).held;

// This week's Monday in Cairo, the key a postponed week is stored under. Built
// on the instant and formatted in UTC, it named Sunday between midnight and
// 02:00 or 03:00, so a week postponed then was filed under a key nothing read.
export const getCurrentWeekKey = (): string => cairoWeekStart(1);

const normalizeDaqqiBranchId = (value?: string | null) =>
  String(value || '').toUpperCase().replace(/[-\s]/g, '_');

const parseDaqqiBranchIds = (content: Record<string, string>) => {
  const ids = new Set<string>(['daqqi', 'DAQQI']);
  try {
    const raw = content['institute.branches'];
    if (raw) {
      const branches: { id: string; label: string }[] = JSON.parse(raw);
      branches.forEach(branch => {
        if (normalizeDaqqiBranchId(branch.id) === 'DAQQI' || (branch.label || '').includes('دق')) {
          ids.add(branch.id);
        }
      });
    }
  } catch {
    // Keep default DAQQI ids when admin branch settings are malformed.
  }
  return ids;
};



export const isEnrolledInCourse = (bundles: Bundle[], enrolledIds: string[], courseId: string): boolean => {
  if (enrolledIds.includes(courseId)) return true;
  return enrolledIds.some(enrolledId => {
    if (!enrolledId.startsWith('bundle:')) return false;
    const bundle = bundles.find(item => item.id === enrolledId.replace('bundle:', ''));
    return bundle?.courses.some(course => course.id === courseId) ?? false;
  });
};

/**
 * Rounds in the order a desk wants them: the client's own courses first, open
 * rounds before finished ones, and the soonest start within each.
 */
export function orderRoundsForClient(rounds: DaqqiRound[], clientCourseIds: string[] = []): DaqqiRound[] {
  const own = new Set(clientCourseIds);
  const rank = (round: DaqqiRound) => (own.has(round.courseId) ? 0 : 2) + ((round.status || 'new') === 'finished' ? 1 : 0);
  return [...rounds].sort((a, b) => rank(a) - rank(b)
    || String(a.startDate || '9999').localeCompare(String(b.startDate || '9999'))
    || String(a.code).localeCompare(String(b.code)));
}

/** «R-012 — د. أحمد — الأحد مساءً»: one line for a round, for places that have only a line. */
export function roundLabel(round: DaqqiRound, courses: Course[] = []): string {
  const course = itemTitle(round.courseId, null, courses);
  return [round.code, course, round.instructorName, `${round.dayOfWeek} ${round.timeSlot}`].filter(Boolean).join(' — ');
}

/** The courses of these rounds the client holds — a course of their own or one inside a track. */
export const courseIdsHeldIn = (rounds: Pick<DaqqiRound, 'courseId'>[], bundles: Bundle[], enrolledIds: string[]): string[] =>
  [...new Set(rounds.map(round => round.courseId))].filter(courseId => isEnrolledInCourse(bundles, enrolledIds, courseId));

type HousingDecision = { kind: 'already' } | { kind: 'move'; from: DaqqiRound } | { kind: 'add' };

/**
 * What seating this client in this round means. A client already in it is told so;
 * one in another open round of the SAME course is being moved, not given a second
 * seat; anyone else — including a client in rounds of other courses — is added.
 * The clients screen used to move a client out of whatever round they were in,
 * whatever its course, so housing a client in a second course took them out of the first.
 */
export function housingDecision(rounds: DaqqiRound[], subscriberId: string, target: DaqqiRound): HousingDecision {
  if (target.attendees.some(a => a.subscriberId === subscriberId)) return { kind: 'already' };
  const from = rounds.find(round => round.id !== target.id && round.courseId === target.courseId
    && (round.status || 'new') !== 'finished' && round.attendees.some(a => a.subscriberId === subscriberId));
  return from ? { kind: 'move', from } : { kind: 'add' };
}

export const enrolledLabels = (courses: Course[], bundles: Bundle[], enrolledIds: string[]): string[] =>
  enrolledIds.map(courseId => {
    if (courseId.startsWith('bundle:')) {
      const bundle = bundles.find(item => item.id === courseId.replace('bundle:', ''));
      return bundle ? `مسار: ${bundle.title}` : null;
    }
    const course = courses.find(item => item.id === courseId);
    return course ? (course.titleAr || course.title) : null;
  }).filter(Boolean) as string[];

/**
 * What one client has paid and still owes toward the round they sit in.
 *
 * «في عملاء بتظهر دافعه 0 وهيا دافعه فلوس»: the figure is what came in as payments,
 * plus what they paid before the system, plus collected money that named no course
 * when this is their only one — and the price is the one they agreed (their course's
 * or their track's), the catalogue's only when none was. The round row, the list
 * under it and the strip above all read it from here so they cannot disagree.
 */
export function attendeeMoney(attendee: Pick<DaqqiRoundAttendee, 'amountPaid' | 'amountPrior' | 'amountUnlinkedApplied' | 'agreedPrice'>, catalogue: number) {
  const collected = Number(attendee.amountPaid) || 0;
  const prior = Number(attendee.amountPrior) || 0;
  const applied = Number(attendee.amountUnlinkedApplied) || 0;
  const paid = collected + prior + applied;
  const agreed = Number(attendee.agreedPrice) || 0;
  const price = agreed > 0 ? agreed : catalogue;
  return { collected, prior, applied, paid, price, remaining: price > 0 ? Math.max(0, price - paid) : 0 };
}

/** The client's latest contact — what the list already holds, and what was logged since. */
export function lastContactOf(
  subscriber: Pick<SubscriberItem, 'communications'> | undefined,
  logged: CommunicationRecord[] = [],
): CommunicationRecord | null {
  const all = [...(subscriber?.communications || []), ...logged];
  if (all.length === 0) return null;
  return all.reduce((latest, entry) => (String(entry.date) > String(latest.date) ? entry : latest));
}

/** One round's money, client by client — a client who overpaid does not cancel another's balance. */
export function roundMoney(round: Pick<DaqqiRound, 'attendees'>, catalogue: number) {
  return round.attendees.reduce((sum, attendee) => {
    const money = attendeeMoney(attendee, catalogue);
    return {
      collected: sum.collected + money.collected,
      prior: sum.prior + money.prior,
      applied: sum.applied + money.applied,
      paid: sum.paid + money.paid,
      expected: sum.expected + money.price,
      remaining: sum.remaining + money.remaining,
    };
  }, { collected: 0, prior: 0, applied: 0, paid: 0, expected: 0, remaining: 0 });
}

type OverviewRound = Pick<DaqqiRound, 'courseId' | 'status' | 'attendees' | 'postponedWeeks' | 'heldWeeks'> & Partial<Pick<DaqqiRound, 'startDate'>>;

/**
 * The branch in numbers, for the strip above the schedule: who is placed, what
 * this week's lectures did, and the money the open rounds hold. «المتبقي» is
 * counted as each row counts it: the course's price for everyone in the round,
 * less what they paid. The two figures that count clients — how many the branch
 * has and how many booked a course with an open round and sit in none — come
 * from the server (api/lib/dokkiClients.js overviewOf): the branch's client
 * list is not in the browser.
 */
export function daqqiOverview({ rounds, priceOf, weekKey }: {
  rounds: OverviewRound[];
  priceOf: (courseId: string) => number;
  weekKey: string;
}) {
  const statusOf = (round: OverviewRound) => round.status || 'new';
  const open = rounds.filter(round => statusOf(round) !== 'finished');
  const active = rounds.filter(round => statusOf(round) === 'active');
  const placed = new Set(open.flatMap(round => round.attendees.map(a => a.subscriberId)));
  const held = active.filter(round => (round.heldWeeks || []).includes(weekKey)).length;
  const postponed = active.filter(round => (round.postponedWeeks || []).includes(weekKey)).length;
  // Past weeks of the running rounds nobody marked a week after their day (roundMarks' overdue): the lecturer's fee waits on them.
  const overdue = active.reduce((sum, round) => sum + (round.startDate ? roundMarks({ startDate: round.startDate, postponedWeeks: round.postponedWeeks, heldWeeks: round.heldWeeks }).overdue : 0), 0);
  let collected = 0, prior = 0, remaining = 0;
  // A client who holds a track sits in each of its courses' rounds with the track's
  // money on every one: counted once per track, not once per round.
  const counted = new Set<string>();
  for (const round of open) {
    for (const attendee of round.attendees) {
      const key = `${attendee.subscriberId}|${attendee.trackId || round.courseId}`;
      if (counted.has(key)) continue;
      counted.add(key);
      const money = attendeeMoney(attendee, priceOf(round.courseId));
      collected += money.collected;
      // Paid before the system is owed no more, though it is not collected in the period.
      prior += money.prior + money.applied;
      remaining += money.remaining;
    }
  }
  return {
    placed: placed.size,
    rounds: { active: active.length, fresh: open.length - active.length, finished: rounds.length - open.length },
    week: { held, postponed, unanswered: active.length - held - postponed, overdue },
    collected,
    prior,
    remaining,
  };
}

export const courseBundles = (bundles: Bundle[], courseId: string) =>
  bundles.filter(bundle => bundle.courses.some(course => course.id === courseId));
