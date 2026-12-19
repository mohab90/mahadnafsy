'use strict';

// A month's fingerprint punches → attendance_logs, under the company policy.
//
// Matching: the employee's number on the device (staff.biometric_user_no),
// then the name exactly as written in the system. Who is judged: everyone the
// sheet matched. An employee with a device number and not one punch in the
// whole sheet is NOT written absent: they are listed apart (noPunchAllMonth)
// for HR to decide (19 Dec 2026). «Absent all month» was the rule, and it set
// Hazem's November net at 0 and then Nashwa's (Dokki's manager, number 38, who
// punches on another device or not at all): a whole blank month is a missing
// device or a missing number far more often than 25 real absences, and two days'
// pay each is the salary. Employees with no device number who are not in the
// sheet (remote staff) are left alone, as before.
//
// Days already decided stay as they are: an approved leave (leave_id) and a
// day HR entered by hand (MANUAL_ENTRY). Re-uploading the same month replaces
// the imported days only — and a night's automatic absence (AUTO_ABSENCE), which
// is what the system guessed with no punch to go on, not a decision anybody made.

const { uuidv4 } = require('./id');
const { cairoToday } = require('./dates');
const { getEffectiveHrPolicy } = require('./hrPolicy');
const { evaluateMonth, freeDaysFor } = require('./attendancePolicy');
const { clearHolidayAbsences, holidayDays } = require('./officialHolidays');
const { closedMonthRefusal } = require('./payrollMonthLock');

const foldName = value => String(value || '').trim().replace(/\s+/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();
const dateOnly = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));

/**
 * @param {object} db      pool or connection
 * @param {object} args    { tenantId, month: 'YYYY-MM', punches, actorId, filename, dryRun }
 */
async function importAttendanceMonth(db, { tenantId, month, punches, actorId = null, filename = null, dryRun = false, today = cairoToday() }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) {
    throw Object.assign(new Error('اختار الشهر'), { statusCode: 400 });
  }
  const monthStart = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  if (monthStart > today) throw Object.assign(new Error('الشهر ده لسه ما بدأش'), { statusCode: 400 });
  // A month whose payroll is approved or paid is closed (lib/payrollMonthLock.js): its preview still shows, nothing of it is written.
  const monthClosed = await closedMonthRefusal(db, tenantId, monthStart);
  if (monthClosed && !dryRun) throw Object.assign(new Error(monthClosed.error), { statusCode: 409, code: monthClosed.code });

  const [staff] = await db.query(
    `SELECT id, name, biometric_user_no, free_days_per_month, COALESCE(hire_date, joined_at) AS hired
       FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL
        -- One who does not punch in (migration 484) is not on the device: no day of theirs is judged from it, so none is an absence.
        AND attendance_exempt=0`, [tenantId]);
  const byBio = new Map(staff.filter(s => s.biometric_user_no).map(s => [String(s.biometric_user_no).trim(), s]));
  const byName = new Map();
  for (const s of staff) {
    const key = foldName(s.name);
    byName.set(key, byName.has(key) ? null : s); // two people with one name match neither
  }

  const perStaff = new Map();
  const unmatched = new Map();
  for (const punch of punches) {
    const who = (punch.bioNo && byBio.get(String(punch.bioNo))) || (punch.name && byName.get(foldName(punch.name))) || null;
    if (!who) {
      const key = `${punch.bioNo || ''}|${punch.name || ''}`;
      const entry = unmatched.get(key) || { bioNo: punch.bioNo || null, name: punch.name || null, punches: 0 };
      entry.punches += 1;
      unmatched.set(key, entry);
      continue;
    }
    const days = perStaff.get(who.id) || {};
    (days[punch.date] ||= []).push(punch.time);
    perStaff.set(who.id, days);
  }
  // On the device with not a punch in the whole sheet: not judged — listed for HR (see the head of this file).
  const noPunchAllMonth = punches.length ? staff.filter(s => s.biometric_user_no && !perStaff.has(s.id)).map(s => ({ staffId: s.id, name: s.name, biometricNo: String(s.biometric_user_no) })) : [];

  const policy = await getEffectiveHrPolicy(db, tenantId, monthStart);
  const ids = [...perStaff.keys()];
  const [decided] = ids.length ? await db.query(
    `SELECT staff_id, date, permit_used FROM attendance_logs
      WHERE tenant_id=? AND staff_id IN (?) AND date BETWEEN ? AND ?
        AND (leave_id IS NOT NULL OR source='MANUAL_ENTRY')`, [tenantId, ids, monthStart, monthEnd]) : [[]];
  const [permits] = ids.length ? await db.query(
    `SELECT staff_id, type, start_date, start_time, end_time FROM leaves
      WHERE tenant_id=? AND staff_id IN (?) AND status='APPROVED' AND type IN ('LATE_PERMIT','EARLY_LEAVE')
        AND start_date BETWEEN ? AND ?`, [tenantId, ids, monthStart, monthEnd]) : [[]];

  // Today is judged only for who has punched on it: an export taken in the afternoon, or before the day's punches were pulled from the device, would otherwise
  // mark everyone not in yet absent for today — two days' pay — until the next upload. Past days are final.
  const yesterday = new Date(new Date(`${today}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const lastDateOf = punchesByDate => {
    const last = monthEnd < today ? monthEnd : today;
    return last === today && !punchesByDate[today]?.length ? (monthEnd < yesterday ? monthEnd : yesterday) : last;
  };
  const staffById = new Map(staff.map(s => [s.id, s]));
  // The month's official holidays: nobody is absent on them (lib/officialHolidays.js).
  const holidays = await holidayDays(db, { tenantId, from: monthStart, to: monthEnd });
  const results = [];
  for (const [staffId, punchesByDate] of perStaff) {
    const who = staffById.get(staffId);
    const hired = who.hired ? dateOnly(who.hired) : null;
    const { days, summary } = evaluateMonth({
      policy, month, punches: punchesByDate,
      approvedPermits: permits.filter(p => p.staff_id === staffId)
        .map(p => ({ date: dateOnly(p.start_date), type: p.type, startTime: p.start_time, endTime: p.end_time })),
      skipDates: new Set(decided.filter(d => d.staff_id === staffId).map(d => dateOnly(d.date))),
      // The month's free days, less the ones HR already gave by hand.
      freeDays: Math.max(0, freeDaysFor({ policy, month, hired: who.hired ? dateOnly(who.hired) : null, override: who.free_days_per_month })
        - decided.filter(d => d.staff_id === staffId && d.permit_used === 'free_day').length),
      firstDate: hired && hired > monthStart ? hired : monthStart,
      lastDate: lastDateOf(punchesByDate),
      holidays,
    });
    results.push({ staffId, name: who.name, biometricNo: who.biometric_user_no || null, days, summary });
  }

  const report = {
    month, filename, dryRun,
    employees: results.map(r => ({ staffId: r.staffId, name: r.name, biometricNo: r.biometricNo, ...r.summary }))
      .sort((a, b) => b.deductionDays - a.deductionDays || b.absent - a.absent || a.name.localeCompare(b.name)),
    unmatched: [...unmatched.values()].sort((a, b) => b.punches - a.punches),
    // Active employees this upload did not judge at all: no device number and nobody in the sheet matched them by name. Reported so a missing number is seen, not silently left with no attendance.
    notOnDevice: staff.filter(s => !perStaff.has(s.id) && !s.biometric_user_no).map(s => ({ staffId: s.id, name: s.name })),
    noPunchAllMonth,
    ...(monthClosed ? { monthClosed } : {}),
    punchesRead: punches.length,
    policy: { start: policy.work_start_time || '11:00', end: policy.work_end_time || '18:30', version: policy.version || null },
  };
  if (dryRun) return { ...report, days: results.map(r => ({ staffId: r.staffId, name: r.name, days: r.days })) };

  const batchId = uuidv4();
  let written = 0;
  // An absence marked earlier on what is now an official holiday (by the daily job, or by an upload before the holiday was entered) goes: no one is absent on it.
  if (holidays.size && results.length) await clearHolidayAbsences(db, { tenantId, days: [...holidays.keys()], staffIds: results.map(r => r.staffId) });
  for (const r of results) {
    for (const d of r.days) {
      const hours = d.checkIn && d.checkOut
        ? Math.max(0, (toMin(d.checkOut) - toMin(d.checkIn)) / 60) : null;
      await db.query(
        `INSERT INTO attendance_logs
           (id, tenant_id, staff_id, date, check_in, check_out, total_hours, late_minutes, early_leave_minutes,
            deduction_days, permit_used, punches_json, review_flag, status, source, import_batch_id, overtime_days)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'FINGERPRINT_IMPORT', ?, ?)
         ON DUPLICATE KEY UPDATE
           check_in=VALUES(check_in), check_out=VALUES(check_out), total_hours=VALUES(total_hours),
           late_minutes=VALUES(late_minutes), early_leave_minutes=VALUES(early_leave_minutes),
           deduction_days=VALUES(deduction_days), permit_used=VALUES(permit_used), punches_json=VALUES(punches_json),
           review_flag=VALUES(review_flag), status=VALUES(status), source='FINGERPRINT_IMPORT',
           import_batch_id=VALUES(import_batch_id), overtime_days=VALUES(overtime_days)`,
        [uuidv4(), tenantId, r.staffId, d.date, d.checkIn, d.checkOut,
          hours == null ? null : Math.round(hours * 100) / 100, d.lateMinutes, d.earlyLeaveMinutes,
          d.deductionDays, d.permit, JSON.stringify(d.punches), d.flag, d.status, batchId, d.overtimeDays > 0 ? d.overtimeDays : null]);
      written += 1;
    }
  }
  await db.query(
    `INSERT INTO attendance_import_batches (id, tenant_id, filename, month, year, rows_total, rows_ok, rows_error, errors_json, imported_by, imported_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,NOW())`,
    [batchId, tenantId, String(filename || 'sheet').slice(0, 255), m, y, punches.length,
      punches.length - report.unmatched.reduce((s, u) => s + u.punches, 0),
      report.unmatched.reduce((s, u) => s + u.punches, 0), JSON.stringify({ unmatched: report.unmatched.slice(0, 200) }), actorId]);
  return { ...report, batchId, daysWritten: written };
}

const toMin = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

module.exports = { importAttendanceMonth, foldName };
