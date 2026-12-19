'use strict';
const { closedMonthsAmong } = require('./payrollMonthLock');

// The institute's official holidays (13 Dec 2026, the owner, decision 4): «احنا الاجازات الجمعه فقط من كل أسبوع ٣ أيام عيد الفطر ٤ أيام عيد الاضحي يوم شم النسيم
// أول يوم رمضان فقط كدا». Friday is the HR policy's weekly day off. These four move with the calendar: HR enters each year's first day (migration 486), and the
// days each covers are fixed here — nothing else is a holiday. A covered day is no working day (lib/attendancePolicy.js evaluateMonth, lib/autoAbsence.js).

const { uuidv4 } = require('./id');
const { addDaysToDateOnly } = require('./dates');

const HOLIDAY_KINDS = Object.freeze({
  EID_FITR: { label: 'عيد الفطر', days: 3 },
  EID_ADHA: { label: 'عيد الأضحى', days: 4 },
  SHAM_NESSIM: { label: 'شم النسيم', days: 1 },
  RAMADAN_FIRST: { label: 'أول يوم رمضان', days: 1 },
});
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dateOnly = value => (value instanceof Date ? value.toISOString() : String(value || '')).slice(0, 10);

const fail = (message, code) => Object.assign(new Error(message), { status: 400, code });

/** Every day one occasion covers. */
function daysOf({ kind, first_day: firstDay }) {
  const count = HOLIDAY_KINDS[kind]?.days || 0;
  return Array.from({ length: count }, (_, index) => addDaysToDateOnly(dateOnly(firstDay), index));
}

/** The holidays entered for a year (by the year their first day falls in), each with its days. */
async function listHolidays(db, { tenantId, year }) {
  const [rows] = await db.query(
    "SELECT id, kind, DATE_FORMAT(first_day, '%Y-%m-%d') AS first_day, created_by FROM official_holidays WHERE tenant_id=? AND YEAR(first_day)=? ORDER BY first_day",
    [tenantId, Number(year)]);
  return rows.map(row => ({ ...row, label: HOLIDAY_KINDS[row.kind]?.label || row.kind, days: daysOf(row) }));
}

/** Date → the holiday's name, for every holiday day between from and to (inclusive). An occasion that starts before `from` still covers its later days. */
async function holidayDays(db, { tenantId, from, to }) {
  const [rows] = await db.query(
    "SELECT kind, DATE_FORMAT(first_day, '%Y-%m-%d') AS first_day FROM official_holidays WHERE tenant_id=? AND first_day BETWEEN ? AND ?",
    [tenantId, addDaysToDateOnly(from, -7), to]);
  const days = new Map();
  for (const row of rows) for (const day of daysOf(row)) if (day >= from && day <= to) days.set(day, HOLIDAY_KINDS[row.kind]?.label || row.kind);
  return days;
}

/**
 * The absences nobody typed (the daily job's, an upload's) on holiday days, with no punch: an absence on a holiday is none. A day HR entered by hand,
 * a leave, a punch, stay as they are.
 */
async function clearHolidayAbsences(db, { tenantId, days: wanted, staffIds = null }) {
  // Not in a month whose payroll is approved or paid: its slips were drawn from those absences (lib/payrollMonthLock.js).
  const closed = await closedMonthsAmong(db, tenantId, wanted);
  const days = wanted.filter(day => !closed.has(String(day).slice(0, 7)));
  if (!days.length || (staffIds && !staffIds.length)) return 0;
  const [result] = await db.query(
    `DELETE FROM attendance_logs
      WHERE tenant_id=? AND date IN (?) AND status='ABSENT' AND leave_id IS NULL AND check_in IS NULL AND check_out IS NULL
        AND source IN ('AUTO_ABSENCE', 'FINGERPRINT_IMPORT')${staffIds ? ' AND staff_id IN (?)' : ''}`,
    staffIds ? [tenantId, days, staffIds] : [tenantId, days]);
  return result.affectedRows || 0;
}

async function addHoliday(db, { tenantId, kind, firstDay, actor = null }) {
  if (!HOLIDAY_KINDS[kind]) throw fail('الإجازات الرسمية: عيد الفطر، عيد الأضحى، شم النسيم، أول يوم رمضان بس.', 'HOLIDAY_KIND_UNKNOWN');
  if (!DATE_ONLY.test(String(firstDay || '')) || Number.isNaN(Date.parse(`${firstDay}T12:00:00Z`))) throw fail('اكتب أول يوم في الإجازة.', 'HOLIDAY_DATE_INVALID');
  const [[same]] = await db.query('SELECT id FROM official_holidays WHERE tenant_id=? AND kind=? AND YEAR(first_day)=? LIMIT 1', [tenantId, kind, Number(firstDay.slice(0, 4))]);
  if (same) throw Object.assign(fail(`${HOLIDAY_KINDS[kind].label} متسجل للسنة دي — امسحه الأول لو التاريخ اتغير.`, 'HOLIDAY_EXISTS'), { status: 409 });
  const id = uuidv4();
  await db.query('INSERT INTO official_holidays (id, tenant_id, kind, first_day, created_by) VALUES (?, ?, ?, ?, ?)', [id, tenantId, kind, firstDay, actor]);
  const days = daysOf({ kind, first_day: firstDay });
  const absencesCleared = await clearHolidayAbsences(db, { tenantId, days });
  return { id, kind, first_day: firstDay, label: HOLIDAY_KINDS[kind].label, days, absencesCleared };
}

async function removeHoliday(db, { tenantId, id }) {
  const [result] = await db.query('DELETE FROM official_holidays WHERE tenant_id=? AND id=?', [tenantId, id]);
  return result.affectedRows > 0;
}

module.exports = { HOLIDAY_KINDS, addHoliday, clearHolidayAbsences, daysOf, holidayDays, listHolidays, removeHoliday };
