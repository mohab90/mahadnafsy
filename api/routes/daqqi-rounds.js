'use strict';
const { hideRevenueFromSupport } = require('../lib/supportRevenue');
const logger = require('../lib/logger');
const { syncRoundFeesFromDates, syncRoundLectures } = require('../lib/instructorPay');
const express = require('express');
const { paymentEgpSql } = require('../lib/paymentEgp');
const { ITEM_PAYMENT_SQL } = require('../lib/agreedPrice');
const router = express.Router();
const { uuidv4 } = require('../lib/id');

const { pool, cached } = require('../lib/db');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission, requireSuperAdmin } = require('../middleware/auth');
const { hasPermission, PERMISSIONS } = require('../constants/permissions');
const { bulkOperationLimiter } = require('../middleware/rateLimits');
const { requireDaqqiAccess } = require('../lib/daqqiAccess');
const { BRANCH_ROLES, boundBranch, canTouchBranch, requestedBranch, roundsScopeSql } = require('../lib/physicalBranches');

// A round at a branch this account is not confined to is not there for it.
async function roundOutOfReach(db, req, roundId) {
  const [[round]] = await db.query('SELECT branch FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [roundId, req.tenantId]);
  return Boolean(round) && !canTouchBranch(req, round.branch);
}
// Refuses a round outside this account's branch as if it were not there.
const roundInReach = (...ids) => async (req, res, next) => {
  try {
    for (const id of ids.map(pick => pick(req)).filter(Boolean)) {
      if (await roundOutOfReach(pool, req, id)) return res.status(404).json({ error: 'Round not found' });
    }
    next();
  } catch (e) { sendRouteError(res, e); }
};
const fromParam = name => req => req.params[name];

// The rounds a list reads: one branch when asked (?branch=), else every branch
// this account reaches.
function roundsFilter(req, alias = '') {
  if (req.query?.branch) {
    const branch = requestedBranch(req);
    return { sql: ` AND ${alias ? `${alias}.` : ''}branch=?`, params: [branch] };
  }
  return roundsScopeSql(req, alias);
}
const { writeAuditEvent } = require('../lib/auditTrail');
const { getDaqqiAttendees, presentBySession } = require('../lib/daqqiAttendees');
const { attachAttendeeMoney } = require('../lib/daqqiAttendeeMoney');
const { assignToRoundReception, seatSubscriberInRound, seatRefusal } = require('../lib/daqqiHousing');
const { leaveRound } = require('../lib/daqqiDeparture');
const { ymd } = require('../lib/helpers');
const { attendanceAgainstHeld, lectureToday, nextSessionDate, roundHeldLectures, roundFigures } = require('../lib/daqqiLecture');
const { markRoundAttendance, unmarkRoundAttendance } = require('../lib/daqqiAttendanceMark');
const { branchIdForBranch } = require('../lib/branches');
const { inviteToRate } = require('../lib/selfRating');

const { instructorNamesFor, mysqlWeekdayFromArabic, roundDayName } = require('../lib/daqqiSchedule');
const { sqlCairoToday, cairoToday } = require('../lib/dates');

/**
 * A round's status as every list shows it: past its start date a round is running, whatever the row says — nothing moved NEW on until a first attendance mark
 * (round 3016 read «جديدة» four weeks in, 9 Oct 2026), and the schedule shows a NEW round's lectures as not begun. One rule for the rounds list, the sales'
 * booking list and the attendance report, which read the row as it was and said «جديدة» beside the list's «شغال» (6 Dec 2026).
 */
function roundStatus(r, today = cairoToday()) {
  return (r.status === 'NEW' && ymd(r.start_date) && ymd(r.start_date) <= today ? 'ACTIVE' : (r.status || 'NEW')).toLowerCase();
}
const { isBranchDisabled, DISABLED_BRANCH_MESSAGE } = require('../lib/enabledBranches');

function sendRouteError(res, err) {
  if (res.headersSent) return;
  const dbCodes = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_SERVER_LOST']);
  const status = err && dbCodes.has(err.code) ? 503 : (err?.statusCode || 500);
  res.status(status).json({
    error: status === 503 ? 'Database unavailable' : (status < 500 ? err.message : 'Internal server error'),
  });
}


// MariaDB DATETIME columns reject ISO-8601 strings ("2026-07-12T03:25:31.525Z")
// under STRICT_TRANS_TABLES. Normalise any date-ish value to "YYYY-MM-DD HH:MM:SS"
// (a bare "YYYY-MM-DD" is left as-is, which the column accepts as midnight).
// Blind slicing was the bug behind "Valid course, start date, lecture count and
// postponed weeks are required" on every attempt to add clients to a round.
//
// The old body was `String(v).slice(0, 19).replace('T', ' ')`, which only works
// on an ISO string. The schedule tab round-trips a round through the client and
// sends startDate back as a Date.toString() — "Wed Jun 17 2026 14:14:30
// GMT+0000 (Coordinated Universal Time)". Slicing that to 19 characters gives
// "Wed Jun 17 2026 14:", Date.parse rejects it, and the round-level validator
// then fails the entire save. The desk was only adding attendees; it never
// touched the course or the start date.
//
// Those same mangled values are what render as "Invalid Date" in the list, and
// why other rows show a raw GMT string — whatever shape went in came back out.
//
// Parse properly and emit a real MySQL datetime whatever the input shape is.
// A date that is actually a date.
//
// MySQL accepts '0000-00-00 00:00:00' into a NOT NULL datetime, and it comes
// back as a non-empty string, so every check of the form `!value` passed it
// through. Two clients on round 3003 carry one, and three rounds carry one in
// start_date.
function isRealDate(v) {
  if (!v) return false;
  const text = String(v);
  if (text.startsWith('0000-00-00')) return false;
  return !Number.isNaN(Date.parse(text));
}

function toMysqlDt(v) {
  // A zero date is not a date. Letting it through is how a NOT NULL column
  // ends up holding nothing.
  if (v != null && String(v).startsWith('0000-00-00')) return null;
  if (v == null || v === '') return null;
  const text = String(v).trim();
  // Already 'YYYY-MM-DD' or 'YYYY-MM-DD HH:MM:SS' — return as-is, so a date-only
  // value is not shifted a day by the timezone of whoever happens to be saving.
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(text)) {
    return text.slice(0, 19).replace('T', ' ');
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 19).replace('T', ' ');
}

// mysql2 here is configured with dateStrings: ['DATE'], so a DATE column arrives
// as a string but a DATETIME - which start_date and booked_at both are - arrives
// as a JS Date. String(date) is the human form, 'Wed Jun 17 2026 14:00:00 GMT+0200',
// and the first ten characters of that are 'Wed Jun 17'. That is the string the
// schedule was rendering as a start date, and the string the UI posted back on the
// next edit for the old toMysqlDt to truncate into the column. Migration 205
// cleared the rows already damaged; these stop new ones being produced.

function isoDt(v) {
  if (!v) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
  return String(v);
}

/**
 * GET /api/admin/daqqi-performance — how the Dokki team is doing, in numbers.
 *
 * «فريق دقي» drew every figure in the browser out of the full rounds array,
 * which meant the smallest way to show somebody the team's performance was to
 * hand them every round, every attendee's name and what each of them paid. The
 * owner asked for the opposite: the performance of a team without the
 * department it belongs to.
 *
 * So the figures are computed here and the rows stay on the server. Nothing in
 * this response names a student.
 */
router.get('/api/admin/daqqi-performance', requireAuth, requireAdminOrStaff,
  requireAnyPermission(PERMISSIONS.MANAGE_DAQQI, PERMISSIONS.VIEW_PERF_DAQQI), hideRevenueFromSupport(['revenue', 'byInstructor.*.revenue', 'byReception.*.revenue']), async (req, res) => {
    try {
      // One branch's figures when asked (?branch=), else every branch this account reaches.
      const scope = roundsFilter(req, 'r');
      const tenant = [req.tenantId, ...scope.params];
      // Held 30 s per scope (dropped by the next write), as the branch's other figures are: every seat's revenue is read for it (6 Dec 2026, P11).
      const figures = await cached(`figures:daqqi-performance:${JSON.stringify(tenant)}:${scope.sql}`, 30 * 1000, async () => {
      const [[byStatus], [[totals]], [byInstructor], [byReception], [roundOwners]] = await Promise.all([
        pool.query(`SELECT r.status, COUNT(*) n FROM daqqi_rounds r WHERE r.tenant_id=?${scope.sql} GROUP BY r.status`, tenant),
        // Seats only. The money is read below from the payments themselves: the figure kept
        // on the attendee row is what the client had paid when they were booked, and it was
        // never updated — a client booked before paying, which is most of them, counted 0.
        pool.query(`SELECT COUNT(*) students FROM daqqi_attendees a JOIN daqqi_rounds r ON r.id=a.round_id AND r.tenant_id=a.tenant_id WHERE a.tenant_id=?${scope.sql}`, tenant),
        // COUNT(DISTINCT r.id): the attendee join multiplies a round by its
        // attendees, so counting rows here would report a busy round as several.
        pool.query(
          `SELECT r.instructor_id id,
                  COALESCE(NULLIF(TRIM(r.instructor_name),''), s.name, '—') name,
                  COUNT(DISTINCT r.id) rounds,
                  COUNT(DISTINCT CASE WHEN r.status='ACTIVE' THEN r.id END) active,
                  COUNT(a.subscriber_id) students
             FROM daqqi_rounds r
             LEFT JOIN daqqi_attendees a ON a.round_id=r.id AND a.tenant_id=r.tenant_id
             LEFT JOIN staff s ON s.id=r.instructor_id AND s.tenant_id=r.tenant_id
            WHERE r.tenant_id=?${scope.sql}
            GROUP BY r.instructor_id, name`, tenant),
        pool.query(
          `SELECT r.reception_id id,
                  COALESCE(s.name, NULLIF(TRIM(r.reception_name),''), '—') name,
                  COUNT(DISTINCT r.id) rounds,
                  COUNT(DISTINCT CASE WHEN r.status='ACTIVE' THEN r.id END) active,
                  COUNT(a.subscriber_id) students
             FROM daqqi_rounds r
             LEFT JOIN daqqi_attendees a ON a.round_id=r.id AND a.tenant_id=r.tenant_id
             LEFT JOIN staff s ON s.id=r.reception_id AND s.tenant_id=r.tenant_id
            WHERE r.tenant_id=?${scope.sql}
            GROUP BY r.reception_id, name
            ORDER BY rounds DESC`, tenant),
        // Which instructor each round is filed under, spelt as the grouping above spells it.
        pool.query(
          `SELECT r.id, r.instructor_id,
                  COALESCE(NULLIF(TRIM(r.instructor_name),''), s.name, '—') name
             FROM daqqi_rounds r
             LEFT JOIN staff s ON s.id=r.instructor_id AND s.tenant_id=r.tenant_id
            WHERE r.tenant_id=?${scope.sql}`, tenant),
      ]);

      // What each round earned — the payments of its clients for its course, a track's
      // money shared across the track's courses (lib/daqqiAttendees.js revenue_share).
      const earnedByRound = new Map();
      const seats = roundOwners.length
        ? await getDaqqiAttendees(pool, req.tenantId, roundOwners.map(round => round.id), { withRevenue: true }) : [];
      for (const seat of seats) {
        earnedByRound.set(seat.round_id, (earnedByRound.get(seat.round_id) || 0) + Number(seat.revenue_share || 0));
      }
      const earnedByInstructor = new Map();
      for (const round of roundOwners) {
        const key = `${round.instructor_id || ''}\u0000${round.name}`;
        earnedByInstructor.set(key, (earnedByInstructor.get(key) || 0) + (earnedByRound.get(round.id) || 0));
      }
      const round2 = value => Math.round(value * 100) / 100;

      // daqqi_rounds.status is ENUM('NEW','ACTIVE','FINISHED') and MariaDB
      // answers with the declared spelling, so a strict comparison against
      // 'new' matched nothing: the total read 2 and every bucket read 0. The
      // same case trap mappers.js documents for courses.type.
      const counted = status => Number(
        byStatus.find(row => String(row.status || '').toLowerCase() === status)?.n || 0);
      return {
        rounds: {
          total: byStatus.reduce((sum, row) => sum + Number(row.n || 0), 0),
          active: counted('active'),
          finished: counted('finished'),
          new: counted('new'),
        },
        students: Number(totals?.students || 0),
        revenue: round2([...earnedByRound.values()].reduce((sum, value) => sum + value, 0)),
        byInstructor: byInstructor
          .map(row => ({ ...row, revenue: round2(earnedByInstructor.get(`${row.id || ''}\u0000${row.name}`) || 0) }))
          .sort((a, b) => b.revenue - a.revenue || Number(b.rounds) - Number(a.rounds)),
        byReception,
      };
      });
      res.json({
        ...figures,
        // Whether this caller may also see the rounds themselves. The screen
        // hides its schedule for anyone who cannot, instead of drawing an empty
        // one from an array the API refused them.
        canSeeDetail: Boolean(req.isSuperAdmin) || hasPermission(req.staffRecord, PERMISSIONS.MANAGE_DAQQI),
      });
    } catch (err) { sendRouteError(res, err); }
  });

// requireDaqqiAccess is shared by every Dokki-schedule route below — it was
// only actually applied to GET /api/admin/daqqi-rounds; the
// attendance-report/export/monthly routes had no role check at all, so e.g. a
// SALES or HR account could pull every Dokki attendee's name/phone/payments via
// CSV export.
// The rounds a booking can seat a client in, for whoever records the booking.
// «حجز ودفع» read the rounds the dashboard loads for manage_daqqi alone, so a
// sales rep booking a client at Dokki found «تسكين العملاء» gone — though the
// payment route seats the client for anyone who may record the payment. What
// the picker shows and nothing else: no names, no money.
router.get('/api/admin/daqqi-rounds/for-booking', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), async (req, res) => {
  try {
    // A branch's own desk books into its own rounds only (25 Nov 2026, logic sweep: the Tagamoa desk was handed Dokki's rounds — ?branch=DAQQI is
    // also what is asked when nothing is said).
    const branch = boundBranch(req) || (String(req.query.branch || 'DAQQI').toUpperCase() === 'TAGAMOA' ? 'TAGAMOA' : 'DAQQI');
    const [rounds] = await pool.query(
      `SELECT r.id, r.code, r.branch, r.course_id, r.instructor_id, r.instructor_name, r.day_of_week, r.start_date, r.time_slot, r.status, r.room,
              (SELECT COUNT(*) FROM daqqi_attendees a WHERE a.round_id = r.id AND a.tenant_id = r.tenant_id) AS seated
         FROM daqqi_rounds r
        WHERE r.tenant_id=? AND COALESCE(r.branch,'DAQQI')=? AND LOWER(COALESCE(r.status,'new')) NOT IN ('finished','cancelled')
        ORDER BY r.start_date DESC, r.created_at DESC LIMIT 300`,
      [req.tenantId, branch]);
    const slots = { MORNING: 'صباحاً', NOON: 'ظهراً', EVENING: 'مساءً' };
    const lecturers = await instructorNamesFor(pool, req.tenantId, rounds);
    res.json(rounds.map(r => ({
      id: r.id, code: r.code, branch: r.branch || 'DAQQI', courseId: r.course_id,
      instructorName: String(r.instructor_name || '').trim() || lecturers.get(r.instructor_id) || '', dayOfWeek: roundDayName(r.day_of_week, ymd(r.start_date)), room: r.room || '',
      startDate: ymd(r.start_date), timeSlot: slots[r.time_slot] || 'مساءً', status: roundStatus(r),
      attendees: Array.from({ length: Number(r.seated) || 0 }, () => ({})),
    })));
  } catch (e) { logger.error('[daqqi-rounds/for-booking]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/daqqi-rounds/sales-schedule — «جدول الدقي» for the whole sales
// team: the rounds a new client can still join — not started yet, or on their
// first or second lecture. From the third lecture a round leaves the list (8
// Oct 2026: «اول ما يوصل الكورس للمحاضرة التالته تختفي من عند السيلز»). The
// schedule alone: no attendee, no money.
router.get('/api/admin/daqqi-rounds/sales-schedule', requireAuth, requireAdminOrStaff, requirePermission('view_sales_schedule'), async (req, res) => {
  try {
    // A branch's own desk (its reception and manager hold view_leads too) sees its own branch's schedule.
    const own = roundsScopeSql(req, 'r');
    const [rounds] = await pool.query(
      `SELECT r.id, r.code, r.branch, r.course_id, c.title AS course_title, r.instructor_id, r.instructor_name, COALESCE((SELECT rs.name FROM staff rs WHERE rs.id=r.reception_id AND rs.tenant_id=r.tenant_id AND rs.deleted_at IS NULL LIMIT 1), NULLIF(TRIM(r.reception_name),'')) AS reception_name, r.day_of_week,
              r.start_date, r.time_slot, r.room, r.postponed_weeks_json
         FROM daqqi_rounds r
         LEFT JOIN courses c ON c.id = r.course_id AND c.tenant_id = r.tenant_id
        WHERE r.tenant_id=? AND LOWER(COALESCE(r.status,'new')) NOT IN ('finished','cancelled')${own.sql}
        ORDER BY r.start_date, r.code LIMIT 300`,
      [req.tenantId, ...own.params]);
    const slots = { MORNING: 'صباحاً', NOON: 'ظهراً', EVENING: 'مساءً' };
    const today = cairoToday();
    const lecturers = await instructorNamesFor(pool, req.tenantId, rounds);
    res.json(rounds
      .map(r => {
        const startDate = ymd(r.start_date);
        let postponed = [];
        try { postponed = JSON.parse(r.postponed_weeks_json || '[]') || []; } catch { postponed = []; }
        return {
          id: r.id, code: r.code, branch: r.branch || 'DAQQI', courseId: r.course_id,
          courseTitle: r.course_title || '', instructorId: r.instructor_id || '', instructorName: String(r.instructor_name || '').trim() || lecturers.get(r.instructor_id) || '', receptionName: r.reception_name || '',
          dayOfWeek: roundDayName(r.day_of_week, startDate), timeSlot: slots[r.time_slot] || 'مساءً', room: r.room || '',
          startDate, lecture: lectureToday(startDate, postponed, today), nextSession: nextSessionDate(startDate, today),
        };
      })
      .filter(round => round.lecture <= 2));
  } catch (e) { logger.error('[daqqi-rounds/sales-schedule]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/api/admin/daqqi-rounds', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess, async (req, res) => {
  try {
    // Every open round, and the finished ones in steps (newest first): a branch with many old rounds used to push a running one off the
    // schedule at the 500 cut. ?finished=N asks for more (default 100, none with 0).
    const scope = roundsFilter(req);
    const finishedAsked = Number.parseInt(String(req.query?.finished ?? '100'), 10);
    const finishedLimit = Math.min(5000, Math.max(0, Number.isFinite(finishedAsked) ? finishedAsked : 100));
    const [rounds] = await pool.query(
      `SELECT id, code, branch, course_id, instructor_id, instructor_name, reception_id,
       -- the reception's name as the staff list spells it today; the copy on the round only when the account is gone (6 Dec 2026, R2: one account read
       -- «donia hassan», «donia» and «mai» on three rounds). receptionMissing marks a round whose reception is no member of staff, to be given one.
       COALESCE((SELECT rs.name FROM staff rs WHERE rs.id=daqqi_rounds.reception_id AND rs.tenant_id=daqqi_rounds.tenant_id AND rs.deleted_at IS NULL LIMIT 1), NULLIF(TRIM(daqqi_rounds.reception_name),'')) AS reception_name,
       (reception_id IS NOT NULL AND reception_id<>'' AND NOT EXISTS (SELECT 1 FROM staff rm WHERE rm.id=daqqi_rounds.reception_id AND rm.tenant_id=daqqi_rounds.tenant_id AND rm.deleted_at IS NULL AND rm.is_active=1)) AS reception_missing,
       day_of_week, start_date, time_slot, status, current_lecture, postponed_weeks_json, held_weeks_json, created_at, room
       FROM daqqi_rounds WHERE tenant_id=?${scope.sql}
         AND (status<>'FINISHED' OR id IN (SELECT id FROM (SELECT id FROM daqqi_rounds WHERE tenant_id=?${scope.sql} AND status='FINISHED' ORDER BY created_at DESC LIMIT ?) newest_finished))
       ORDER BY created_at DESC LIMIT 5000`,
      [req.tenantId, ...scope.params, req.tenantId, ...scope.params, finishedLimit]
    );
    if (rounds.length === 0) return res.json([]);

    // The money fields — prior payments under a track's key, the price the client
    // agreed for the course or the track — read in bulk for the whole roster.
    const attendees = await attachAttendeeMoney(pool, req.tenantId,
      await getDaqqiAttendees(pool, req.tenantId, rounds.map(round => round.id)));
    const attendeesMap = {};
    for (const a of attendees) {
      if (!attendeesMap[a.round_id]) attendeesMap[a.round_id] = [];
      attendeesMap[a.round_id].push(a);
    }
    // Who actually came to each lecture (the schedule shows it under the number registered).
    const presentMap = await presentBySession(pool, req.tenantId, rounds.map(round => round.id));

    const tsMap = { MORNING: 'صباحاً', NOON: 'ظهراً', EVENING: 'مساءً' };
    const lecturers = await instructorNamesFor(pool, req.tenantId, rounds);
    const today = cairoToday();
    const result = rounds.map(r => ({ ...roundFigures(r, today),
      id: r.id,
      code: r.code,
      branch: r.branch || 'DAQQI',
      courseId: r.course_id,
      instructorId: r.instructor_id || '',
      instructorName: String(r.instructor_name || '').trim() || lecturers.get(r.instructor_id) || '',
      receptionId: r.reception_id || '',
      receptionName: r.reception_name,
      receptionMissing: Boolean(Number(r.reception_missing)),
      dayOfWeek: roundDayName(r.day_of_week, ymd(r.start_date)),
      room: r.room || '',
      startDate: ymd(r.start_date),
      timeSlot: tsMap[r.time_slot] || 'مساءً',
      status: roundStatus(r),
      currentLecture: Number(r.current_lecture || 0),
      postponedWeeks: r.postponed_weeks_json ? (() => {
        try { return JSON.parse(r.postponed_weeks_json); } catch { return []; }
      })() : [],
      // The weeks the desk confirmed the lecture ran («اشتغلت تمام»).
      heldWeeks: r.held_weeks_json ? (() => {
        try { return JSON.parse(r.held_weeks_json); } catch { return []; }
      })() : [],
      createdAt: isoDt(r.created_at),
      // { lecture number: how many came }, from the attendance marks; a lecture nobody was marked on is absent.
      presentByLecture: presentMap[r.id] || {},
      attendees: (attendeesMap[r.id] || []).map(a => ({
        subscriberId: a.subscriber_id,
        name: a.name,
        phone: a.phone,
        bookedAt: ymd(a.booked_at),
        amountPaid: Number(a.amount_paid || 0),
        amountPending: Number(a.pending_amount || 0),
        amountUnlinked: Number(a.unlinked_amount || 0),
        // Paid before the system (crm_json.priorPaid for this round's course) — not a
        // collection of any period, so it stays out of amountPaid and the revenue sums.
        amountPrior: Number(a.prior_paid || 0),
        // What this client agreed for the course — or for the track they hold it in —
        // and that track. null when nothing is priced; the screen then uses the catalogue.
        agreedPrice: a.agreed_price == null ? null : Number(a.agreed_price),
        trackId: a.track_id || null,
        trackTitle: a.track_title || null,
        // Collected money that names no course, counted here because this is the only
        // course the client has. Shown on its own line, never in the period's revenue.
        amountUnlinkedApplied: Number(a.unlinked_applied || 0),
        attendedLectures: Number(a.attended_lectures || 0),
        // The client is archived but their attendance stands — see lib/daqqiAttendees.js.
        archived: Boolean(Number(a.archived || 0)),
      })),
    }));
    res.json(result);
  } catch (e) {
    logger.error('[route]', e.message);
    sendRouteError(res, e);
  }
});

router.post('/api/admin/daqqi-rounds', requireAuth, requireAdminOrStaff, requirePermission('manage_rounds'), async (req, res) => {
  const role = (req.staffRecord?.role || '').toUpperCase();
  const allowedRoles = new Set(['MANAGER', 'ADMIN', ...BRANCH_ROLES]);
  if (req.staffRecord && !req.isSuperAdmin && !allowedRoles.has(role)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const d = req.body;
    const id = d.id || uuidv4();
    const courseId = String(d.courseId || d.course_id || '').trim();
    const currentLecture = Number(d.currentLecture ?? d.current_lecture ?? 0);
    const tsMap = { 'صباحاً': 'MORNING', 'ظهراً': 'NOON', 'مساءً': 'EVENING' };
    const stMap = { new: 'NEW', active: 'ACTIVE', finished: 'FINISHED' };
    const timeSlot = tsMap[d.timeSlot] || tsMap[d.time_slot] || 'EVENING';
    let status = stMap[(d.status || '').toLowerCase()] || 'NEW';
    const startDate = toMysqlDt(d.startDate || d.start_date || null);
    // The schedule form has always sent roomName/roomId — there was simply no
    // column to put them in, so every room the desk picked was dropped on save.
    // Accept what the UI already sends rather than making it change.
    const room = String(d.room || d.roomName || d.room_name || d.roomId || '').trim().slice(0, 60) || null;
    const dayOfWeek = d.dayOfWeek || d.day_of_week || '';
    const postponedWeeks = d.postponedWeeks ?? (() => {
      try { return JSON.parse(d.postponed_weeks_json || '[]'); } catch { return null; }
    })();
    // Named one at a time. The old message listed all four every time and left
    // the desk to work out which one it meant.
    const missing = [];
    if (!courseId) missing.push('الكورس');
    if (!isRealDate(startDate)) missing.push('تاريخ البدء');
    if (!Number.isInteger(currentLecture) || currentLecture < 0 || currentLecture > 1000) missing.push('رقم المحاضرة الحالية');
    if (!Array.isArray(postponedWeeks) || postponedWeeks.length > 200) missing.push('أسابيع التأجيل');
    if (missing.length) {
      const error = new Error(`الحقول دي ناقصة أو غير صحيحة: ${missing.join('، ')}`);
      error.statusCode = 400;
      throw error;
    }
    const postponedJson = JSON.stringify(postponedWeeks);
    // Only when sent: a screen that does not know the field leaves it as it is.
    const heldWeeks = Array.isArray(d.heldWeeks) ? d.heldWeeks.map(String).slice(0, 200) : null;
    const heldJson = heldWeeks ? JSON.stringify(heldWeeks) : null;
    // The branch the round runs at: its own when it exists, else the one the
    // screen it was made on belongs to. Rooms clash only within a branch.
    const [[known]] = await conn.query('SELECT branch, room, day_of_week, time_slot FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [id, req.tenantId]);
    const roundBranch = known ? known.branch : requestedBranch(req);
    if (!canTouchBranch(req, roundBranch)) {
      const error = new Error('Round not found');
      error.statusCode = 404;
      throw error;
    }
    // A switched-off branch gets no new round (one it already has can still be edited).
    if (!known && await isBranchDisabled(roundBranch, req.tenantId, conn)) {
      const error = new Error(DISABLED_BRANCH_MESSAGE);
      error.statusCode = 400;
      throw error;
    }
    // A hall can hold one round per weekday slot. Checked here, before any
    // write, so a clash is refused rather than half-saved. Finished rounds are
    // excluded — they have released the room — and so is this round itself, so
    // editing a round does not report a conflict with its own booking. A round
    // with no room set takes part in no clash: you cannot conflict over a hall
    // nobody named.
    //
    // 28 Nov 2026 (Nashwa: «القاعة محجوزة» on every save, and a new round refused in a hall whose course had ended): the hall is asked about only when this save
    // takes it — a new round, or a change of its hall, day or slot. Adding clients to a round, moving its start date or marking a lecture rewrites the same row,
    // and was refused over a booking that was there before, by the round itself. A round marked finished holds no hall, so saving it asks nothing either.
    const takesHall = status !== 'FINISHED'
      && (!known || known.room !== room || String(known.day_of_week || '') !== String(dayOfWeek) || known.time_slot !== timeSlot);
    if (room && takesHall) {
      const [[clash]] = await conn.query(
        `SELECT id, code FROM daqqi_rounds
           WHERE tenant_id=? AND branch=? AND room=? AND day_of_week=? AND time_slot=?
             AND status<>'FINISHED' AND id<>? LIMIT 1`,
        [req.tenantId, roundBranch, room, dayOfWeek, timeSlot, id]
      );
      if (clash) {
        const error = new Error(`القاعة ${room} محجوزة في نفس اليوم والتوقيت للروند ${clash.code || clash.id}`);
        error.statusCode = 409;
        throw error;
      }

      // The other booking system.
      //
      // routes/dokki-operations.js books the same physical rooms through
      // physical_classrooms + classroom_bookings with start_time/end_time
      // overlap checks, and neither system consulted the other — so one room
      // could be taken from both screens with each one satisfied.
      //
      // Nobody has hit it: both of those tables are empty on production and the
      // only rounds carrying a room are two rows left by a live test. The
      // conflict is real but dormant, which is why this is a check rather than a
      // migration — the moment the desk defines its first classroom, the two
      // stop being blind to each other.
      //
      // Matched on the classroom's name, because that is all a round stores: the
      // room is free text here and an entity there. A round naming something
      // that is not a defined classroom clashes with nothing, which is the rule
      // the check above already applies.
      // A booking that is over holds nothing: only one still to come (or running) can take the hall.
      const bookingDay = mysqlWeekdayFromArabic(dayOfWeek);
      if (bookingDay) {
        const [[roomBooking]] = await conn.query(
          `SELECT cb.id, cb.start_time
             FROM classroom_bookings cb
             JOIN physical_classrooms pc
               ON pc.id = cb.classroom_id AND pc.tenant_id = cb.tenant_id
            WHERE cb.tenant_id = ? AND pc.name = ?
              AND DAYOFWEEK(cb.start_time) = ?
              AND cb.end_time > NOW()
            LIMIT 1`,
          [req.tenantId, room, bookingDay]
        );
        if (roomBooking) {
          const error = new Error(`القاعة ${room} محجوزة يوم ${dayOfWeek} من نظام حجز القاعات`);
          error.statusCode = 409;
          throw error;
        }
      }
    }
    const [[course]] = await conn.query(
      'SELECT id FROM courses WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [courseId, req.tenantId]
    );
    if (!course) {
      const error = new Error('الدورة المختارة مش موجودة'); error.statusCode = 404; throw error;
    }
    // The instructor comes from `therapists` — that is the list the schedule
    // form offers (DaqqiScheduleTab: instructorOptions = therapists), and
    // instructor_id carries no foreign key, unlike reception_id which does
    // point at staff.
    //
    // This used to look the instructor up in `staff` requiring role
    // instructor/trainer. No account carries either role, so the lookup could
    // not succeed for any selection the form was able to make: every round
    // creation failed with a 404 the UI reported as "Server rejected round".
    //
    // A staff id is still accepted, so a deployment that does keep instructors
    // as staff keeps working.
    const [[existing]] = await conn.query(
      'SELECT id,code,status,held_weeks_json,instructor_id,reception_id FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [id, req.tenantId]
    );
    // Whoever the round already names is kept as they are: a receptionist or instructor who has left stopped every later edit of their rounds (30 Nov 2026).
    const instructorId = d.instructorId || d.instructor_id;
    if (instructorId && instructorId !== existing?.instructor_id) {
      const [[therapist]] = await conn.query(
        'SELECT id FROM therapists WHERE id=? AND tenant_id=? LIMIT 1',
        [instructorId, req.tenantId]
      );
      let found = Boolean(therapist);
      if (!found) {
        const [[staff]] = await conn.query(
          `SELECT id FROM staff WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL
            AND LOWER(role) IN ('instructor','trainer') LIMIT 1 FOR UPDATE`,
          [instructorId, req.tenantId]
        );
        found = Boolean(staff);
      }
      if (!found) {
        const error = new Error('المحاضر المختار مش موجود أو حسابه موقوف — اختار محاضر تاني');
        error.statusCode = 404;
        throw error;
      }
    }

    const receptionId = d.receptionId || d.reception_id;
    // The name saved with the round is the staff list's, never the form's (6 Dec 2026, R2).
    let receptionName = d.receptionName || d.reception_name || '';
    if (receptionId) {
      const [[named]] = await conn.query('SELECT name FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [receptionId, req.tenantId]);
      if (named?.name) receptionName = named.name;
    }
    if (receptionId && receptionId !== existing?.reception_id) {
      const [[staff]] = await conn.query(
        `SELECT id FROM staff WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL
          AND LOWER(role) IN ('reception_daqqi','daqqi_manager') LIMIT 1 FOR UPDATE`,
        [receptionId, req.tenantId]
      );
      if (!staff) {
        const error = new Error('موظف الريسبشن المختار حسابه موقوف أو مش ريسبشن الدقي — اختار موظف تاني');
        error.statusCode = 404;
        throw error;
      }
    }
    let savedCode = String(d.code || '');

    const transitions = { NEW: ['NEW', 'ACTIVE'], ACTIVE: ['ACTIVE', 'FINISHED'], FINISHED: ['FINISHED'] };
    // Starting and finishing a round is the manager's: the reception desk edits the room, the day and the
    // instructor with the status as it stands (stage-2 report, suggestion 15). A NEW round whose date has come
    // is listed as active (see the GET), so the edit form sends that back; it stays NEW.
    if (existing && status !== existing.status && /^RECEPTION/.test(role) && !req.isSuperAdmin) {
      if (existing.status === 'NEW' && status === 'ACTIVE' && String(startDate || '').slice(0, 10) <= cairoToday()) {
        status = 'NEW';
      } else {
        const error = new Error('تغيير حالة الروند من صلاحية المدير، مش الريسبشن');
        error.statusCode = 403;
        throw error;
      }
    }
    if (existing && !transitions[existing.status]?.includes(status)) {
      const error = new Error(`Invalid round status transition: ${existing.status} -> ${status}`);
      error.statusCode = 409;
      throw error;
    }
    if (existing) {
      savedCode = String(existing.code || savedCode);
      await conn.query(
        `UPDATE daqqi_rounds SET course_id=?,instructor_id=?,instructor_name=?,reception_id=?,reception_name=?,
         day_of_week=?,start_date=?,time_slot=?,status=?,current_lecture=?,postponed_weeks_json=?,
         held_weeks_json=COALESCE(?, held_weeks_json),room=?
         WHERE id=? AND tenant_id=?`,
        [
          courseId, d.instructorId || d.instructor_id || null,
          d.instructorName || d.instructor_name || '', d.receptionId || d.reception_id || null,
          receptionName, dayOfWeek,
          startDate, timeSlot, status,
          currentLecture, postponedJson, heldJson, room, id, req.tenantId,
        ]
      );
    } else {
      await conn.query('SELECT id FROM tenants WHERE id=? FOR UPDATE', [req.tenantId]);
      const [[codeRow]] = await conn.query(
        "SELECT MAX(CAST(code AS UNSIGNED)) AS maxcode FROM daqqi_rounds WHERE tenant_id=? AND code REGEXP '^[0-9]+$'",
        [req.tenantId]
      );
      const nextDbCode = String(Math.max(Number(codeRow?.maxcode || 0) + 1, 3000));
      const code = nextDbCode;
      savedCode = String(code);
      await conn.query(
        `INSERT INTO daqqi_rounds
          (id,code,branch,course_id,instructor_id,instructor_name,reception_id,reception_name,
           day_of_week,start_date,time_slot,status,current_lecture,postponed_weeks_json,held_weeks_json,created_at,room,tenant_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, code, roundBranch, courseId,
          d.instructorId || d.instructor_id || null, d.instructorName || d.instructor_name || '',
          d.receptionId || d.reception_id || null, receptionName,
          dayOfWeek, startDate, timeSlot, status,
          currentLecture, postponedJson, heldJson,
          toMysqlDt(d.createdAt || new Date().toISOString()),
          room, req.tenantId,
        ]
      );
    }

    // The instructor's lecture fees follow the weeks marked held, in this
    // transaction (lib/instructorPay.js): one per week newly held, the pending
    // one taken back for a week no longer held.
    if (heldJson !== null) {
      await syncRoundLectures(conn, {
        tenantId: req.tenantId,
        round: { id, code: savedCode, instructor_id: d.instructorId || d.instructor_id || null, course_id: courseId, held_weeks_json: heldJson },
        previousHeld: existing ? existing.held_weeks_json : '[]',
        actor: req.staffRecord?.id || null,
      });
    }
    // Every held session earns its fee and a week postponed takes its unapproved fee back, from the dates (25 Nov 2026, lib/instructorPay.js syncRoundFeesFromDates).
    {
      const [[saved]] = await conn.query(
        'SELECT id, code, branch, course_id, instructor_id, start_date, status, current_lecture, postponed_weeks_json, held_weeks_json FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [id, req.tenantId]);
      if (saved) await syncRoundFeesFromDates(conn, { tenantId: req.tenantId, rounds: [saved], today: cairoToday(), actor: req.staffRecord?.id || null });
    }

    if (Array.isArray(d.attendees)) {
      const attendeeIds = d.attendees.map(a => String(a.subscriberId || a.subscriber_id || '')).filter(Boolean);
      if (attendeeIds.length !== new Set(attendeeIds).size || attendeeIds.length > 2000) {
        const error = new Error('Attendees must be unique and cannot exceed 2000 per round');
        error.statusCode = 400;
        throw error;
      }
      const [persistedAttendees] = existing
        ? await conn.query(
          `SELECT subscriber_id,attended_lectures FROM daqqi_attendees
            WHERE tenant_id=? AND round_id=? FOR UPDATE`,
          [req.tenantId, id]
        )
        : [[]];
      const persistedAttendance = new Map(
        persistedAttendees.map(attendee => [String(attendee.subscriber_id), Number(attendee.attended_lectures || 0)])
      );
      const removedWithHistory = persistedAttendees.find(attendee =>
        Number(attendee.attended_lectures || 0) > 0 && !attendeeIds.includes(String(attendee.subscriber_id))
      );
      if (removedWithHistory) {
        // A client who sat lectures leaves through «شيل من الروند» (with a reason, their record kept), never by a whole-round save dropping them.
        const error = new Error('في عميل حضر محاضرات في الروند ده واتشال من القائمة — شيله من زرار «شيل من الروند» واكتب السبب');
        error.statusCode = 409;
        throw error;
      }
      await conn.query('DELETE FROM daqqi_attendees WHERE round_id=? AND tenant_id=?', [id, req.tenantId]);
      for (const a of d.attendees) {
        const subId = a.subscriberId || a.subscriber_id;
        if (!subId) continue;
        // An attendee already on this round is re-inserted on every save, because
        // the rows above are deleted and rebuilt. Now that an archived client
        // stays visible in the round (lib/daqqiAttendees.js), the desk posts them
        // back with everyone else — and requiring deleted_at IS NULL would fail
        // that row and take the whole save down with "Subscriber not found".
        // Keeping an existing booking is allowed, and so is making a new one with no payment
        // recorded or a wrong amount: the money is reviewed after the seat.
        const alreadyBooked = persistedAttendance.has(String(subId));
        const attendedLectures = existing ? (persistedAttendance.get(String(subId)) || 0) : 0;
        if (!Number.isInteger(attendedLectures) || attendedLectures < 0 || attendedLectures > currentLecture) {
          const error = new Error('attendedLectures must be an integer within the round lecture count');
          error.statusCode = 400;
          throw error;
        }
        // A client with no number of their own — a family number kept on one
        // member, a certificate-only client — is a client all the same. The
        // roster's phone is NOT NULL, so their NULL failed the insert and took
        // the whole save down with a 500 («Column 'phone' cannot be null»,
        // eight times on 1 Oct 2026): their other number, else none.
        const [attendeeInsert] = await conn.query(
          `INSERT INTO daqqi_attendees
             (round_id,subscriber_id,tenant_id,name,phone,booked_at,amount_paid,attended_lectures)
           SELECT ?,s.id,?,s.name,COALESCE(NULLIF(s.phone,''), NULLIF(s.whatsapp,''), ''),?,
             COALESCE((
               SELECT SUM(${paymentEgpSql('p')}) FROM payments p
                WHERE p.tenant_id=s.tenant_id AND p.subscriber_id=s.id
                  AND p.status='paid' AND p.deleted_at IS NULL
                  AND (p.course_id=? OR EXISTS (
                    SELECT 1 FROM bundle_courses bc
                     WHERE bc.tenant_id=p.tenant_id AND bc.bundle_id=p.bundle_id AND bc.course_id=?
                  ))
             ),0),?
           FROM subscribers s
          WHERE s.id=? AND s.tenant_id=?${alreadyBooked ? '' : ' AND s.deleted_at IS NULL'}`,
          [
            id, req.tenantId,
            // booked_at is NOT NULL and a booking without a date is not a booking, so an
            // absent or zero value becomes the day it was actually booked.
            toMysqlDt(a.bookedAt || a.booked_at) || toMysqlDt(new Date().toISOString()),
            courseId, courseId, attendedLectures,
            subId, req.tenantId,
          ]
        );
        if (attendeeInsert.affectedRows !== 1) {
          // "Subscriber not found" was the answer for an archived client too,
          // which sent the desk looking for a client that is plainly on screen.
          const [[known]] = await conn.query(
            'SELECT deleted_at FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1',
            [subId, req.tenantId]
          );
          const blockedAsArchived = Boolean(known && known.deleted_at);
          const error = new Error(blockedAsArchived
            ? 'An archived client cannot be booked into a round'
            : 'Subscriber not found');
          error.statusCode = blockedAsArchived ? 409 : 404;
          throw error;
        }
        // A client housed in a round is a client of its branch. «عملاء الدقي» lists the
        // branch, so one booked from another branch (a lead converted online, a client
        // filed under «أخرى») was on the round's roster and nowhere on the clients
        // screen — and the desk, whose scope is the branch, could not open them. The
        // booking moves them; their payments keep the branch they were taken in.
        if (!alreadyBooked && !(await isBranchDisabled(roundBranch, req.tenantId, conn))) {
          await conn.query(
            `UPDATE subscribers SET branch=?, branch_id=?, updated_at=NOW()
              WHERE id=? AND tenant_id=? AND (branch IS NULL OR branch<>?)`,
            [roundBranch, branchIdForBranch(roundBranch), subId, req.tenantId, roundBranch]
          );
        }
      }
    }
    await writeAuditEvent({
      action: existing ? 'DAQQI_ROUND_UPDATED' : 'DAQQI_ROUND_CREATED',
      entityType: 'DAQQI_ROUND',
      entityId: id,
      metadata: { courseId, status, currentLecture, attendeeCount: d.attendees?.length ?? null },
      req,
      db: conn,
    });
    // Its clients are its reception's — a new reception takes them all.
    await assignToRoundReception(conn, { tenantId: req.tenantId, roundId: id });
    // The round marked finished: every client rates it themselves (lib/selfRating.js).
    if (existing && existing.status !== 'FINISHED' && status === 'FINISHED') {
      const [housed] = await conn.query('SELECT subscriber_id FROM daqqi_attendees WHERE tenant_id=? AND round_id=?', [req.tenantId, id]);
      await inviteToRate(conn, { tenantId: req.tenantId, roundId: id, subscriberIds: housed.map(row => row.subscriber_id), stage: 'final' });
    }
    await conn.commit();
    res.json({ ok: true, id, code: savedCode });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    sendRouteError(res, e);
  } finally {
    conn.release();
  }
});

// GET /api/admin/daqqi-rounds/:roundId/collected — the money the round's clients paid, by day, for «المحاضرات» to put under the lecture it was taken at (5 Dec 2026, the
// owner: «كل محاضره اشتغلت فيها عدد اللي حضر وايضا كام فلوس اتحصلت في كل محاضره»). Confirmed money only, in pounds (lib/paymentEgp.js), the round's course or the track
// that holds it apart from everything else they paid (certificates, books…). The screen hides it from whoever is not shown revenue.
// GET /api/admin/daqqi-rounds/:roundId/continue-check?courseId=…
//
// «تكملة» to the next course of a track (18 Dec 2026, the owner: «كل العملاء بتروح فى الجزء الجديد بدون تاكيد مننا … ناكد مين العميل اللى اتنقل للكورس الجديد
// من المسار ومين لاء»): every client of the round put on the new course at once, ticked in advance. For each client, whether they hold the next course — paid
// or waiting for review on it or on a track holding it, paid before the system, or open — and, when not, why, in the words the seat itself would refuse in
// (lib/daqqiHousing.js#seatRefusal). The desk picks from this; nothing is ticked for them.
router.get('/api/admin/daqqi-rounds/:roundId/continue-check', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess, roundInReach(fromParam('roundId')), async (req, res) => {
  const courseId = String(req.query.courseId || '').trim();
  if (!courseId) return res.status(400).json({ error: 'اختار الكورس اللي بعده' });
  try {
    const [[round]] = await pool.query('SELECT id, branch FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [req.params.roundId, req.tenantId]);
    if (!round) return res.status(404).json({ error: 'Round not found' });
    const [seats] = await pool.query('SELECT subscriber_id FROM daqqi_attendees WHERE tenant_id=? AND round_id=?', [req.tenantId, round.id]);
    const conn = await pool.getConnection();
    try {
      const clients = {};
      for (const seat of seats) {
        const refusal = await seatRefusal(conn, { tenantId: req.tenantId, round: { course_id: courseId, branch: round.branch }, subscriberId: seat.subscriber_id });
        clients[seat.subscriber_id] = { holds: !refusal, why: refusal };
      }
      res.json({ courseId, clients });
    } finally { conn.release(); }
  } catch (error) {
    logger.error('[daqqi-continue-check]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/api/admin/daqqi-rounds/:roundId/collected', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess, roundInReach(fromParam('roundId')), hideRevenueFromSupport(['days.*.course', 'days.*.other']), async (req, res) => {
  try {
    const [[round]] = await pool.query('SELECT course_id, start_date FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [req.params.roundId, req.tenantId]);
    if (!round) return res.status(404).json({ error: 'Round not found' });
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(p.date, '%Y-%m-%d') AS day,
              SUM(CASE WHEN ${ITEM_PAYMENT_SQL} AND (p.course_id = ? OR p.bundle_id IN (SELECT bc.bundle_id FROM bundle_courses bc WHERE bc.tenant_id = p.tenant_id AND bc.course_id = ?))
                       THEN ${paymentEgpSql('p')} ELSE 0 END) AS course,
              SUM(CASE WHEN ${ITEM_PAYMENT_SQL} AND (p.course_id = ? OR p.bundle_id IN (SELECT bc.bundle_id FROM bundle_courses bc WHERE bc.tenant_id = p.tenant_id AND bc.course_id = ?))
                       THEN 0 ELSE ${paymentEgpSql('p')} END) AS other
         FROM payments p
         JOIN daqqi_attendees da ON da.tenant_id = p.tenant_id AND da.subscriber_id = p.subscriber_id AND da.round_id = ?
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'paid' AND p.amount > 0 AND p.date >= DATE_SUB(?, INTERVAL 7 DAY)
        GROUP BY day ORDER BY day`,
      [round.course_id, round.course_id, round.course_id, round.course_id, req.params.roundId, req.tenantId, round.start_date]);
    res.json({ days: rows.map(row => ({ day: row.day, course: Math.round(Number(row.course) || 0), other: Math.round(Number(row.other) || 0) })) });
  } catch (error) {
    logger.error('[daqqi-round-collected]', error.message);
    sendRouteError(res, error);
  }
});

router.get('/api/admin/daqqi-rounds/:roundId/attendance', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess, roundInReach(fromParam('roundId')), async (req, res) => {
  try {
    const [events] = await pool.query(
      `SELECT e.id,e.subscriber_id,e.session_number,e.status,e.source,e.marked_by,e.reason,e.marked_at,
              s.name,s.phone
         FROM daqqi_attendance_events e
         JOIN subscribers s
           ON s.id=e.subscriber_id AND s.tenant_id=e.tenant_id
        WHERE e.tenant_id=? AND e.round_id=?
        ORDER BY e.session_number DESC,e.marked_at DESC,e.id DESC
        LIMIT ? OFFSET ?`,
      // ?limit= (most 5,000) and ?offset= walk a round's marks; nothing in the admin reads this list (the roster asks the lecturer's route).
      [req.tenantId, req.params.roundId, Math.min(Math.max(parseInt(req.query.limit, 10) || 5000, 1), 5000), Math.max(parseInt(req.query.offset, 10) || 0, 0)]
    );
    res.json(events);
  } catch (error) {
    logger.error('[daqqi-attendance-list]', error.message);
    sendRouteError(res, error);
  }
});

router.post('/api/admin/daqqi-rounds/:roundId/attendance', requireAuth, requireAdminOrStaff, requirePermission('take_attendance'), requireDaqqiAccess, roundInReach(fromParam('roundId')), async (req, res) => {
  const subscriberId = String(req.body?.subscriberId || '').trim();
  if (!subscriberId) return res.status(400).json({ error: 'subscriberId is required' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // The marking itself — the lecture counted from the round's dates, one mark per session, the third lecture's rating
    // invitation — is lib/daqqiAttendanceMark.js, shared with the round's own lecturer.
    const marked = await markRoundAttendance(conn, {
      tenantId: req.tenantId, roundId: req.params.roundId, subscriberId, sessionNumber: req.body?.sessionNumber,
      markedBy: req.staffRecord?.id || req.user?.uid || null, req,
    });
    await conn.commit();
    res.status(201).json({ ok: true, id: marked.id, sessionNumber: marked.sessionNumber, attendedLectures: marked.attendedLectures });
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error?.attendance) return res.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'حضور العميل ده في المحاضرة دي متسجل قبل كده', code: 'ATTENDANCE_ALREADY_MARKED' });
    }
    logger.error('[daqqi-attendance-mark]', error.message);
    sendRouteError(res, error);
  } finally {
    conn.release();
  }
});

// Takes back a session marked by mistake. There was no way to: the only
// corrections were to remove the person from the round or to edit the database,
// so a wrong tap stayed in the attendance report, the statistics and anything
// that reads attended_lectures.
router.delete('/api/admin/daqqi-rounds/:roundId/attendance/:subscriberId/:sessionNumber', requireAuth, requireAdminOrStaff, requirePermission('take_attendance'), requireDaqqiAccess, roundInReach(fromParam('roundId')), async (req, res) => {
  const sessionNumber = Number(req.params.sessionNumber);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const removed = await unmarkRoundAttendance(conn, { tenantId: req.tenantId, roundId: req.params.roundId, subscriberId: req.params.subscriberId, sessionNumber, req });
    await conn.commit();
    res.json({ ok: true, removed, sessionNumber });
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error?.attendance) return res.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    logger.error('[daqqi-attendance-unmark]', error.message);
    sendRouteError(res, error);
  } finally {
    conn.release();
  }
});


router.post('/api/admin/daqqi-rounds/transfer-attendee', requireAuth, requireAdminOrStaff, requirePermission('manage_rounds'), requireDaqqiAccess, roundInReach(req => req.body?.fromRoundId, req => req.body?.toRoundId), async (req, res) => {
  const { subscriberId, fromRoundId, toRoundId } = req.body || {};
  if (!subscriberId || !fromRoundId || !toRoundId || fromRoundId === toRoundId) {
    return res.status(400).json({ error: 'Valid subscriberId, fromRoundId and toRoundId are required' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rounds] = await conn.query(
      'SELECT id FROM daqqi_rounds WHERE tenant_id=? AND id IN (?,?) FOR UPDATE',
      [req.tenantId, fromRoundId, toRoundId],
    );
    if (rounds.length !== 2) {
      await conn.rollback();
      return res.status(404).json({ error: 'Source or target round not found' });
    }
    const [[source]] = await conn.query(
      `SELECT name, phone, booked_at, amount_paid, attended_lectures
         FROM daqqi_attendees
        WHERE tenant_id=? AND round_id=? AND subscriber_id=? LIMIT 1 FOR UPDATE`,
      [req.tenantId, fromRoundId, subscriberId],
    );
    if (!source) {
      await conn.rollback();
      return res.status(404).json({ error: 'Attendee not found in source round' });
    }
    // 18 Dec 2026 (أميرة ماهر، رحاب كمال: one lecture in the wrong round, and no way to move them): a client who sat lectures moves too. The lectures they
    // sat stay on the old round with its marks and its record of their seat (lib/daqqiDeparture.js); the new round counts from its own marks.
    const sat = Number(source.attended_lectures || 0);
    const [[duplicate]] = await conn.query(
      `SELECT subscriber_id FROM daqqi_attendees
        WHERE tenant_id=? AND round_id=? AND subscriber_id=? LIMIT 1 FOR UPDATE`,
      [req.tenantId, toRoundId, subscriberId],
    );
    if (duplicate) {
      await conn.rollback();
      return res.status(409).json({ error: 'Attendee already exists in target round' });
    }
    if (sat > 0) {
      await leaveRound(conn, { tenantId: req.tenantId, roundId: fromRoundId, subscriberId, kind: 'MOVED', toRoundId,
        reason: String(req.body?.reason || '').trim() || null });
    } else {
      await conn.query(
        'DELETE FROM daqqi_attendees WHERE tenant_id=? AND round_id=? AND subscriber_id=?',
        [req.tenantId, fromRoundId, subscriberId],
      );
    }
    await conn.query(
      `INSERT INTO daqqi_attendees
        (round_id, subscriber_id, tenant_id, name, phone, booked_at, amount_paid, attended_lectures)
       VALUES (?,?,?,?,?,?,?,0)`,
      [toRoundId, subscriberId, req.tenantId, source.name, source.phone, new Date(), source.amount_paid],
    );
    await assignToRoundReception(conn, { tenantId: req.tenantId, roundId: toRoundId, subscriberIds: [subscriberId] });
    await conn.commit();
    res.json({ ok: true, attended: sat });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[daqqi-transfer-attendee]', e.message);
    sendRouteError(res, e);
  } finally {
    conn.release();
  }
});

// POST /api/admin/daqqi-rounds/:roundId/attendees  { subscriberId }
//
// «تسكين»: seating one client in a round is a roster change, so it writes one
// row. The admin did it by posting the whole round back with the client added,
// which rebuilds every attendee row from what that screen last loaded — so a
// client another desk had seated a minute earlier, and not yet on this screen,
// was deleted by the save. Seating the same client twice is a no-op, not an error.
router.post('/api/admin/daqqi-rounds/:roundId/attendees', requireAuth, requireAdminOrStaff, requirePermission('manage_rounds'), requireDaqqiAccess, roundInReach(fromParam('roundId')), async (req, res) => {
  const subscriberId = String(req.body?.subscriberId || '').trim();
  if (!subscriberId) return res.status(400).json({ error: 'subscriberId is required' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const seat = await seatSubscriberInRound(conn, { tenantId: req.tenantId, roundId: req.params.roundId, subscriberId, req });
    if (seat.status === 'seated') {
      await conn.commit();
      return res.json({ ok: true, roundId: seat.roundId, code: seat.code });
    }
    await conn.rollback();
    if (seat.status === 'already') return res.json({ ok: true, alreadyBooked: true, roundId: seat.roundId, code: seat.code });
    if (seat.status === 'no_round') return res.status(404).json({ error: 'Round not found' });
    if (seat.status === 'archived') return res.status(409).json({ error: 'An archived client cannot be booked into a round' });
    if (seat.status === 'refused') return res.status(409).json({ error: seat.reason, code: 'SEAT_REFUSED' });
    return res.status(404).json({ error: 'Subscriber not found' });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[daqqi-book-attendee]', error.message);
    sendRouteError(res, error);
  } finally { conn.release(); }
});

// DELETE /api/admin/daqqi-rounds/:roundId/attendees/:subscriberId
//
// Taking one client off a round is a roster change, so it touches one row.
// The admin used to do this by sending the whole round back with the client
// filtered out, which put it through the round upsert and its validation —
// and rounds saved before start_date was required could not pass, so removing
// a client from one of them was refused for a reason that had nothing to do
// with the client.
router.delete('/api/admin/daqqi-rounds/:roundId/attendees/:subscriberId', requireAuth, requireAdminOrStaff, requirePermission('manage_rounds'), requireDaqqiAccess, roundInReach(fromParam('roundId')), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[round]] = await conn.query(
      'SELECT id, code FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [req.params.roundId, req.tenantId]
    );
    if (!round) {
      await conn.rollback();
      return res.status(404).json({ error: 'Round not found' });
    }
    const [[seat]] = await conn.query(
      `SELECT attended_lectures FROM daqqi_attendees
        WHERE tenant_id=? AND round_id=? AND subscriber_id=? LIMIT 1 FOR UPDATE`,
      [req.tenantId, req.params.roundId, req.params.subscriberId]
    );
    if (!seat) {
      await conn.rollback();
      return res.status(404).json({ error: 'Client is not booked into this round' });
    }
    // 18 Dec 2026 («الفت ربيع»): a client who sat lectures was refused outright. They can leave now, with a reason: the seat is kept on record
    // (lib/daqqiDeparture.js) and the attendance marks stay on the round, so its reports still count the lectures they sat.
    const attended = Number(seat.attended_lectures || 0);
    const reason = String(req.body?.reason ?? req.query?.reason ?? '').trim();
    if (attended > 0 && !reason) {
      await conn.rollback();
      return res.status(400).json({ error: 'العميل ده حضر ' + attended + ' محاضرة في الروند — اكتب سبب شيله، وحضوره هيفضل متسجل في الروند', code: 'DEPARTURE_REASON_REQUIRED' });
    }
    await leaveRound(conn, { tenantId: req.tenantId, roundId: req.params.roundId, subscriberId: req.params.subscriberId, kind: 'REMOVED', reason: reason || null });
    await conn.commit();
    // The history line (lib/clientActs.js) says how many lectures they had sat and why they left.
    res.json({ ok: true, attended, reason: reason || null });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[daqqi]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

router.delete('/api/admin/daqqi-rounds/:id', requireAuth, requireSuperAdmin, requireDaqqiAccess, roundInReach(fromParam('id')), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[round]] = await conn.query(
      `SELECT r.id,r.status,
              (SELECT COUNT(*) FROM daqqi_attendees a
                WHERE a.tenant_id=r.tenant_id AND a.round_id=r.id) AS attendee_count
         FROM daqqi_rounds r WHERE r.id=? AND r.tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.id, req.tenantId]
    );
    if (!round) {
      await conn.rollback();
      return res.status(404).json({ error: 'Round not found' });
    }
    // A round can be deleted whatever state it is in — a round created by
    // mistake used to be permanent the moment anyone was booked into it. The
    // attendee rows go with it, and the deletion is written to the audit log
    // below, so the history is kept where history belongs.
    await conn.query(
      'DELETE FROM daqqi_attendees WHERE tenant_id=? AND round_id=?',
      [req.tenantId, req.params.id]
    );
    const [result] = await conn.query(
      'DELETE FROM daqqi_rounds WHERE id=? AND tenant_id=?',
      [req.params.id, req.tenantId]
    );
    if (!result.affectedRows) throw new Error('Round delete lost its lock');
    await writeAuditEvent({
      action: 'DAQQI_ROUND_DELETED',
      entityType: 'DAQQI_ROUND',
      entityId: req.params.id,
      req,
      db: conn,
    });
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    sendRouteError(res, e);
  } finally {
    conn.release();
  }
});

// ── Attendance report: all rounds (or filtered by status) with per-attendee stats ──
router.get('/api/admin/daqqi/attendance-report', requireAuth, requireAdminOrStaff, requirePermission('view_attendance_reports'), requireDaqqiAccess, async (req, res) => {
  try {
    const { status } = req.query; // 'active' | 'finished' | '' (all)
    const statusFilter = status && ['NEW','ACTIVE','FINISHED'].includes(String(status).toUpperCase())
      ? String(status).toUpperCase() : null;

    const [rounds] = await pool.query(
      `SELECT id, code, course_id, instructor_name, reception_name,
              day_of_week, start_date, time_slot, status, current_lecture, postponed_weeks_json, held_weeks_json
       FROM daqqi_rounds
       WHERE tenant_id=?${roundsFilter(req).sql} ${statusFilter ? 'AND status = ?' : ''}
       ORDER BY start_date DESC LIMIT 300`,
      statusFilter ? [req.tenantId, ...roundsFilter(req).params, statusFilter] : [req.tenantId, ...roundsFilter(req).params]
    );

    if (!rounds.length) return res.json([]);

    const roundIds = rounds.map(r => r.id);
    const attendees = await getDaqqiAttendees(pool, req.tenantId, roundIds);

    const attMap = {};
    for (const a of attendees) {
      if (!attMap[a.round_id]) attMap[a.round_id] = [];
      attMap[a.round_id].push(a);
    }

    const tsMap = { MORNING: 'صباحاً', NOON: 'ظهراً', EVENING: 'مساءً' };
    const result = rounds.map(r => {
      const atts = attMap[r.id] || [];
      const totalSessions = roundHeldLectures(r);
      return {
        id: r.id,
        code: r.code,
        courseId: r.course_id,
        instructorName: r.instructor_name,
        receptionName: r.reception_name,
        dayOfWeek: r.day_of_week,
        startDate: ymd(r.start_date),
        timeSlot: tsMap[r.time_slot] || r.time_slot,
        status: roundStatus(r),
        totalSessions,
        attendeeCount: atts.length,
        archivedAttendeeCount: atts.filter(a => Number(a.archived || 0) === 1).length,
        attendees: atts.map(a => ({
          subscriberId: a.subscriber_id,
          name: a.name,
          phone: a.phone,
          bookedAt: ymd(a.booked_at),
          amountPaid: Number(a.amount_paid || 0),
          // Against the lectures held so far (lib/daqqiLecture.js attendanceAgainstHeld): never above 100%, absences only of held lectures.
          ...(({ attended, absent, pct, recordedAbove }) => ({ attendedLectures: attended, absentLectures: absent, attendancePct: pct, recordedAboveHeld: recordedAbove }))(attendanceAgainstHeld(a.attended_lectures, totalSessions)),
          archived: Boolean(Number(a.archived || 0)),
        })),
      };
    });

    res.json(result);
  } catch (e) {
    logger.error('[daqqi/attendance-report]', e.message);
    sendRouteError(res, e);
  }
});

// ── Attendance CSV export ──
router.get('/api/admin/daqqi/attendance-export', requireAuth, requireAdminOrStaff, requirePermission('view_attendance_reports'), requireDaqqiAccess, bulkOperationLimiter, async (req, res) => {
  try {
    const { status } = req.query;
    const statusFilter = status && ['NEW','ACTIVE','FINISHED'].includes(String(status).toUpperCase())
      ? String(status).toUpperCase() : null;

    const [rounds] = await pool.query(
      `SELECT id, code, course_id, instructor_name, reception_name,
              day_of_week, start_date, time_slot, status, current_lecture, postponed_weeks_json, held_weeks_json
       FROM daqqi_rounds
       WHERE tenant_id=?${roundsFilter(req).sql} ${statusFilter ? 'AND status = ?' : ''}
       ORDER BY start_date DESC LIMIT 300`,
      statusFilter ? [req.tenantId, ...roundsFilter(req).params, statusFilter] : [req.tenantId, ...roundsFilter(req).params]
    );

    if (!rounds.length) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.send('﻿لا توجد بيانات');
    }

    const roundIds = rounds.map(r => r.id);
    const attendees = await getDaqqiAttendees(pool, req.tenantId, roundIds);

    const attMap = {};
    for (const a of attendees) {
      if (!attMap[a.round_id]) attMap[a.round_id] = [];
      attMap[a.round_id].push(a);
    }

    const rows = [];
    const headers = ['كود الدورة', 'المحاضر', 'يوم الأسبوع', 'تاريخ البدء', 'الوقت', 'الحالة', 'إجمالي الجلسات', 'اسم المتدرب', 'رقم الهاتف', 'تاريخ التسجيل', 'جلسات الحضور', 'جلسات الغياب', 'نسبة الحضور%', 'حالة العميل'];
    rows.push(headers);

    for (const r of rounds) {
      const total = roundHeldLectures(r);
      const statusAr = { NEW: 'جديدة', ACTIVE: 'نشطة', FINISHED: 'منتهية' }[r.status] || r.status;
      const atts = attMap[r.id] || [];
      if (!atts.length) {
        rows.push([r.code, r.instructor_name, r.day_of_week, ymd(r.start_date), r.time_slot, statusAr, total, '—', '', '', '', '', '', '']);
      } else {
        for (const a of atts) {
          const { attended, absent, pct } = attendanceAgainstHeld(a.attended_lectures, total);
          rows.push([r.code, r.instructor_name, r.day_of_week, ymd(r.start_date), r.time_slot, statusAr, total, a.name, a.phone, ymd(a.booked_at), attended, absent, pct !== null ? `${pct}%` : '', Number(a.archived || 0) === 1 ? 'مؤرشف' : 'نشط']);
        }
      }
    }

    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="daqqi_attendance_${cairoToday()}.csv"`);
    res.send(csv);
  } catch (e) {
    logger.error('[daqqi/attendance-export]', e.message);
    sendRouteError(res, e);
  }
});

// ── Monthly attendance report — aggregate rounds by month ──
router.get('/api/admin/daqqi/attendance-monthly', requireAuth, requireAdminOrStaff, requirePermission('view_attendance_reports'), requireDaqqiAccess, hideRevenueFromSupport(['months.*.revenue', 'totals.revenue']), async (req, res) => {
  try {
    const months = Math.min(24, Math.max(1, Number(req.query.months) || 12));

    const [rounds] = await pool.query(
      `SELECT id, reception_name, instructor_name, start_date, status, current_lecture, postponed_weeks_json, held_weeks_json
       FROM daqqi_rounds
       WHERE tenant_id=?${roundsFilter(req).sql} AND start_date >= DATE_SUB(${sqlCairoToday()}, INTERVAL ? MONTH)
       ORDER BY start_date DESC LIMIT 1000`,
      [req.tenantId, ...roundsFilter(req).params, months]
    );

    if (!rounds.length) return res.json({ months: [], totals: null });

    const roundIds = rounds.map(r => r.id);
    const attendees = await getDaqqiAttendees(pool, req.tenantId, roundIds, { withRevenue: true });

    const attByRound = {};
    for (const a of attendees) {
      (attByRound[a.round_id] = attByRound[a.round_id] || []).push(a);
    }

    // Aggregate per month
    const monthMap = {};
    for (const r of rounds) {
      if (!r.start_date) continue;
      const key = ymd(r.start_date).slice(0, 7); // YYYY-MM
      const m = (monthMap[key] = monthMap[key] || {
        month: key, rounds: 0, attendees: 0, sessions: 0,
        revenue: 0, pctSum: 0, pctCount: 0, receptions: {},
      });
      const atts = attByRound[r.id] || [];
      const sessions = roundHeldLectures(r);
      m.rounds += 1;
      m.attendees += atts.length;
      m.sessions += sessions;
      for (const a of atts) {
        // What the round earned: a track's money shared across its courses, not counted whole on each.
        m.revenue += Number(a.revenue_share || 0);
        if (sessions > 0) {
          m.pctSum += Math.min(100, Math.round((Number(a.attended_lectures || 0) / sessions) * 100));
          m.pctCount += 1;
        }
      }
      const rec = r.reception_name || 'غير محدد';
      m.receptions[rec] = (m.receptions[rec] || 0) + atts.length;
    }

    const monthsOut = Object.values(monthMap)
      .sort((a, b) => b.month.localeCompare(a.month))
      .map(m => ({
        month: m.month,
        rounds: m.rounds,
        attendees: m.attendees,
        sessions: m.sessions,
        revenue: Math.round(m.revenue * 100) / 100,
        avgAttendancePct: m.pctCount ? Math.round(m.pctSum / m.pctCount) : null,
        topReception: Object.entries(m.receptions).sort((a, b) => b[1] - a[1])[0]?.[0] || '—',
      }));

    const totals = monthsOut.reduce((t, m) => ({
      rounds: t.rounds + m.rounds,
      attendees: t.attendees + m.attendees,
      sessions: t.sessions + m.sessions,
      revenue: Math.round((t.revenue + m.revenue) * 100) / 100,
    }), { rounds: 0, attendees: 0, sessions: 0, revenue: 0 });
    const allPct = monthsOut.filter(m => m.avgAttendancePct !== null);
    totals.avgAttendancePct = allPct.length
      ? Math.round(allPct.reduce((s, m) => s + m.avgAttendancePct, 0) / allPct.length)
      : null;

    res.json({ months: monthsOut, totals });
  } catch (e) {
    logger.error('[daqqi/attendance-monthly]', e.message);
    sendRouteError(res, e);
  }
});

router.roundStatus = roundStatus;
module.exports = router;
