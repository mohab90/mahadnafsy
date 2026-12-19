'use strict';
// The only writer of attendance_logs (19 Dec 2026). The rules of a day are kept here, where it is written, and not in each screen's route:
//   1. a month whose payroll is approved or paid is closed (lib/payrollMonthLock.js);
//   2. nothing is recorded on a day that has not come (an approved leave may be ahead);
//   3. a day that belongs to an approved leave changes only through the leave.
// They used to be asked door by door, and the doors that forgot (the absence job, changing a leave's kind, an old LMS route) wrote into closed months.
// tests/oneWriterPerTable.test.js fails when any other file writes the table.

const { uuidv4 } = require('./id');
const { cairoToday, addDaysToDateOnly } = require('./dates');
const { closedMonthsAmong, refusalFor } = require('./payrollMonthLock');
const { RuleRefusal } = require('./ruleRefusal');

const dateOnly = value => (value instanceof Date ? value.toISOString() : String(value || '')).slice(0, 10);
const monthOf = day => dateOnly(day).slice(0, 7);
// What a writer may say about a day. One it does not name is left as it was on a day already recorded.
const FIELDS = ['check_in', 'check_out', 'total_hours', 'late_minutes', 'early_leave_minutes', 'deduction_days', 'permit_used', 'punches_json',
  'review_flag', 'status', 'notes', 'source', 'import_batch_id', 'overtime_days'];
// An absence nobody punched against and no leave explains.
const BARE_ABSENCE = "status='ABSENT' AND leave_id IS NULL AND check_in IS NULL AND check_out IS NULL";

/** A writer for one tenant and one piece of work: what it has looked up about a month is kept, so a whole upload asks once. */
function attendanceWriter(db, tenantId, { today = cairoToday() } = {}) {
  const open = new Set();
  const leaveDays = new Map();

  /** Refuses (throws) when one of these days is in a closed month. */
  async function assertOpen(days) {
    const asked = [...new Set((Array.isArray(days) ? days : [days]).map(dateOnly))].filter(day => !open.has(monthOf(day)));
    if (!asked.length) return;
    const closed = await closedMonthsAmong(db, tenantId, asked);
    if (closed.size) throw new RuleRefusal(refusalFor([...closed].sort()[0]));
    for (const day of asked) open.add(monthOf(day));
  }

  /** The same for every month from one day to another, the ones in between included. */
  async function assertOpenBetween(from, to) {
    const days = [];
    for (let day = dateOnly(from); day <= dateOnly(to); day = addDaysToDateOnly(day, 1)) days.push(day);
    await assertOpen(days);
  }

  async function isLeaveDay(staffId, day) {
    const month = monthOf(day);
    if (!leaveDays.has(month)) {
      const [rows] = await db.query(
        'SELECT staff_id, date FROM attendance_logs WHERE tenant_id=? AND leave_id IS NOT NULL AND date >= ? AND date < ? + INTERVAL 1 MONTH',
        [tenantId, `${month}-01`, `${month}-01`]);
      leaveDays.set(month, new Set(rows.map(row => `${row.staff_id}:${dateOnly(row.date)}`)));
    }
    return leaveDays.get(month).has(`${staffId}:${day}`);
  }

  /** Records a day, over what was recorded for it before. */
  async function saveDay({ staffId, date, ...values }) {
    const day = dateOnly(date);
    if (day > today) throw new RuleRefusal({ error: 'مينفعش تسجّل حضور ليوم لسه ماجاش.', code: 'ATTENDANCE_DATE_IN_FUTURE' }, 400);
    await assertOpen(day);
    if (await isLeaveDay(staffId, day)) {
      throw new RuleRefusal({ error: 'لا يمكن تعديل يوم مرتبط بإجازة معتمدة؛ ألغِ الإجازة من مسار الإجازات أولًا', code: 'LEAVE_ATTENDANCE_LOCKED' });
    }
    const unknown = Object.keys(values).find(key => !FIELDS.includes(key));
    if (unknown) throw new Error(`attendance_logs has no writable column ${unknown}`);
    const named = FIELDS.filter(field => values[field] !== undefined);
    await db.query(
      `INSERT INTO attendance_logs (id, tenant_id, staff_id, date, ${named.join(', ')}) VALUES (?, ?, ?, ?, ${named.map(() => '?').join(', ')})
       ON DUPLICATE KEY UPDATE ${named.map(field => `${field}=VALUES(${field})`).join(', ')}`,
      [uuidv4(), tenantId, staffId, day, ...named.map(field => values[field])]);
  }

  /** A day of an approved leave. An absence marked on it earlier, with no punch, is what the leave explains: the leave's day takes its place. */
  async function saveLeaveDay({ staffId, date, leaveId, status, notes }) {
    const day = dateOnly(date);
    await assertOpen(day);
    await db.query(`DELETE FROM attendance_logs WHERE tenant_id=? AND staff_id=? AND date=? AND ${BARE_ABSENCE}`, [tenantId, staffId, day]);
    await db.query(
      "INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, notes, source, leave_id) VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_ENTRY', ?)",
      [uuidv4(), tenantId, staffId, day, status, notes, leaveId]);
  }

  const assertLeaveOpen = async leaveId => {
    const [rows] = await db.query('SELECT date FROM attendance_logs WHERE tenant_id=? AND leave_id=?', [tenantId, leaveId]);
    await assertOpen(rows.map(row => row.date));
  };

  /** A cancelled leave takes its days off the sheet. */
  async function removeLeaveDays(leaveId) {
    await assertLeaveOpen(leaveId);
    await db.query('DELETE FROM attendance_logs WHERE tenant_id=? AND leave_id=?', [tenantId, leaveId]);
  }

  /** The leave's kind changed. Payroll prices its days by the kind, so a closed month refuses this as it does the days themselves. */
  async function relabelLeaveDays(leaveId, notes) {
    await assertLeaveOpen(leaveId);
    await db.query('UPDATE attendance_logs SET notes=? WHERE tenant_id=? AND leave_id=?', [notes, tenantId, leaveId]);
  }

  /** The absences nobody typed (the daily job's, an upload's) on these days go; a closed month keeps its own. @returns {Promise<number>} */
  async function clearUntypedAbsences({ days, staffIds = null }) {
    const closed = await closedMonthsAmong(db, tenantId, days);
    const left = days.filter(day => !closed.has(monthOf(day)));
    if (!left.length || (staffIds && !staffIds.length)) return 0;
    const [result] = await db.query(
      `DELETE FROM attendance_logs WHERE tenant_id=? AND date IN (?) AND ${BARE_ABSENCE}
          AND source IN ('AUTO_ABSENCE', 'FINGERPRINT_IMPORT')${staffIds ? ' AND staff_id IN (?)' : ''}`,
      staffIds ? [tenantId, left, staffIds] : [tenantId, left]);
    return result.affectedRows || 0;
  }

  /** One day: whoever was scheduled, punches in, and has no record of any kind is absent (lib/autoAbsence.js). Nothing in a closed month. @returns {Promise<number>} */
  async function markUnrecordedAbsent(date) {
    const day = dateOnly(date);
    if ((await closedMonthsAmong(db, tenantId, [day])).size) return 0;
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const [result] = await db.query(
      `INSERT IGNORE INTO attendance_logs (id, tenant_id, staff_id, date, status, notes, source)
       SELECT UUID(), s.tenant_id, s.id, ?, 'ABSENT', 'غياب تلقائي — لم يُسجَّل حضور ولا إجازة', 'AUTO_ABSENCE'
         FROM staff s
         JOIN work_schedules w ON w.tenant_id=s.tenant_id AND w.staff_id=s.id AND w.day_of_week=? AND w.is_off_day=0
        WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL
          -- One who does not punch in (migration 484) has no attendance to miss: nothing is marked absent for them (19 Dec 2026).
          AND s.attendance_exempt=0
          AND DATE(COALESCE(s.joined_at, s.created_at)) <= ?
          AND NOT EXISTS (SELECT 1 FROM attendance_logs a WHERE a.tenant_id=s.tenant_id AND a.staff_id=s.id AND a.date=?)`,
      [day, weekday, tenantId, day, day]);
    return result.affectedRows || 0;
  }

  return { assertOpen, assertOpenBetween, saveDay, saveLeaveDay, removeLeaveDays, relabelLeaveDays, clearUntypedAbsences, markUnrecordedAbsent };
}

module.exports = { attendanceWriter };
