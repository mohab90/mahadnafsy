'use strict';

const { cairoToday } = require('./dates');
const { ymd } = require('./helpers');

const DAY_MS = 24 * 60 * 60 * 1000;

/** Monday of the week a date falls in — the key a postponed week is stored under. */
function weekMonday(dateOnly) {
  const at = Date.parse(String(dateOnly || '').slice(0, 10));
  if (!Number.isFinite(at)) return '';
  const weekday = new Date(at).getUTCDay();
  return new Date(at - ((weekday + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The postponed weeks as Monday keys. The panel once filed a week postponed
 * between midnight and 02:00 under the Sunday before (getCurrentWeekKey built
 * on UTC), so a Sunday key is the Monday after it; any other date is its week.
 */
function postponedMondays(postponedWeeks) {
  const keys = new Set();
  for (const raw of Array.isArray(postponedWeeks) ? postponedWeeks : []) {
    const at = Date.parse(String(raw || '').slice(0, 10));
    if (!Number.isFinite(at)) continue;
    keys.add(new Date(at).getUTCDay() === 0
      ? new Date(at + DAY_MS).toISOString().slice(0, 10)
      : weekMonday(String(raw).slice(0, 10)));
  }
  return keys;
}

/**
 * How a round stands on a day, counting only the lectures that were HELD: one
 * session a week from the start date, a week the desk postponed («اتأجلت») not
 * counted and not moving the course on (24 Nov 2026). A week postponed ahead of
 * today does not take a lecture off today's count, as the old «weeks minus every
 * postponement» did.
 *   held      — sessions on or before the day that were not postponed
 *   postponed — the round's sessions up to the day that were postponed
 *   started   — the start date has come
 */
function roundProgress(startDate, postponedWeeks = [], today = cairoToday()) {
  const start = Date.parse(String(startDate || '').slice(0, 10));
  const keys = postponedMondays(postponedWeeks);
  if (!Number.isFinite(start)) return { started: true, held: 0, postponed: 0, postponedTotal: keys.size };
  const days = Math.floor((Date.parse(String(today).slice(0, 10)) - start) / DAY_MS);
  const startMonday = weekMonday(new Date(start).toISOString().slice(0, 10));
  const postponedTotal = [...keys].filter(key => key >= startMonday).length;
  if (days < 0) return { started: false, held: 0, postponed: 0, postponedTotal };
  let held = 0; let postponed = 0;
  for (let week = 0; week <= Math.floor(days / 7); week++) {
    const session = new Date(start + week * 7 * DAY_MS).toISOString().slice(0, 10);
    if (keys.has(weekMonday(session))) postponed += 1; else held += 1;
  }
  return { started: true, held, postponed, postponedTotal };
}

/**
 * The lecture a Dokki round is on today: the held lectures up to today, 1 while
 * the first is still to be held, 0 before the start date. Read from the dates,
 * not daqqi_rounds.current_lecture: nothing moves that column on, and every open
 * round on production read 1 on 8 Oct 2026, the ones that began in August included.
 * The admin's calcCurrentLecture (daqqiScheduleUtils.ts) counts the same way.
 */
function lectureToday(startDate, postponedWeeks = [], today = cairoToday()) {
  if (!Number.isFinite(Date.parse(String(startDate || '').slice(0, 10)))) return 1;
  const { started, held } = roundProgress(startDate, postponedWeeks, today);
  return started ? Math.max(1, held) : 0;
}

const parseList = value => {
  if (Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};

/**
 * The round's weeks as the desk marked them (3 Dec 2026, the owner: «متغيرش عدد محاضرات الكورس غير لما بنضغط ان المحاضرة اشتغلت او
 * مشتغلتش»). Each weekly session up to the week of `today`:
 *   held       — its week marked «اشتغلت» (held_weeks_json)
 *   postponed  — its week marked «مشتغلتش» (postponed_weeks_json)
 *   unmarked   — neither; overdue once its day is more than 7 days back («لو عدي اسبوع ومتحطش اشتغلت او لاء اعمل علامه مهم»)
 * held is the count of marked weeks from the start's week to today's week — a mark is what moves the course on, and nothing else does.
 */
function roundMarks(startDate, postponedWeeks = [], heldWeeks = [], today = cairoToday()) {
  const start = Date.parse(String(startDate || '').slice(0, 10));
  const postponedKeys = postponedMondays(postponedWeeks);
  const heldKeys = postponedMondays(heldWeeks);
  const empty = { sessions: [], held: 0, postponed: 0, unmarked: 0, overdue: 0 };
  if (!Number.isFinite(start)) return empty;
  const day = String(today).slice(0, 10);
  const startMonday = weekMonday(new Date(start).toISOString().slice(0, 10));
  const todayMonday = weekMonday(day);
  if (todayMonday < startMonday) return empty;
  const weekAgo = new Date(Date.parse(day) - 7 * DAY_MS).toISOString().slice(0, 10);
  const sessions = [];
  for (let at = start, n = 1; n <= 200; at += 7 * DAY_MS, n++) {
    const date = new Date(at).toISOString().slice(0, 10);
    const week = weekMonday(date);
    if (week > todayMonday) break;
    const state = heldKeys.has(week) ? 'held' : postponedKeys.has(week) ? 'postponed' : 'unmarked';
    // A week of this week whose day has not come yet is not asked for.
    if (state === 'unmarked' && date > day) break;
    sessions.push({ week, date, state, overdue: state === 'unmarked' && date < weekAgo });
  }
  const held = [...heldKeys].filter(key => key >= startMonday && key <= todayMonday).length;
  return {
    sessions,
    held,
    postponed: sessions.filter(session => session.state === 'postponed').length,
    unmarked: sessions.filter(session => session.state === 'unmarked').length,
    overdue: sessions.filter(session => session.overdue).length,
  };
}

/**
 * The held lectures of a round row: the weeks marked held while it runs (roundMarks); a finished round keeps what was
 * recorded on it. A row read without held_weeks_json falls back to the dates, so a caller that forgot the column is not zeroed.
 */
function roundHeldLectures(row, today = cairoToday()) {
  const status = String(row?.status || '').toUpperCase();
  if (status === 'FINISHED' || status === 'CANCELLED') return Number(row?.current_lecture) || 0;
  const start = ymd(row?.start_date);
  const postponed = parseList(row?.postponed_weeks_json);
  if (row?.held_weeks_json === undefined) return roundProgress(start, postponed, today).held;
  return roundMarks(start, postponed, parseList(row.held_weeks_json), today).held;
}

/**
 * The schedule's figures for one round, from the server: the lecture it is on (the weeks marked held), the postponements, and
 * the past weeks nobody marked (overdue: more than a week back — the schedule flags the round «مهم»).
 * isNew is the schedule's «الجديدة بس» button, from the dates: a round a new client can still join.
 */
function roundFigures(r, today = cairoToday()) {
  const postponed = parseList(r.postponed_weeks_json);
  const start = ymd(r.start_date);
  const progress = roundProgress(start, postponed, today);
  const heldLectures = roundHeldLectures(r, today);
  const closed = ['FINISHED', 'CANCELLED'].includes(String(r.status || '').toUpperCase());
  const marks = closed ? null : roundMarks(start, postponed, parseList(r.held_weeks_json), today);
  return {
    lecture: heldLectures,
    heldLectures,
    postponedLectures: progress.postponed,
    postponedCount: progress.postponedTotal,
    sessions: marks ? marks.sessions : [],
    unmarkedCount: marks ? marks.unmarked : 0,
    overdueCount: marks ? marks.overdue : 0,
    // «الجديدة بس»: a round not started yet, or with at most its first two lectures held (24 Nov 2026) — the rounds a new client can still join.
    isNew: !closed && (!progress.started || progress.held <= 2),
  };
}

/** Is this day one of the round's sessions, and not postponed? The reminder job asks. */
function isHeldSessionDay(startDate, postponedWeeks = [], day) {
  const start = Date.parse(String(startDate || '').slice(0, 10));
  const at = Date.parse(String(day || '').slice(0, 10));
  if (!Number.isFinite(start) || !Number.isFinite(at) || at < start) return false;
  if (Math.round((at - start) / DAY_MS) % 7 !== 0) return false;
  return !postponedMondays(postponedWeeks).has(weekMonday(String(day).slice(0, 10)));
}

/** The date of the round's next session — its start until it begins, then the next weekly slot. */
function nextSessionDate(startDate, today = cairoToday()) {
  const start = Date.parse(String(startDate || '').slice(0, 10));
  if (!Number.isFinite(start)) return null;
  const days = Math.floor((Date.parse(today) - start) / DAY_MS);
  if (days <= 0) return new Date(start).toISOString().slice(0, 10);
  const weeksAhead = days % 7 === 0 ? days / 7 : Math.floor(days / 7) + 1;
  return new Date(start + weeksAhead * 7 * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The client's next session in a round: its date, stepping over a week the
 * desk postponed, and the lecture it will be — counted as lectureToday counts,
 * by the weeks postponed up to then. «كارت خطوتك الجاية» (11 Oct 2026).
 */
function nextHeldSession(startDate, postponedWeeks = [], today = cairoToday()) {
  let date = nextSessionDate(startDate, today);
  if (!date) return null;
  const postponed = postponedMondays(postponedWeeks);
  // A run of postponed weeks is a handful at most; the cap is only a guard.
  for (let step = 0; step < 52 && postponed.has(weekMonday(date)); step++) {
    date = new Date(Date.parse(date) + 7 * DAY_MS).toISOString().slice(0, 10);
  }
  return { date, lecture: Math.max(1, lectureToday(startDate, postponedWeeks, date)) };
}

/**
 * One client's attendance against the lectures their round has HELD so far (roundHeldLectures) — the one rule for the attendance sheet, its CSV,
 * «عملاء في خطر» and the absence follow-up. attended_lectures is a count that can carry marks from before the events, an earlier round or a merge,
 * so it can stand above the held lectures: the sheet read «1 جلسة · 418%» for DBT round 3019 and «غاب 5 من 6» while the round was at its first
 * lecture (live test, 17 Dec 2026). Attended is capped at held, absences are only of lectures already held, and the share never passes 100%.
 *   recordedAbove — how many recorded attendances stand above the held lectures (data to check, not shown as attendance)
 */
function attendanceAgainstHeld(attendedLectures, heldLectures) {
  const held = Math.max(0, Math.floor(Number(heldLectures) || 0));
  const recorded = Math.max(0, Math.floor(Number(attendedLectures) || 0));
  const attended = Math.min(recorded, held);
  return { held, attended, absent: held - attended, pct: held > 0 ? Math.round((attended / held) * 100) : null, recordedAbove: recorded - attended };
}

module.exports = { attendanceAgainstHeld, roundMarks, lectureToday, nextHeldSession, nextSessionDate, weekMonday, postponedMondays, roundProgress, roundHeldLectures, roundFigures, isHeldSessionDay };
