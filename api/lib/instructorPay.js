'use strict';

/**
 * What an instructor earns, and when it is recorded.
 *
 * One rate per instructor (instructor_rates, migration 234):
 *   per_lecture    lecture_rate for each lecture delivered
 *   per_hour       lecture_rate_per_hour × the lecture's hours
 *   revenue_share  revenue_share_pct of each payment for their course
 *                  (lib/paymentCompensation.js) — the default, what ran before
 * plus a retention bonus, on any basis, when a client who studied with them
 * pays for another of their courses.
 *
 * A delivered lecture is recorded where the system already knows it happened:
 * a Dokki round's week marked held (routes/daqqi-rounds.js) and an online live
 * session that ended (routes/lms.js). Each is an instructor_fees row keyed by
 * source_key, so the same lecture is recorded once however often the screen
 * saves, and it lands 'pending' for the accounts team to approve or correct —
 * payroll pays approved fees only. Unmarking a week takes back a fee nobody has
 * approved yet; one that has been approved stays and is the accounts team's to
 * reverse.
 */

const { uuidv4 } = require('./id');

// A lecture is three hours (10 Dec 2026, the owner: «المحاضره ليه بيحسبها علي ساعيتن هيا 3 ساعات ودا مهم»).
const DEFAULT_LECTURE_HOURS = 3;

// Days after a week's Monday (the key of a held week) for each Arabic weekday name a round may carry.
const DAYS_AFTER_MONDAY = { 'الاثنين': 0, 'الإثنين': 0, 'الثلاثاء': 1, 'الأربعاء': 2, 'الخميس': 3, 'الجمعة': 4, 'السبت': 5, 'الأحد': 6 };

/** The lecture's own day inside a held week: the week's Monday plus the round's weekday (the Monday itself when the weekday is unknown). */
function lectureDayOf(weekKey, dayOfWeek) {
  const offset = DAYS_AFTER_MONDAY[String(dayOfWeek || '').trim()] || 0;
  const date = new Date(`${String(weekKey).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(weekKey);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** The staff account behind an instructor id that may be a staff id or a therapist id. */
async function instructorStaffId(db, { tenantId, instructorId }) {
  if (!instructorId) return null;
  const [[staff]] = await db.query(
    'SELECT id FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [instructorId, tenantId]);
  if (staff) return staff.id;
  const [[therapist]] = await db.query(
    'SELECT staff_id FROM therapists WHERE id=? AND tenant_id=? LIMIT 1', [instructorId, tenantId]);
  return therapist?.staff_id || null;
}

async function instructorRate(db, { tenantId, staffId }) {
  if (!staffId) return null;
  const [[rate]] = await db.query(
    `SELECT staff_id, pay_basis, lecture_rate, lecture_rate_per_hour, training_rate_per_hour, lecture_hours, revenue_share_pct,
            retention_bonus_type, retention_bonus_value, currency
       FROM instructor_rates WHERE tenant_id=? AND staff_id=? LIMIT 1`,
    [tenantId, staffId]);
  return rate || null;
}

/**
 * The fee one delivered lecture earns, or null when the instructor is not paid
 * by the lecture (revenue share, or no rate set).
 * `hours` is the session's own length when it has one.
 */
function lectureFee(rate, hours = null, kind = 'live') {
  if (!rate) return null;
  // A lecturer paid by the lecture is paid by the lecture everywhere, the branch too (10 Dec 2026, the owner: «لما نكون مسجلين حساب المحاضرة بالمحاضرة احسبه بالمحاضرة
  // لما يكون بالساعه احسبه الساعه»): the branch's hourly price used to win and paid a 500 lecture as 2 × 165.
  if (rate.pay_basis === 'per_lecture' && Number(rate.lecture_rate) > 0) {
    const amount = Number(rate.lecture_rate);
    return { total: round2(amount), fixed: round2(amount), hours: null, ratePerHour: null };
  }
  // «لو المحاضر بيشتغل في الدقي سعر ساعة الحضور كام»: a lecture held in a branch (a Dokki / Tagamoa round) is paid by the hour
  // at its own price (training_rate_per_hour) when one is set, whatever the basis of the online lives.
  if (kind === 'branch' && Number(rate.training_rate_per_hour) > 0) {
    const perHour = Number(rate.training_rate_per_hour);
    const lectureHours = Number(hours) > 0 ? Number(hours)
      : Number(rate.lecture_hours) > 0 ? Number(rate.lecture_hours) : DEFAULT_LECTURE_HOURS;
    return { total: round2(perHour * lectureHours), fixed: null, hours: round2(lectureHours), ratePerHour: round2(perHour) };
  }
  if (rate.pay_basis === 'per_lecture') {
    const amount = Number(rate.lecture_rate);
    return amount > 0 ? { total: round2(amount), fixed: round2(amount), hours: null, ratePerHour: null } : null;
  }
  if (rate.pay_basis === 'per_hour') {
    const perHour = Number(rate.lecture_rate_per_hour);
    const lectureHours = Number(hours) > 0 ? Number(hours)
      : Number(rate.lecture_hours) > 0 ? Number(rate.lecture_hours) : DEFAULT_LECTURE_HOURS;
    return perHour > 0
      ? { total: round2(perHour * lectureHours), fixed: null, hours: round2(lectureHours), ratePerHour: round2(perHour) }
      : null;
  }
  return null;
}

/**
 * Why a delivered lecture earns this instructor nothing, or null when it earns a fee: no rate on file at all, the default revenue-share basis (paid from payments, not
 * from lectures) with no hourly price for branch lectures, or a rate of zero. The accounts screens name it instead of leaving a lecturer's month silently empty.
 */
function lectureFeeProblem(rate, kind = 'live') {
  if (!rate) return 'no_rate';
  if (lectureFee(rate, null, kind)) return null;
  if (rate.pay_basis === 'revenue_share' || !rate.pay_basis) return 'revenue_share';
  return 'zero_rate';
}

/**
 * Record one delivered lecture. Idempotent on sourceKey.
 * @returns {Promise<{recorded: boolean, reason?: string}>}
 */
async function recordDeliveredLecture(db, {
  tenantId, instructorId, courseId = null, roundId = null, sourceKey, date, hours = null, note = null, actor = null, kind = 'live',
}) {
  const staffId = await instructorStaffId(db, { tenantId, instructorId });
  if (!staffId) return { recorded: false, reason: 'no_staff_account' };
  const rate = await instructorRate(db, { tenantId, staffId });
  const fee = lectureFee(rate, hours, kind);
  if (!fee) return { recorded: false, reason: lectureFeeProblem(rate, kind) || 'not_paid_by_lecture' };
  const day = String(date || '').slice(0, 10);
  const [result] = await db.query(
    `INSERT IGNORE INTO instructor_fees
       (id, tenant_id, staff_id, course_id, daqqi_round_id, fee_type, hours, rate_per_hour, fixed_amount,
        total_amount, currency, period_month, period_year, status, note, created_by, source_key, lecture_date)
     VALUES (?,?,?,?,?,'lecture',?,?,?,?,?,?,?,'pending',?,?,?,?)`,
    [uuidv4(), tenantId, staffId, courseId, roundId, fee.hours, fee.ratePerHour, fee.fixed, fee.total,
      rate.currency || 'EGP', Number(day.slice(5, 7)), Number(day.slice(0, 4)), note, actor, sourceKey, day]);
  return { recorded: result.affectedRows > 0, reason: result.affectedRows ? undefined : 'already_recorded' };
}

/** Take back a lecture recorded in error, while nobody has approved it. */
async function withdrawDeliveredLecture(db, { tenantId, sourceKey }) {
  const [result] = await db.query(
    "DELETE FROM instructor_fees WHERE tenant_id=? AND source_key=? AND status='pending'", [tenantId, sourceKey]);
  return result.affectedRows > 0;
}

const parseWeeks = value => {
  if (Array.isArray(value)) return value.map(String);
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed.map(String) : []; } catch { return []; }
};

/**
 * A Dokki round's held weeks changed: a fee for each week newly held, and the
 * pending fee taken back for each week no longer held. Week keys are the
 * week's Monday («YYYY-MM-DD», admin daqqiScheduleUtils getCurrentWeekKey); the fee is dated the lecture's own day (lectureDayOf).
 */
async function syncRoundLectures(db, { tenantId, round, previousHeld, actor = null }) {
  const before = new Set(parseWeeks(previousHeld));
  const after = new Set(parseWeeks(round.held_weeks_json ?? round.heldWeeks));
  const out = { recorded: 0, withdrawn: 0 };
  let dayOfWeek = round.day_of_week ?? round.dayOfWeek;
  if (dayOfWeek === undefined && round.id) {
    const [[saved]] = await db.query('SELECT day_of_week FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [round.id, tenantId]);
    dayOfWeek = saved?.day_of_week;
  }
  for (const week of after) {
    if (before.has(week)) continue;
    const result = await recordDeliveredLecture(db, {
      tenantId, instructorId: round.instructor_id, courseId: round.course_id || null, roundId: round.id,
      sourceKey: `daqqi:${round.id}:${week}`, date: lectureDayOf(week, dayOfWeek), actor, kind: 'branch',
      note: `محاضرة روند ${round.code || ''} — أسبوع ${week}`.trim(),
    });
    if (result.recorded) out.recorded += 1;
  }
  for (const week of before) {
    if (after.has(week)) continue;
    if (await withdrawDeliveredLecture(db, { tenantId, sourceKey: `daqqi:${round.id}:${week}` })) out.withdrawn += 1;
  }
  return out;
}

/**
 * 25 Nov 2026, the owner: «حساب المحاضرين مش بيتحسب، والسيستم مش بيعد المحاضرات اللي المحاضر اداها». A Dokki fee was written only when the desk pressed ✓ for the
 * CURRENT week (syncRoundLectures above); a week nobody pressed in time — and a past week cannot be pressed — never earned one, while the schedule, the portal and
 * the reports count every session up to today that was not postponed (lib/daqqiLecture.js, 24 Nov 2026). The fee now follows that same count: every held session of
 * the round (weekly from its start, a postponed week skipped, a finished round stopped at the lectures recorded on it) earns its lecture fee, keyed as the ✓ keys it
 * (daqqi:<round>:<week's Monday>) so a week pressed and counted is one fee; a week postponed after its fee was written takes the fee back while nobody approved it.
 * 3 Dec 2026: any past week can now be pressed from the schedule's week strip, and the count and the fee follow the marks only (heldSessions).
 * Sessions before FEES_FROM_DATES_SINCE are left as they were: those months were settled by the ✓ marks and payroll, and are not paid again.
 */
const FEES_FROM_DATES_SINCE = '2026-11-01';

/** The held sessions of a round on or before `today` — the weeks marked held, when the row carries them: [{ week (Monday key), date }]. */
function heldSessions(round, today) {
  const { postponedMondays, weekMonday } = require('./daqqiLecture');
  const start = String(round.start_date instanceof Date ? round.start_date.toISOString() : round.start_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start > today) return [];
  const postponed = postponedMondays(parseWeeks(round.postponed_weeks_json));
  // 3 Dec 2026, the owner: a lecture counts once the desk marks it «اشتغلت» — the fee follows the same marks (a row without the column: the dates, as before).
  const held = round.held_weeks_json === undefined ? null : postponedMondays(parseWeeks(round.held_weeks_json));
  const finished = ['FINISHED', 'CANCELLED'].includes(String(round.status || '').toUpperCase());
  const cap = finished ? Number(round.current_lecture) || 0 : Infinity;
  const out = [];
  for (let at = Date.parse(start); out.length < cap; at += 7 * 24 * 3600 * 1000) {
    const date = new Date(at).toISOString().slice(0, 10);
    if (date > today) break;
    const week = weekMonday(date);
    if (!postponed.has(week) && (!held || held.has(week))) out.push({ week, date });
  }
  return out;
}

/**
 * Writes the lecture fee of every held session of these rounds (from FEES_FROM_DATES_SINCE) that has none, and takes back the pending fee of a week since postponed.
 * Idempotent: a session with a fee is skipped. Returns { recorded, withdrawn, skipped } (skipped: the lecturer has no account or no rate — the accounts screen names why).
 */
async function syncRoundFeesFromDates(db, { tenantId, rounds, today, actor = null }) {
  const out = { recorded: 0, withdrawn: 0, skipped: 0 };
  const list = rounds.filter(round => round && round.id && String(round.branch || 'DAQQI').toUpperCase() !== 'ONLINE');
  if (!list.length) return out;
  const [existing] = await db.query("SELECT source_key FROM instructor_fees WHERE tenant_id = ? AND daqqi_round_id IN (?) AND source_key LIKE 'daqqi:%'", [tenantId, list.map(round => round.id)]);
  const have = new Set(existing.map(row => row.source_key));
  for (const round of list) {
    const sessions = heldSessions(round, today).filter(session => session.date >= FEES_FROM_DATES_SINCE);
    for (const { week, date } of sessions) {
      const sourceKey = `daqqi:${round.id}:${week}`;
      if (have.has(sourceKey)) continue;
      const result = await recordDeliveredLecture(db, {
        tenantId, instructorId: round.instructor_id, courseId: round.course_id || null, roundId: round.id, sourceKey, date, actor, kind: 'branch',
        note: `محاضرة روند ${round.code || ''} — ${date}`.trim(),
      });
      if (result.recorded) { out.recorded += 1; have.add(sourceKey); } else out.skipped += 1;
    }
    const { postponedMondays } = require('./daqqiLecture');
    for (const week of postponedMondays(parseWeeks(round.postponed_weeks_json))) {
      const sourceKey = `daqqi:${round.id}:${week}`;
      if (have.has(sourceKey) && await withdrawDeliveredLecture(db, { tenantId, sourceKey })) out.withdrawn += 1;
    }
  }
  return out;
}

/** The branch's running and finished rounds (a NEW one whose start has come runs too), synced as above. */
async function syncBranchLectureFees(db, { tenantId, branch = null, instructorStaffIds = null, today, actor = null }) {
  const where = ['r.tenant_id = ?', "(r.status IN ('ACTIVE', 'FINISHED') OR (r.status = 'NEW' AND r.start_date <= ?))"];
  const params = [tenantId, today];
  if (branch) { where.push('r.branch = ?'); params.push(branch); }
  const [rounds] = await db.query(
    `SELECT r.id, r.code, r.branch, r.course_id, r.instructor_id, r.start_date, r.status, r.current_lecture, r.postponed_weeks_json, r.held_weeks_json
       FROM daqqi_rounds r WHERE ${where.join(' AND ')}`, params);
  let mine = rounds;
  if (instructorStaffIds) {
    mine = [];
    for (const round of rounds) if (instructorStaffIds.includes(await instructorStaffId(db, { tenantId, instructorId: round.instructor_id }))) mine.push(round);
  }
  return syncRoundFeesFromDates(db, { tenantId, rounds: mine, today, actor });
}

/**
 * A client who studied with an instructor pays for another of their courses:
 * the instructor's retention bonus, once per client and course. Runs inside
 * the payment's transaction (lib/paymentCompensation.js).
 */
async function recordRetentionBonus(db, { tenantId, payment, amountEgp, actor = null }) {
  if (!payment?.course_id || !payment.subscriber_id) return { recorded: false, reason: 'no_course' };
  const [[course]] = await db.query(
    'SELECT instructor_id FROM courses WHERE id=? AND tenant_id=? LIMIT 1', [payment.course_id, tenantId]);
  const staffId = course?.instructor_id || null;
  if (!staffId) return { recorded: false, reason: 'no_instructor' };
  const rate = await instructorRate(db, { tenantId, staffId });
  const value = Number(rate?.retention_bonus_value);
  if (!rate?.retention_bonus_type || !(value > 0)) return { recorded: false, reason: 'no_retention_bonus' };
  // Studied with them before: another of this instructor's courses, paid for
  // (a positive payment) or enrolled in, before this payment.
  const [[before]] = await db.query(
    `SELECT 1 AS ok FROM courses c
      WHERE c.tenant_id=? AND c.instructor_id=? AND c.id<>?
        AND (EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id=c.tenant_id AND p.subscriber_id=? AND p.course_id=c.id
                       AND p.status='paid' AND p.deleted_at IS NULL AND p.amount > 0 AND p.id<>?)
          OR EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=c.tenant_id AND e.subscriber_id=? AND e.course_id=c.id))
      LIMIT 1`,
    [tenantId, staffId, payment.course_id, payment.subscriber_id, payment.id, payment.subscriber_id]);
  if (!before) return { recorded: false, reason: 'first_course_with_instructor' };
  const total = rate.retention_bonus_type === 'percentage'
    ? round2(Number(amountEgp) * Math.min(100, value) / 100)
    : round2(value);
  if (!(total > 0)) return { recorded: false, reason: 'zero' };
  const day = String(payment.date instanceof Date ? payment.date.toISOString() : payment.date || '').slice(0, 10);
  const [result] = await db.query(
    `INSERT IGNORE INTO instructor_fees
       (id, tenant_id, staff_id, course_id, fee_type, fixed_amount, total_amount, currency, period_month, period_year,
        status, note, created_by, source_key, subscriber_id, trigger_payment_id, lecture_date)
     VALUES (?,?,?,?,'retention',?,?,?,?,?,'pending',?,?,?,?,?,?)`,
    [uuidv4(), tenantId, staffId, payment.course_id, total, total,
      rate.retention_bonus_type === 'percentage' ? 'EGP' : (rate.currency || 'EGP'),
      Number(day.slice(5, 7)), Number(day.slice(0, 4)),
      `مكافأة تدوير عميل — ${rate.retention_bonus_type === 'percentage' ? `${value}% من دفعة ${payment.id}` : `مبلغ ثابت`}`,
      actor, `retention:${payment.subscriber_id}:${payment.course_id}`, payment.subscriber_id, payment.id, day || null]);
  return { recorded: result.affectedRows > 0, amount: total };
}

const round2 = n => Math.round(Number(n) * 100) / 100;

/**
 * A consultation completed is a fee for the lecturer behind its therapist profile, by the rate on their file
 * (instructor_rates.consultation_rate_type): a fixed amount per session, a percentage of what the client paid, or an hourly
 * rate over the session's length. Recorded 'pending' for the accounts team, once per consultation (source_key).
 */
async function recordConsultationFee(db, { tenantId, consultation, actor = null }) {
  const staffId = await instructorStaffId(db, { tenantId, instructorId: consultation.therapist_id });
  if (!staffId) return { recorded: false, reason: 'no_staff_account' };
  const [[rate]] = await db.query(
    `SELECT consultation_rate_type, consultation_rate_value, currency FROM instructor_rates WHERE tenant_id=? AND staff_id=? LIMIT 1`,
    [tenantId, staffId]);
  const value = Number(rate?.consultation_rate_value);
  if (!rate || !(value > 0)) return { recorded: false, reason: 'no_consultation_rate' };
  const minutes = Number(consultation.session_duration_minutes) || 60;
  let total; let currency = rate.currency || 'EGP'; let hours = null; let ratePerHour = null; let fixed = null;
  if (rate.consultation_rate_type === 'percentage') {
    if (!(Number(consultation.amount) > 0)) return { recorded: false, reason: 'no_amount' };
    total = round2(Number(consultation.amount) * Math.min(100, value) / 100);
    currency = consultation.currency || currency;
  } else if (rate.consultation_rate_type === 'per_hour') {
    hours = round2(minutes / 60); ratePerHour = round2(value); total = round2(value * hours);
  } else {
    fixed = round2(value); total = fixed;
  }
  if (!(total > 0)) return { recorded: false, reason: 'zero' };
  const day = require('./dates').cairoToday();
  const [result] = await db.query(
    `INSERT IGNORE INTO instructor_fees
       (id, tenant_id, staff_id, fee_type, hours, rate_per_hour, fixed_amount, total_amount, currency, period_month, period_year,
        status, note, created_by, source_key, lecture_date)
     VALUES (?,?,?,'consultation',?,?,?,?,?,?,?,'pending',?,?,?,?)`,
    [uuidv4(), tenantId, staffId, hours, ratePerHour, fixed, total, currency, Number(day.slice(5, 7)), Number(day.slice(0, 4)),
      `استشارة ${consultation.client_name || ''}`.trim(), actor, `consultation:${consultation.id}`, day]);
  return { recorded: result.affectedRows > 0, amount: total };
}

module.exports = {
  recordConsultationFee,
  DEFAULT_LECTURE_HOURS,
  lectureFeeProblem,
  parseWeeks,
  instructorStaffId,
  instructorRate,
  lectureFee,
  recordDeliveredLecture,
  withdrawDeliveredLecture,
  syncRoundLectures,
  FEES_FROM_DATES_SINCE,
  heldSessions,
  syncBranchLectureFees,
  syncRoundFeesFromDates,
  recordRetentionBonus,
};
