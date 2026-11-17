'use strict';
/**
 * The one translation between the two ways this system talks about a room.
 *
 * daqqi_rounds books a hall by free-text name plus a recurring Arabic weekday
 * and a coarse time_slot. classroom_bookings books the same physical hall by
 * foreign key to physical_classrooms plus absolute start_time/end_time. Asking
 * whether the two collide needs exactly this map, and both directions of the
 * check need it, so it lives here rather than inside either route.
 *
 * Both spellings of Monday are listed because both appear in Arabic UIs and
 * neither is wrong.
 */

// Arabic weekday name → MySQL DAYOFWEEK (1 = Sunday … 7 = Saturday).
const ARABIC_WEEKDAY_TO_MYSQL = Object.freeze({
  'الأحد': 1,
  'الإثنين': 2,
  'الاثنين': 2,
  'الثلاثاء': 3,
  'الأربعاء': 4,
  'الخميس': 5,
  'الجمعة': 6,
  'السبت': 7,
});

/** MySQL DAYOFWEEK → every Arabic spelling a round may have been saved with. */
const MYSQL_WEEKDAY_TO_ARABIC = Object.freeze(
  Object.entries(ARABIC_WEEKDAY_TO_MYSQL).reduce((acc, [name, number]) => {
    (acc[number] = acc[number] || []).push(name);
    return acc;
  }, {})
);

/** The weekday number a round's Arabic day names, or undefined if unrecognised. */
function mysqlWeekdayFromArabic(dayName) {
  return ARABIC_WEEKDAY_TO_MYSQL[String(dayName || '').trim()];
}

/**
 * Every spelling a round could carry for the weekday of this JS Date. Returns
 * [] when the date is unusable, so a caller building a WHERE ... IN () clause
 * can skip the check rather than match everything.
 */
function arabicWeekdaysForDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return [];
  // getUTCDay is 0 = Sunday; MySQL DAYOFWEEK is 1 = Sunday.
  return MYSQL_WEEKDAY_TO_ARABIC[date.getUTCDay() + 1] || [];
}

const ARABIC_DAY_OF_UTC_WEEKDAY = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/**
 * The day a round meets, for the schedule: the day written on the round when it is a real weekday, else the weekday of its first lecture (the day text is free text and a round
 * came in with none — round 3001 showed no day on 17 Nov 2026). `startDate` is the Cairo date 'YYYY-MM-DD'. '' only when neither says.
 */
function roundDayName(dayOfWeek, startDate) {
  const written = String(dayOfWeek || '').trim();
  if (mysqlWeekdayFromArabic(written)) return written;
  const date = new Date(`${String(startDate || '').slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? '' : ARABIC_DAY_OF_UTC_WEEKDAY[date.getUTCDay()];
}

/**
 * The lecturers' names for rounds that carry an instructor id and no name (the name is a copy typed at creation; a round made another way has the id alone): Map(id → name).
 * One query for all of them; an empty map when every round names its lecturer.
 */
async function instructorNamesFor(db, tenantId, rounds) {
  const ids = [...new Set(rounds.filter(round => round.instructor_id && !String(round.instructor_name || '').trim()).map(round => round.instructor_id))];
  if (!ids.length) return new Map();
  const [rows] = await db.query('SELECT id, name FROM staff WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
  return new Map(rows.map(row => [row.id, row.name]));
}

module.exports = {
  roundDayName,
  instructorNamesFor,
  ARABIC_WEEKDAY_TO_MYSQL,
  MYSQL_WEEKDAY_TO_ARABIC,
  mysqlWeekdayFromArabic,
  arabicWeekdaysForDate,
};
