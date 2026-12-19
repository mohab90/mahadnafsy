'use strict';
/**
 * Staff profile intelligence + the management↔employee message thread.
 *
 * Everything here is computed in SQL on purpose. The admin staff page used to
 * derive its numbers by scanning the full client-side `leads` + `subscribers`
 * arrays in the browser — which only works while those arrays are fully loaded
 * (they are ~13k rows and several MB at this tenant), can't reach data the
 * browser never loaded, and cannot produce a whole-employment-period monthly
 * series at all. These endpoints answer with just the aggregates the page
 * draws, so the page stays fast regardless of CRM size.
 */
const { expiringDocuments } = require('../../lib/documentExpiry');
const { seesHrPay } = require('../../lib/branchHr');
const { signerName } = require('../../lib/staffNames');
const { CONVERTED_SQL } = require('../../lib/leadStatuses');
const { Router } = require('express');
/** Whether the caller reads this employee's pay: the administration, the HR manager, or the employee themself. */
const ownPayOrHr = (req, staffId) => seesHrPay(req) || String(req.staffRecord?.id || '') === String(staffId);

const router = Router();
const {
  requireAuth, requireAdminOrStaff, requirePermission, requirePermissionOrSelf, requireAnyPermission, logger, pool, uuidv4,
  createNotification, _resolveStaffByUser,
  hrError,
} = require('./_shared');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { repMoneySql } = require('../../lib/repRevenue');
const { buildStaffTargetBoard } = require('../../lib/staffTargetBoard');
const { dateOnlyInTimeZone, addDaysToDateOnly, sqlCairoToday, cairoToday, sqlCairoWall, cairoDayStartUtc } = require('../../lib/dates');

const MAX_BODY = 4000;

/**
 * "YYYY-MM-DD" from whatever the driver handed us. `datetime` columns come back
 * as JS Date objects (the pool only sets dateStrings for DATE), and
 * String(dateObject).slice(0,10) yields "Thu Apr 1" — which silently poisoned
 * both the month span and the SQL range filters. Normalise explicitly.
 */
function toIsoDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * The report windows the owner asked for. Each returns a half-open [from, to)
 * range so every query stays sargable against the date indexes.
 */
const PERIODS = {
  today:   { label: 'اليوم',        days: 0 },
  yesterday: { label: 'أمس',       days: 1, shift: 1 },
  week:    { label: 'آخر 7 أيام',   days: 7 },
  days15:  { label: 'آخر 15 يوم',   days: 15 },
  month:   { label: 'آخر 30 يوم',   days: 30 },
  months3: { label: 'آخر 3 شهور',   days: 90 },
};

function periodRange(key) {
  const spec = PERIODS[key] || PERIODS.month;
  const dayMs = 86400000;
  const startOfToday = new Date(dateOnlyInTimeZone() + 'T00:00:00.000Z').getTime();
  if (key === 'yesterday') {
    return {
      from: new Date(startOfToday - dayMs).toISOString().slice(0, 10),
      to: new Date(startOfToday).toISOString().slice(0, 10),
      label: spec.label,
    };
  }
  if (key === 'today') {
    return {
      from: new Date(startOfToday).toISOString().slice(0, 10),
      to: new Date(startOfToday + dayMs).toISOString().slice(0, 10),
      label: spec.label,
    };
  }
  return {
    from: new Date(startOfToday - (spec.days - 1) * dayMs).toISOString().slice(0, 10),
    to: new Date(startOfToday + dayMs).toISOString().slice(0, 10),
    label: spec.label,
  };
}

/** Month keys from `from` (YYYY-MM) through the current month, inclusive. */
function monthSpan(fromIso) {
  const start = new Date(`${String(fromIso || '').slice(0, 7)}-01T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return [];
  const keys = [];
  const cursor = new Date(start);
  const now = new Date();
  // Hard ceiling so a bad joined_at (e.g. year 1900) can't spin out a huge array.
  for (let guard = 0; guard < 240; guard += 1) {
    keys.push(cursor.toISOString().slice(0, 7));
    if (cursor.getUTCFullYear() > now.getUTCFullYear()
      || (cursor.getUTCFullYear() === now.getUTCFullYear() && cursor.getUTCMonth() >= now.getUTCMonth())) break;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return keys;
}

// GET /api/admin/hr/staff/:id/profile — the whole professional profile in one call.
router.get('/api/admin/hr/staff/:id/profile', requireAuth, requireAdminOrStaff, requirePermissionOrSelf('view_hr'), async (req, res) => {
  try {
    const { id } = req.params;
    const [[staff]] = await pool.query(
      `SELECT id, name, role, joined_at, created_at, commission_rate,
              monthly_target, monthly_target_type, monthly_bonus
         FROM staff
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1`,
      [id, req.tenantId]
    );
    if (!staff) return res.status(404).json({ error: 'Employee not found' });

    const today = dateOnlyInTimeZone();
    const tomorrow = addDaysToDateOnly(today, 1);
    // A call and a lead are stamped in UTC, a payment carries its Cairo day: the first two are read between Cairo's midnights.
    const [todayStart, todayEnd] = [cairoDayStartUtc(today), cairoDayStartUtc(tomorrow)];
    const since = toIsoDate(staff.joined_at) || toIsoDate(staff.created_at) || today;

    const [
      [monthlyMoney], [monthlyLeads], [monthlyCalls],
      [todayRow], [rankRows], [firsts], [taskRow],
    ] = await Promise.all([
      // Revenue + bookings per month (payments are the source of truth for money).
      pool.query(
        `SELECT DATE_FORMAT(date,'%Y-%m') ym, COUNT(*) bookings, COALESCE(SUM(amount_egp),0) revenue
           FROM payments
          WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND date>=? AND ${repMoneySql('payments')}
          GROUP BY ym ORDER BY ym`,
        [req.tenantId, id, since]
      ),
      pool.query(
        `SELECT DATE_FORMAT(${sqlCairoWall('created_at')}, '%Y-%m') ym, COUNT(*) leads,
                SUM(status IN ${CONVERTED_SQL}) converted
           FROM leads
          WHERE tenant_id=? AND assigned_sales_id=? AND deleted_at IS NULL AND created_at>=?
          GROUP BY ym ORDER BY ym`,
        [req.tenantId, id, since]
      ),
      pool.query(
        `SELECT DATE_FORMAT(${sqlCairoWall('date')}, '%Y-%m') ym, COUNT(*) total,
                SUM(type='CALL') calls
           FROM communications
          WHERE tenant_id=? AND staff_id=? AND date>=?
          GROUP BY ym ORDER BY ym`,
        [req.tenantId, id, since]
      ),
      // Today's counters — the two the owner asked for, plus context.
      // Compared as a half-open range rather than DATE(col)=?: wrapping the
      // column in DATE() would defeat every index these tables have on it
      // (idx_pay_staff_date, the new idx_comm_tenant_staff_date) and turn each
      // of these into a full scan.
      pool.query(
        `SELECT
           (SELECT COUNT(*) FROM communications
             WHERE tenant_id=? AND staff_id=? AND type='CALL' AND date>=? AND date<?) AS calls_today,
           (SELECT COUNT(*) FROM communications
             WHERE tenant_id=? AND staff_id=? AND date>=? AND date<?) AS touches_today,
           (SELECT COUNT(*) FROM payments
             WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND date>=? AND date<? AND ${repMoneySql('payments')}) AS bookings_today,
           (SELECT COALESCE(SUM(amount_egp),0) FROM payments
             WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND date>=? AND date<? AND ${repMoneySql('payments')}) AS revenue_today,
           (SELECT COUNT(*) FROM leads
             WHERE tenant_id=? AND assigned_sales_id=? AND deleted_at IS NULL AND created_at>=? AND created_at<?) AS leads_today`,
        [req.tenantId, id, todayStart, todayEnd, req.tenantId, id, todayStart, todayEnd,
          req.tenantId, id, today, tomorrow, req.tenantId, id, today, tomorrow,
          req.tenantId, id, todayStart, todayEnd]
      ),
      // Leaderboard over the current month — rank is computed across the whole
      // active team so "ترتيب نجاحه" is a real standing, not a self-comparison.
      pool.query(
        `SELECT s.id, s.name,
                COALESCE(p.revenue,0) revenue,
                COALESCE(p.bookings,0) bookings,
                COALESCE(c.calls,0) calls
           FROM staff s
           LEFT JOIN (SELECT staff_id, SUM(amount_egp) revenue, COUNT(*) bookings
                        FROM payments
                       WHERE tenant_id=? AND status='paid' AND deleted_at IS NULL
                         AND date>=DATE_FORMAT(${sqlCairoToday()},'%Y-%m-01') AND ${repMoneySql('payments')}
                       GROUP BY staff_id) p ON p.staff_id=s.id
           LEFT JOIN (SELECT staff_id, COUNT(*) calls
                        FROM communications
                       WHERE tenant_id=? AND type='CALL'
                         AND date>=DATE_FORMAT(${sqlCairoToday()},'%Y-%m-01')
                       GROUP BY staff_id) c ON c.staff_id=s.id
          WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL
          ORDER BY revenue DESC, bookings DESC, calls DESC, s.name`,
        [req.tenantId, req.tenantId, req.tenantId]
      ),
      // Career firsts / bests — the "نجاحات" record.
      pool.query(
        `SELECT
           (SELECT MIN(date) FROM payments
             WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS first_sale_at,
           (SELECT MAX(amount_egp) FROM payments
             WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS biggest_sale,
           (SELECT COUNT(*) FROM payments
             WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS lifetime_bookings,
           (SELECT COALESCE(SUM(amount_egp),0) FROM payments
             WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL AND ${repMoneySql('payments')}) AS lifetime_revenue,
           (SELECT COUNT(*) FROM communications
             WHERE tenant_id=? AND staff_id=? AND type='CALL') AS lifetime_calls,
           (SELECT COUNT(*) FROM leads
             WHERE tenant_id=? AND assigned_sales_id=? AND deleted_at IS NULL) AS lifetime_leads,
           (SELECT COUNT(*) FROM leads
             WHERE tenant_id=? AND assigned_sales_id=? AND deleted_at IS NULL
               AND status IN ${CONVERTED_SQL}) AS lifetime_converted`,
        [req.tenantId, id, req.tenantId, id, req.tenantId, id, req.tenantId, id,
          req.tenantId, id, req.tenantId, id, req.tenantId, id]
      ),
      pool.query(
        `SELECT
           SUM(status='todo') todo,
           SUM(status='in_progress') in_progress,
           SUM(status='done') done,
           SUM(status<>'done' AND status<>'cancelled' AND due_date IS NOT NULL AND due_date<${sqlCairoToday()}) overdue
           FROM tasks WHERE tenant_id=? AND assigned_to=?`,
        [req.tenantId, id]
      ),
    ]);

    // Stitch the three per-month aggregates onto one dense timeline so the
    // chart has a point for every month employed, including empty ones.
    const byMonth = new Map();
    for (const key of monthSpan(since)) {
      byMonth.set(key, { ym: key, revenue: 0, bookings: 0, leads: 0, converted: 0, calls: 0, touches: 0 });
    }
    const ensure = (key) => {
      if (!byMonth.has(key)) byMonth.set(key, { ym: key, revenue: 0, bookings: 0, leads: 0, converted: 0, calls: 0, touches: 0 });
      return byMonth.get(key);
    };
    for (const row of monthlyMoney) {
      const slot = ensure(row.ym);
      slot.revenue = Number(row.revenue || 0);
      slot.bookings = Number(row.bookings || 0);
    }
    for (const row of monthlyLeads) {
      const slot = ensure(row.ym);
      slot.leads = Number(row.leads || 0);
      slot.converted = Number(row.converted || 0);
    }
    for (const row of monthlyCalls) {
      const slot = ensure(row.ym);
      slot.calls = Number(row.calls || 0);
      slot.touches = Number(row.total || 0);
    }
    const timeline = [...byMonth.values()].sort((a, b) => a.ym.localeCompare(b.ym));

    const rankIndex = rankRows.findIndex(row => String(row.id) === String(id));
    const best = timeline.reduce(
      (acc, row) => (row.revenue > acc.revenue ? row : acc),
      { ym: null, revenue: 0 }
    );
    const record = firsts[0] || {};

    res.json({
      staff: {
        id: staff.id,
        name: staff.name,
        role: staff.role,
        joinedAt: staff.joined_at || staff.created_at,
        // The pay is the administration's and the HR manager's, and the employee's own (lib/branchHr.js seesHrPay).
        commissionRate: ownPayOrHr(req, staff.id) ? Number(staff.commission_rate || 0) : null,
        monthlyTarget: Number(staff.monthly_target || 0),
        monthlyTargetType: staff.monthly_target_type || 'egp',
        monthlyBonus: ownPayOrHr(req, staff.id) ? Number(staff.monthly_bonus || 0) : null,
      },
      today: {
        date: today,
        calls: Number(todayRow[0]?.calls_today || 0),
        touches: Number(todayRow[0]?.touches_today || 0),
        bookings: Number(todayRow[0]?.bookings_today || 0),
        revenue: Number(todayRow[0]?.revenue_today || 0),
        leads: Number(todayRow[0]?.leads_today || 0),
      },
      timeline,
      lifetime: {
        firstSaleAt: record.first_sale_at || null,
        biggestSale: Number(record.biggest_sale || 0),
        bookings: Number(record.lifetime_bookings || 0),
        revenue: Number(record.lifetime_revenue || 0),
        calls: Number(record.lifetime_calls || 0),
        leads: Number(record.lifetime_leads || 0),
        converted: Number(record.lifetime_converted || 0),
        bestMonth: best.ym ? { ym: best.ym, revenue: best.revenue } : null,
      },
      rank: {
        position: rankIndex >= 0 ? rankIndex + 1 : null,
        outOf: rankRows.length,
        board: rankRows.slice(0, 10).map((row, index) => ({
          position: index + 1,
          id: row.id,
          name: row.name,
          revenue: Number(row.revenue || 0),
          bookings: Number(row.bookings || 0),
          calls: Number(row.calls || 0),
        })),
      },
      tasks: {
        todo: Number(taskRow[0]?.todo || 0),
        inProgress: Number(taskRow[0]?.in_progress || 0),
        done: Number(taskRow[0]?.done || 0),
        overdue: Number(taskRow[0]?.overdue || 0),
      },
    });
  } catch (e) {
    logger.error('[hr/staff-profile]', e.message);
    hrError(res, e);
  }
});

/**
 * GET /api/admin/hr/staff/:id/report?period=today|yesterday|week|days15|month|months3
 * A period-scoped scorecard. Separate from /profile so switching the period
 * re-fetches only the numbers that change, not the whole tenure series.
 */
async function buildStaffReport(tenantId, id, key) {
  const { from, to, label } = periodRange(key);
  const [fromUtc, toUtc] = [cairoDayStartUtc(from), cairoDayStartUtc(to)];

  const [[money], [leadRow], [commRow], [taskRow], [payRows], [callRows]] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) bookings, COALESCE(SUM(amount_egp),0) revenue,
              COALESCE(MAX(amount_egp),0) biggest
         FROM payments
        WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL
          AND date>=? AND date<? AND ${repMoneySql('payments')}`,
      [tenantId, id, from, to]
    ),
    pool.query(
      `SELECT COUNT(*) leads, SUM(status IN ${CONVERTED_SQL}) converted,
              SUM(status='lost') lost, SUM(status='new') untouched
         FROM leads
        WHERE tenant_id=? AND assigned_sales_id=? AND deleted_at IS NULL
          AND created_at>=? AND created_at<?`,
      [tenantId, id, fromUtc, toUtc]
    ),
    pool.query(
      `SELECT COUNT(*) touches, SUM(type='CALL') calls, SUM(type='WHATSAPP') whatsapp,
              SUM(type='MEETING') meetings
         FROM communications
        WHERE tenant_id=? AND staff_id=? AND date>=? AND date<?`,
      [tenantId, id, fromUtc, toUtc]
    ),
    pool.query(
      `SELECT SUM(status='done') done,
              SUM(status<>'done' AND status<>'cancelled') open
         FROM tasks
        WHERE tenant_id=? AND assigned_to=? AND created_at>=? AND created_at<?`,
      [tenantId, id, fromUtc, toUtc]
    ),
    // Raw rows for the day-by-day breakdown, folded into days in JS below.
    // Kept as two flat sargable reads (both hit idx_pay_staff_date /
    // idx_comm_tenant_staff_date) rather than grouping by a date-truncating
    // function on the indexed column, which would defeat those indexes. For
    // one employee over at most 90 days the row count is trivial to fold.
    pool.query(
      `SELECT date, amount_egp FROM payments
        WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL
          AND date>=? AND date<? AND ${repMoneySql('payments')}`,
      [tenantId, id, from, to]
    ),
    pool.query(
      `SELECT ${sqlCairoWall('date')} AS date FROM communications
        WHERE tenant_id=? AND staff_id=? AND type='CALL' AND date>=? AND date<?`,
      [tenantId, id, fromUtc, toUtc]
    ),
  ]);

  // Dense day series across the window so the chart has no holes.
  const days = new Map();
  for (let t = new Date(`${from}T00:00:00.000Z`).getTime();
    t < new Date(`${to}T00:00:00.000Z`).getTime(); t += 86400000) {
    days.set(new Date(t).toISOString().slice(0, 10), { day: new Date(t).toISOString().slice(0, 10), bookings: 0, revenue: 0, calls: 0 });
  }
  const bump = (raw, apply) => {
    const dayKey = toIsoDate(raw);
    if (!dayKey) return;
    if (!days.has(dayKey)) days.set(dayKey, { day: dayKey, bookings: 0, revenue: 0, calls: 0 });
    apply(days.get(dayKey));
  };
  for (const row of payRows) {
    bump(row.date, slot => { slot.bookings += 1; slot.revenue += Number(row.amount_egp || 0); });
  }
  for (const row of callRows) bump(row.date, slot => { slot.calls += 1; });

  const leads = Number(leadRow[0]?.leads || 0);
  const converted = Number(leadRow[0]?.converted || 0);
  return {
    period: { key, label, from, to },
    revenue: Number(money[0]?.revenue || 0),
    bookings: Number(money[0]?.bookings || 0),
    biggestSale: Number(money[0]?.biggest || 0),
    leads,
    converted,
    lost: Number(leadRow[0]?.lost || 0),
    untouched: Number(leadRow[0]?.untouched || 0),
    conversionRate: leads > 0 ? Math.round((converted / leads) * 100) : 0,
    touches: Number(commRow[0]?.touches || 0),
    calls: Number(commRow[0]?.calls || 0),
    whatsapp: Number(commRow[0]?.whatsapp || 0),
    meetings: Number(commRow[0]?.meetings || 0),
    tasksDone: Number(taskRow[0]?.done || 0),
    tasksOpen: Number(taskRow[0]?.open || 0),
    daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}

router.get('/api/admin/hr/staff/:id/report', requireAuth, requireAdminOrStaff, requirePermissionOrSelf('view_hr'), async (req, res) => {
  try {
    const key = String(req.query.period || 'month');
    if (!PERIODS[key]) return res.status(400).json({ error: 'period غير مدعوم' });
    res.json(await buildStaffReport(req.tenantId, req.params.id, key));
  } catch (e) {
    logger.error('[hr/staff-report]', e.message);
    hrError(res, e);
  }
});

// ── Management ↔ employee thread ─────────────────────────────────────────────

router.get('/api/admin/hr/staff/:id/messages', requireAuth, requireAdminOrStaff, requirePermissionOrSelf('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, staff_id, author_staff_id, author_name, direction,
              broadcast_id, broadcast_label, body, read_at, created_at
         FROM staff_messages
        WHERE tenant_id=? AND staff_id=?
        ORDER BY created_at DESC LIMIT 300`,
      [req.tenantId, req.params.id]
    );
    rows.reverse();
    // Opening the thread as management marks the employee's messages read; the employee opening their own does not.
    if (String(req.staffRecord?.id || '') !== String(req.params.id)) pool.query(
      `UPDATE staff_messages SET read_at=NOW()
        WHERE tenant_id=? AND staff_id=? AND direction='from_staff' AND read_at IS NULL`,
      [req.tenantId, req.params.id]
    ).catch(() => {});
    res.json(rows);
  } catch (e) {
    logger.error('[hr/staff-messages/list]', e.message);
    hrError(res, e);
  }
});

/** One message from the management to one employee: their thread, their notification bell, and a line in the audit log. Returns { id } or { status, error }. */
async function sendMessageToStaff(req, staffId, rawBody) {
  const body = String(rawBody || '').trim();
  if (!body) return { status: 400, error: 'نص الرسالة مطلوب' };
  if (body.length > MAX_BODY) return { status: 400, error: 'الرسالة طويلة جدًا' };
  const [[staff]] = await pool.query('SELECT id, name FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [staffId, req.tenantId]);
  if (!staff) return { status: 404, error: 'Employee not found' };
  const id = uuidv4();
  await pool.query(
    `INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, body)
     VALUES (?,?,?,?,?, 'to_staff', ?)`,
    [id, req.tenantId, staff.id, req.staffRecord?.id || null, req.staffRecord?.name || req.user?.email || 'الإدارة', body]);
  // Surface it in the employee's normal notification bell too, so a message sent here doesn't depend on them opening their HR page to be noticed.
  await createNotification('info', 'رسالة من الإدارة', body.slice(0, 180), { staffMessageId: id }, req.tenantId, staff.id);
  await writeAuditEvent({ action: 'hr.staff.message_sent', entityType: 'staff', entityId: staff.id, metadata: { messageId: id }, req });
  return { id };
}

router.post('/api/admin/hr/staff/:id/messages', requireAuth, requireAdminOrStaff, requirePermission('message_staff'), async (req, res) => {
  try {
    const sent = await sendMessageToStaff(req, req.params.id, req.body?.body);
    if (sent.error) return res.status(sent.status).json({ error: sent.error });
    res.json({ ok: true, id: sent.id });
  } catch (e) {
    logger.error('[hr/staff-messages/send]', e.message);
    hrError(res, e);
  }
});

// «المنفذ» on the orders and payments screens (18 Nov 2026): the person behind a payment is a link to their page, a hover card with their month, and a note to them.
// Allowed for the administration (the owner, admin, the general manager), the accountants and customer service — everyone else sees the name as plain text and is refused here.
const EXECUTOR_VIEWER_ROLES = ['admin', 'manager', 'accountant', 'support'];
function requireExecutorViewer(req, res, next) {
  if (req.isSuperAdmin || EXECUTOR_VIEWER_ROLES.includes(String(req.staffRecord?.role || '').toLowerCase())) return next();
  return res.status(403).json({ error: 'غير مسموح' });
}

// GET /api/admin/staff/:id/executor-card — who they are and how their month stands against their own target.
router.get('/api/admin/staff/:id/executor-card', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'manage_financial', 'confirm_transfers'), requireExecutorViewer, async (req, res) => {
  try {
    const [[person]] = await pool.query(
      `SELECT s.id, s.name, s.role, s.phone, s.image, COALESCE(br.label, s.branch_id) AS branch
         FROM staff s LEFT JOIN branches br ON br.id = s.branch_id AND br.tenant_id = s.tenant_id
        WHERE s.id = ? AND s.tenant_id = ? AND s.deleted_at IS NULL LIMIT 1`, [req.params.id, req.tenantId]);
    if (!person) return res.status(404).json({ error: 'Employee not found' });
    const board = await buildStaffTargetBoard(req.tenantId, { onlyStaffId: person.id });
    const row = board.rows[0] || null;
    res.json({ id: person.id, name: person.name, role: String(person.role || '').toLowerCase(), phone: person.phone || null, image: person.image || null, branch: person.branch || null, month: board.month, figures: row });
  } catch (e) {
    logger.error('[staff/executor-card]', e.message);
    hrError(res, e);
  }
});

// POST /api/admin/staff/:id/order-message { body } — a note to the person behind an order or payment (the screen prefills the reference).
router.post('/api/admin/staff/:id/order-message', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'manage_financial', 'confirm_transfers'), requireExecutorViewer, async (req, res) => {
  try {
    const sent = await sendMessageToStaff(req, req.params.id, req.body?.body);
    if (sent.error) return res.status(sent.status).json({ error: sent.error });
    res.json({ ok: true, id: sent.id });
  } catch (e) {
    logger.error('[staff/order-message]', e.message);
    hrError(res, e);
  }
});

// ── Broadcasts: management → a whole team, a role, a branch, or a set ────────

const ROLE_LABEL_AR = {
  SALES: 'المبيعات', COLLECTION: 'التحصيل', SUPPORT: 'خدمة العملاء',
  ACCOUNTANT: 'الحسابات', HR: 'الموارد البشرية', MANAGER: 'المديرين',
  ADMIN: 'الإدارة', INSTRUCTOR: 'المحاضرين', TRAINER: 'المدربين',
  CONSULTANT: 'الاستشاريين', EXPERT: 'الخبراء', RECEPTION_DAQQI: 'ريسبشن الدقي',
  DAQQI_MANAGER: 'مديري الدقي', ONLINE_MANAGER: 'مديري الأونلاين',
  SALES_COLLECTION_MANAGER: 'مديري المبيعات والتحصيل', SALES_COLLECTION: 'سيلز وتحصيل', MARKETING_MANAGER: 'التسويق', OTHER: 'أخرى',
};

/**
 * Resolve a broadcast target into recipients + a human label. Every branch is
 * tenant-scoped and active-only, so a broadcast can never reach another
 * tenant's staff or a deactivated/deleted account.
 */
async function resolveAudience(req, body) {
  const target = String(body?.target || '').trim();
  if (target === 'all') {
    const [rows] = await pool.query(
      'SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL',
      [req.tenantId]
    );
    return { rows, label: 'كل الفريق' };
  }
  if (target === 'role') {
    const role = String(body?.role || '').trim().toUpperCase();
    if (!role) return { error: 'الدور مطلوب' };
    const [rows] = await pool.query(
      'SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND UPPER(role)=?',
      [req.tenantId, role]
    );
    return { rows, label: `فريق ${ROLE_LABEL_AR[role] || role}` };
  }
  if (target === 'branch') {
    const branchValue = String(body?.branchId || '').trim();
    if (!branchValue) return { error: 'الفرع مطلوب' };
    const [[branch]] = await pool.query(
      `SELECT id, label FROM branches
        WHERE tenant_id=? AND is_active=1 AND (id=? OR branch_key=? OR slug=?) LIMIT 1`,
      [req.tenantId, branchValue, branchValue, branchValue]
    );
    if (!branch) return { error: 'الفرع غير موجود' };
    const [rows] = await pool.query(
      'SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND branch_id=?',
      [req.tenantId, branch.id]
    );
    return { rows, label: `فرع ${branch.label}` };
  }
  if (target === 'staff') {
    const ids = Array.isArray(body?.staffIds) ? body.staffIds.filter(Boolean).slice(0, 200) : [];
    if (ids.length === 0) return { error: 'اختر موظفًا واحدًا على الأقل' };
    const [rows] = await pool.query(
      `SELECT id, name FROM staff
        WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL
          AND id IN (${ids.map(() => '?').join(',')})`,
      [req.tenantId, ...ids]
    );
    return { rows, label: rows.length === 1 ? `${rows[0].name}` : `${rows.length} موظفين محددين` };
  }
  return { error: 'نوع الإرسال غير مدعوم' };
}

// «في نظام المراسله محتاج كل فريق يقدر يبعت للفريق التاني … للدقي فقط او خدمه
// العملاء فقط او فريق الاونلاين فقط او الادارة فقط او لمدير محدد او للفريق كله»
// (8 Oct 2026). The teams an employee can write to, by the roles that make them
// up — and, for a branch, everyone placed at it.
const MESSAGE_TEAMS = {
  sales: { label: 'فريق المبيعات', roles: ['SALES', 'SALES_MANAGER', 'SALES_COLLECTION_MANAGER', 'SALES_COLLECTION'] },
  online: { label: 'فريق الأونلاين والتحصيل', roles: ['COLLECTION', 'SALES_COLLECTION', 'ONLINE_MANAGER'] },
  support: { label: 'خدمة العملاء', roles: ['SUPPORT'] },
  daqqi: { label: 'فريق الدقي', roles: ['DAQQI_MANAGER', 'RECEPTION_DAQQI'], branchId: 'branch-daqqi' },
  tagamoa: { label: 'فريق التجمع', roles: ['TAGAMOA_MANAGER', 'RECEPTION_TAGAMOA'], branchId: 'branch-tagamoa' },
};
const MANAGER_ROLES = ['ADMIN', 'MANAGER', 'HR', 'ONLINE_MANAGER', 'DAQQI_MANAGER', 'TAGAMOA_MANAGER', 'SALES_MANAGER', 'SALES_COLLECTION_MANAGER'];

/** Who an employee's message goes to, other than management's own inbox. */
async function resolvePeerAudience(req, me, scope) {
  if (scope === 'team') {
    const [[myRole]] = await pool.query('SELECT UPPER(role) role FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [me.id, req.tenantId]);
    const role = myRole?.role || '';
    const [rows] = await pool.query(`SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND UPPER(role)=? AND id<>?`, [req.tenantId, role, me.id]);
    return { rows, label: `فريق ${ROLE_LABEL_AR[role] || role}` };
  }
  if (scope === 'all') {
    const [rows] = await pool.query(`SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND id<>?`, [req.tenantId, me.id]);
    return { rows, label: 'الفريق كله' };
  }
  if (scope.startsWith('team:')) {
    const team = MESSAGE_TEAMS[scope.slice(5)];
    if (!team) return { error: 'الفريق ده مش موجود' };
    const [rows] = await pool.query(
      `SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND id<>?
          AND (UPPER(role) IN (?)${team.branchId ? ' OR branch_id=?' : ''})`,
      [req.tenantId, me.id, team.roles, ...(team.branchId ? [team.branchId] : [])]);
    return { rows, label: team.label };
  }
  if (scope.startsWith('manager:')) {
    const [rows] = await pool.query(
      `SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND id=? AND id<>? AND UPPER(role) IN (?) LIMIT 1`,
      [req.tenantId, scope.slice(8), me.id, MANAGER_ROLES]);
    if (!rows.length) return { error: 'المدير ده مش موجود' };
    return { rows, label: `رسالة خاصة لـ ${rows[0].name}`, privateTo: rows[0].name };
  }
  if (scope.startsWith('reply:')) {
    // Only to someone who wrote to me: the message must be in my own thread.
    const [[message]] = await pool.query(
      `SELECT author_staff_id FROM staff_messages
        WHERE id=? AND tenant_id=? AND staff_id=? AND author_staff_id IS NOT NULL AND author_staff_id<>? LIMIT 1`,
      [scope.slice(6), req.tenantId, me.id, me.id]);
    if (!message) return { error: 'الرسالة دي مش عندك' };
    const [rows] = await pool.query(`SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND id=? LIMIT 1`, [req.tenantId, message.author_staff_id]);
    if (!rows.length) return { error: 'صاحب الرسالة مبقاش في الفريق' };
    return { rows, label: `رد لـ ${rows[0].name}`, privateTo: rows[0].name };
  }
  return { error: 'نوع الإرسال غير مدعوم' };
}

/** Fan a body out to an audience as one thread row + one notification each. */
async function fanOut({ req, audience, label, body, direction, authorId, authorName, notifTitle }) {
  const broadcastId = uuidv4();
  const rows = audience.map(person => [
    uuidv4(), req.tenantId, person.id, authorId || null, authorName,
    direction, broadcastId, label, body,
  ]);
  await pool.query(
    `INSERT INTO staff_messages
       (id, tenant_id, staff_id, author_staff_id, author_name, direction, broadcast_id, broadcast_label, body)
     VALUES ${rows.map(() => '(?,?,?,?,?,?,?,?,?)').join(',')}`,
    rows.flat()
  );
  // Notifications are best-effort and must not fail the send.
  await Promise.all(audience.map(person => createNotification(
    'info', notifTitle, body.slice(0, 180),
    { broadcastId, broadcastLabel: label }, req.tenantId, person.id
  ).catch(() => {})));
  return broadcastId;
}

router.post('/api/admin/hr/staff/broadcast', requireAuth, requireAdminOrStaff, requirePermission('message_staff'), async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'نص الرسالة مطلوب' });
    if (body.length > MAX_BODY) return res.status(400).json({ error: 'الرسالة طويلة جدًا' });
    const audience = await resolveAudience(req, req.body);
    if (audience.error) return res.status(400).json({ error: audience.error });
    if (!audience.rows.length) return res.status(400).json({ error: 'لا يوجد موظفون مطابقون لهذا الاختيار' });

    const broadcastId = await fanOut({
      req, audience: audience.rows, label: audience.label, body,
      direction: 'to_staff',
      authorId: req.staffRecord?.id || null,
      authorName: signerName(req),
      notifTitle: 'رسالة من الإدارة',
    });
    await writeAuditEvent({
      action: 'hr.staff.broadcast_sent', entityType: 'staff_broadcast', entityId: broadcastId,
      metadata: { label: audience.label, recipients: audience.rows.length }, req,
    });
    res.json({ ok: true, broadcastId, label: audience.label, recipients: audience.rows.length });
  } catch (e) {
    logger.error('[hr/staff-broadcast]', e.message);
    hrError(res, e);
  }
});

/** Audience options for the composer — roles/branches that actually have staff. */
router.get('/api/admin/hr/staff/broadcast-audiences', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [[roles], [branches], [[total]]] = await Promise.all([
      pool.query(
        `SELECT UPPER(role) role, COUNT(*) count FROM staff
          WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL
          GROUP BY UPPER(role) ORDER BY count DESC`,
        [req.tenantId]
      ),
      pool.query(
        `SELECT b.id, b.label, COUNT(s.id) count
           FROM branches b
           LEFT JOIN staff s ON s.branch_id=b.id AND s.tenant_id=b.tenant_id
                            AND s.is_active=1 AND s.deleted_at IS NULL
          WHERE b.tenant_id=? AND b.is_active=1
          GROUP BY b.id, b.label HAVING count>0 ORDER BY count DESC`,
        [req.tenantId]
      ),
      pool.query(
        'SELECT COUNT(*) total FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL',
        [req.tenantId]
      ),
    ]);
    res.json({
      total: Number(total?.total || 0),
      // A staff row with a blank role still has to be reachable, so it is kept
      // and given a readable label rather than rendering as an empty option.
      roles: roles.map(r => ({
        role: r.role,
        label: ROLE_LABEL_AR[r.role] || r.role || 'بدون دور محدد',
        count: Number(r.count),
      })),
      branches: branches.map(b => ({ id: b.id, label: b.label, count: Number(b.count) })),
    });
  } catch (e) {
    logger.error('[hr/broadcast-audiences]', e.message);
    hrError(res, e);
  }
});

// ── Employee side: read + reply on their own thread ──────────────────────────
// Deliberately keyed off the caller's own resolved staff row rather than an id
// in the URL, so an employee can only ever read or post to their own thread.

router.get('/api/staff/me/messages', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const [rows] = await pool.query(
      `SELECT id, author_name, direction, broadcast_id, broadcast_label,
              body, read_at, created_at, payment_id, inquiry_kind
         FROM staff_messages
        WHERE tenant_id=? AND staff_id=?
        ORDER BY created_at DESC LIMIT 300`,
      [req.tenantId, me.id]
    );
    rows.reverse();
    // Whatever the bell counts is read once opened — a message from another team
    // (peer_broadcast) stayed unread and was announced again every 15 seconds.
    pool.query(
      `UPDATE staff_messages SET read_at=NOW()
        WHERE tenant_id=? AND staff_id=? AND direction<>'from_staff' AND read_at IS NULL`,
      [req.tenantId, me.id]
    ).catch(() => {});
    res.json(rows);
  } catch (e) {
    logger.error('[staff/me/messages/list]', e.message);
    hrError(res, e);
  }
});

router.post('/api/staff/me/messages', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'نص الرسالة مطلوب' });
    if (body.length > MAX_BODY) return res.status(400).json({ error: 'الرسالة طويلة جدًا' });
    // 'management' (the default, and the original behaviour) writes on my own
    // thread, which management reads in its inbox. Any other scope — my team,
    // another team, everyone, one manager, a reply — reaches those people's
    // threads (resolvePeerAudience).
    const scope = String(req.body?.scope || 'management');

    // An answer to an inquiry about a payment (4 Dec 2026, the owner: «لازم يظهر الرد … علي نفس التحويل»): it names the payment and the message it answers,
    // so the payment's thread shows it; it reaches whoever asked — a colleague's thread, or management's inbox when the owner asked (no staff row behind it).
    if (scope.startsWith('reply:')) {
      const [[asked]] = await pool.query(
        `SELECT id, author_staff_id, author_name, author_user, broadcast_id, payment_id FROM staff_messages
          WHERE id=? AND tenant_id=? AND staff_id=? AND payment_id IS NOT NULL LIMIT 1`, [scope.slice(6), req.tenantId, me.id]);
      if (asked && (!asked.author_staff_id || asked.author_staff_id !== me.id)) {
        const label = `رد على استفسار الدفعة — ${me.name || ''}`;
        const own = uuidv4();
        await pool.query(
          `INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, broadcast_id, broadcast_label, body, payment_id, reply_to_id)
           VALUES (?,?,?,?,?, 'from_staff', ?,?,?,?,?)`,
          [own, req.tenantId, me.id, me.id, me.name || '', asked.broadcast_id, label, body, asked.payment_id, asked.id]);
        if (asked.author_staff_id) {
          await pool.query(
            `INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, broadcast_id, broadcast_label, body, payment_id, reply_to_id)
             VALUES (?,?,?,?,?, 'peer_broadcast', ?,?,?,?,?)`,
            [uuidv4(), req.tenantId, asked.author_staff_id, me.id, me.name || '', asked.broadcast_id, label, body, asked.payment_id, asked.id]);
        }
        await createNotification('payment', `رد على استفسار دفعة من ${me.name || 'موظف'}`, body.slice(0, 180),
          { paymentId: asked.payment_id, staffMessageId: own, tab: 'orders' }, req.tenantId, asked.author_staff_id || undefined).catch(() => {});
        return res.json({ ok: true, id: own, label: `رد لـ ${asked.author_name || 'الإدارة'}` });
      }
    }

    if (scope !== 'management') {
      const audience = await resolvePeerAudience(req, me, scope);
      if (audience.error) return res.status(400).json({ error: audience.error });
      const { rows: teammates, label, privateTo } = audience;
      if (!teammates.length) return res.status(400).json({ error: 'مفيش حد في الفريق ده دلوقتي' });
      // The sender's own copy is 'from_staff' (they authored it, and it shows on
      // their thread as outgoing); the others get 'peer_broadcast' so their view
      // attributes it to a colleague rather than to management.
      const broadcastId = await fanOut({
        req, audience: teammates, label, body,
        direction: 'peer_broadcast', authorId: me.id, authorName: me.name || '',
        notifTitle: privateTo ? `رسالة من ${me.name || 'زميل'}` : `رسالة جماعية من ${me.name || 'زميل'} · ${label}`,
      });
      await pool.query(
        `INSERT INTO staff_messages
           (id, tenant_id, staff_id, author_staff_id, author_name, direction, broadcast_id, broadcast_label, body)
         VALUES (?,?,?,?,?, 'from_staff', ?,?,?)`,
        [uuidv4(), req.tenantId, me.id, me.id, me.name || '', broadcastId, label, body]
      );
      // Management still gets visibility on team chatter; a private message or
      // a reply is between the two of them (it stays in management's inbox).
      if (!privateTo) {
        await createNotification(
          'hr', 'رسالة جماعية من موظف', `${me.name || ''} → ${label}: ${body.slice(0, 140)}`,
          { broadcastId, staffId: me.id }, req.tenantId
        ).catch(() => {});
      }
      return res.json({ ok: true, broadcastId, label, recipients: teammates.length });
    }

    const id = uuidv4();
    await pool.query(
      `INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, body)
       VALUES (?,?,?,?,?, 'from_staff', ?)`,
      [id, req.tenantId, me.id, me.id, me.name || '', body]
    );
    // Reaches HR/managers through the shared (recipient-less) notification feed.
    await createNotification(
      'hr', 'رسالة من موظف', `${me.name || ''}: ${body.slice(0, 160)}`,
      { staffMessageId: id, staffId: me.id }, req.tenantId
    );
    res.json({ ok: true, id });
  } catch (e) {
    logger.error('[staff/me/messages/send]', e.message);
    hrError(res, e);
  }
});

// ── Bell-style inbox: unread counts + a flat recent feed ─────────────────────
// The thread endpoints above are per-employee. These two back the messages icon
// in the header, which has to answer "is there anything new" without loading a
// thread first.

// GET /api/staff/me/messages/targets — the composer's choices: management, my
// team, each other team that has someone in it, everyone, and each manager.
router.get('/api/staff/me/messages/targets', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const [staff] = await pool.query(`SELECT id, name, UPPER(role) role, branch_id FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL`, [req.tenantId]);
    const others = staff.filter(person => person.id !== me.id);
    // My own team is «فريقي»; «فريق تاني» lists the rest.
    const myRole = staff.find(person => person.id === me.id)?.role || '';
    const teams = Object.entries(MESSAGE_TEAMS)
      .filter(([, team]) => !team.roles.includes(myRole))
      .map(([key, team]) => ({
        scope: `team:${key}`, label: team.label,
        count: others.filter(person => team.roles.includes(person.role) || (team.branchId && person.branch_id === team.branchId)).length,
      }))
      .filter(team => team.count > 0);
    const managers = others
      .filter(person => MANAGER_ROLES.includes(person.role))
      .map(person => ({ scope: `manager:${person.id}`, label: person.name, role: ROLE_LABEL_AR[person.role] || person.role }));
    res.json({ teams, managers, everyone: others.length });
  } catch (e) {
    logger.error('[staff/me/messages/targets]', e.message);
    hrError(res, e);
  }
});

router.get('/api/staff/me/messages/unread-count', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.json({ unread: 0 });
    const [[[row]], [[latest]]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) n FROM staff_messages
          WHERE tenant_id=? AND staff_id=? AND direction<>'from_staff' AND read_at IS NULL`,
        [req.tenantId, me.id]
      ),
      // The newest one, so the bell can say who wrote the moment it arrives.
      pool.query(
        `SELECT id, author_name, broadcast_label, LEFT(body, 120) body FROM staff_messages
          WHERE tenant_id=? AND staff_id=? AND direction<>'from_staff' AND read_at IS NULL
          ORDER BY created_at DESC LIMIT 1`,
        [req.tenantId, me.id]
      ),
    ]);
    res.json({ unread: Number(row?.n || 0), latest: latest || null });
  } catch (e) {
    logger.error('[staff/me/messages/unread]', e.message);
    res.json({ unread: 0 });
  }
});

router.get('/api/admin/hr/staff-messages/inbox', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    // ?countOnly=1: the bell's count, asked every 15 s — it downloaded the 60 latest messages each time to read one number (6 Dec 2026 review, P15).
    const countOnly = req.query.countOnly === '1';
    const [rows] = countOnly ? [[]] : await pool.query(
      `SELECT m.id, m.staff_id, m.author_name, m.body, m.read_at, m.created_at, m.broadcast_label,
              s.name staff_name, s.role
         FROM staff_messages m
         LEFT JOIN staff s ON s.id = m.staff_id AND s.tenant_id = m.tenant_id
        WHERE m.tenant_id=? AND m.direction='from_staff'
        ORDER BY m.created_at DESC LIMIT 60`,
      [req.tenantId]
    );
    const [[unread]] = await pool.query(
      `SELECT COUNT(*) n FROM staff_messages
        WHERE tenant_id=? AND direction='from_staff' AND read_at IS NULL`,
      [req.tenantId]
    );
    res.json(countOnly ? { unread: Number(unread?.n || 0) } : { unread: Number(unread?.n || 0), messages: rows });
  } catch (e) {
    logger.error('[hr/staff-messages/inbox]', e.message);
    hrError(res, e);
  }
});

router.post('/api/admin/hr/staff-messages/mark-read', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    await pool.query(
      `UPDATE staff_messages SET read_at=NOW()
        WHERE tenant_id=? AND direction='from_staff' AND read_at IS NULL`,
      [req.tenantId]
    );
    res.json({ ok: true });
  } catch (e) {
    logger.error('[hr/staff-messages/mark-read]', e.message);
    hrError(res, e);
  }
});

// ── Employee side: their own scorecard, targets and resignation ──────────────
// Same rule as the thread above: the staff row is resolved from the caller, so
// there is no id to tamper with and no permission to grant. An employee seeing
// their own numbers needs no HR permission — requiring `view_hr` here would
// have meant granting reps read access to the whole HR module.

router.get('/api/staff/me/report', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const key = String(req.query.period || 'month');
    if (!PERIODS[key]) return res.status(400).json({ error: 'period غير مدعوم' });
    res.json(await buildStaffReport(req.tenantId, me.id, key));
  } catch (e) {
    logger.error('[staff/me/report]', e.message);
    hrError(res, e);
  }
});

/**
 * The last 12 months of target vs. actual. The employee asked "what was my
 * target last month and did I hit it" — a single current-month number cannot
 * answer that, so the series is returned whole and the UI picks the window.
 */
router.get('/api/staff/me/targets', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const months = [];
    const now = new Date();
    for (let i = 0; i < 12; i += 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      months.push(d.toISOString().slice(0, 7));
    }
    const oldest = `${months[months.length - 1]}-01`;
    const [[targets], [actuals]] = await Promise.all([
      pool.query(
        `SELECT period, revenue_target revenueTarget, leads_target leadsTarget
           FROM sales_targets WHERE tenant_id=? AND staff_id=? AND period>=?`,
        [req.tenantId, me.id, months[months.length - 1]]
      ),
      // Half-open range on the indexed date column — no DATE_FORMAT in the
      // WHERE clause, so idx_pay_staff_date still applies. Bucketing by month
      // happens on the (small) result set.
      pool.query(
        `SELECT date, amount_egp FROM payments
          WHERE tenant_id=? AND staff_id=? AND status='paid' AND deleted_at IS NULL
            AND date>=? AND ${repMoneySql('payments')}`,
        [req.tenantId, me.id, oldest]
      ),
    ]);
    const targetBy = new Map(targets.map(t => [t.period, t]));
    const actualBy = new Map();
    for (const row of actuals) {
      const iso = toIsoDate(row.date);
      if (!iso) continue;
      const period = iso.slice(0, 7);
      actualBy.set(period, (actualBy.get(period) || 0) + Number(row.amount_egp || 0));
    }
    res.json(months.map(period => {
      const target = Number(targetBy.get(period)?.revenueTarget || 0);
      const actual = actualBy.get(period) || 0;
      return {
        period,
        revenueTarget: target,
        leadsTarget: Number(targetBy.get(period)?.leadsTarget || 0),
        actualRevenue: actual,
        achievedPct: target > 0 ? Math.round((actual / target) * 100) : null,
      };
    }));
  } catch (e) {
    logger.error('[staff/me/targets]', e.message);
    hrError(res, e);
  }
});

/**
 * The employee's HR file as an HR officer would look at it: the pay trajectory
 * (is it going up, and by how much), the documents on file, and — the part a
 * self-service portal usually omits — what is *missing*, so the employee can
 * chase it instead of discovering the gap when payroll or a contract renewal
 * hits.
 */
router.get('/api/staff/me/hr-file', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });

    const [[profileRows], [payrollRows], [docRows], [structureRows]] = await Promise.all([
      pool.query(
        `SELECT s.id, s.name, s.email, s.phone, s.role, s.image, s.employment_type,
                s.joined_at, s.hire_date, s.commission_rate, s.bonus_scheme, s.branch_id,
                d.name department_name
           FROM staff s
           LEFT JOIN hr_departments d ON d.id=s.department_id AND d.tenant_id=s.tenant_id
          WHERE s.tenant_id=? AND s.id=? AND s.deleted_at IS NULL LIMIT 1`,
        [req.tenantId, me.id]
      ),
      pool.query(
        `SELECT pr.year, pr.month, pi.net_salary, pi.base_salary, pi.total_allowances,
                pi.commission, pi.bonus,
                (COALESCE(pi.late_deductions,0)+COALESCE(pi.absence_deductions,0)
                 +COALESCE(pi.advance_deductions,0)) deductions
           FROM payroll_items pi
           JOIN payroll_runs pr ON pr.id=pi.payroll_run_id AND pr.tenant_id=pi.tenant_id
          WHERE pi.tenant_id=? AND pi.staff_id=? AND pr.status IN ('APPROVED','PAID')
          ORDER BY pr.year DESC, pr.month DESC LIMIT 18`,
        [req.tenantId, me.id]
      ),
      pool.query(
        `SELECT id, title, category, file_name, expiry_date, created_at
           FROM employee_documents
          WHERE staff_id=? AND tenant_id=? AND deleted_at IS NULL
          ORDER BY created_at DESC LIMIT 50`,
        [me.id, req.tenantId]
      ),
      pool.query(
        `SELECT base_salary, housing_allowance, transport_allowance, effective_from, status
           FROM salary_structures
          WHERE tenant_id=? AND staff_id=? ORDER BY effective_from DESC LIMIT 10`,
        [req.tenantId, me.id]
      ),
    ]);

    const profile = profileRows[0] || null;
    // Oldest-first so a chart reads left→right in time order.
    const payroll = payrollRows.slice().reverse().map(r => ({
      period: `${r.year}-${String(r.month).padStart(2, '0')}`,
      net: Number(r.net_salary || 0),
      base: Number(r.base_salary || 0),
      allowances: Number(r.total_allowances || 0),
      commission: Number(r.commission || 0),
      bonus: Number(r.bonus || 0),
      deductions: Number(r.deductions || 0),
    }));

    // Trend over the payslips we actually have — first vs last, not a guess.
    let trend = null;
    if (payroll.length >= 2) {
      const first = payroll[0].net;
      const last = payroll[payroll.length - 1].net;
      trend = {
        direction: last > first ? 'up' : last < first ? 'down' : 'flat',
        changePct: first > 0 ? Math.round(((last - first) / first) * 100) : null,
        from: payroll[0].period, to: payroll[payroll.length - 1].period,
        fromNet: first, toNet: last,
      };
    }

    const REQUIRED_DOCS = [
      { category: 'contract', label: 'عقد العمل' },
      { category: 'id', label: 'صورة البطاقة' },
      { category: 'certificate', label: 'المؤهل الدراسي' },
    ];
    const have = new Set(docRows.map(d => d.category));
    const today = cairoToday();

    const gaps = [];
    for (const doc of REQUIRED_DOCS) {
      if (!have.has(doc.category)) gaps.push({ kind: 'document', label: doc.label, severity: 'high' });
    }
    for (const doc of await expiringDocuments(pool, { tenantId: req.tenantId, staffId: me.id, today })) {
      gaps.push({ kind: 'expired', label: `${doc.title} — ${doc.expired ? 'منتهي في' : 'هينتهي في'} ${doc.expiry_date}`, severity: doc.expired ? 'high' : 'medium' });
    }
    if (!profile?.phone) gaps.push({ kind: 'field', label: 'رقم الهاتف', severity: 'medium' });
    if (!profile?.email) gaps.push({ kind: 'field', label: 'البريد الإلكتروني', severity: 'medium' });
    if (!profile?.image) gaps.push({ kind: 'field', label: 'الصورة الشخصية', severity: 'low' });
    if (!profile?.department_name) gaps.push({ kind: 'field', label: 'القسم', severity: 'low' });
    if (!profile?.joined_at && !profile?.hire_date) gaps.push({ kind: 'field', label: 'تاريخ التعيين', severity: 'medium' });
    if (!structureRows.some(s => s.status === 'APPROVED')) {
      gaps.push({ kind: 'salary', label: 'هيكل راتب معتمد', severity: 'high' });
    }

    // Completeness over a fixed denominator so the number means the same thing
    // for everyone: 3 required documents + 5 profile fields + a salary structure.
    const CHECKS = REQUIRED_DOCS.length + 5 + 1;
    const completeness = Math.max(0, Math.round(((CHECKS - gaps.length) / CHECKS) * 100));

    res.json({
      profile,
      payroll,
      trend,
      documents: docRows.map(d => ({ ...d, expiry_date: toIsoDate(d.expiry_date) })),
      salaryStructures: structureRows.map(s => ({ ...s, effective_from: toIsoDate(s.effective_from) })),
      gaps,
      completeness,
    });
  } catch (e) {
    logger.error('[staff/me/hr-file]', e.message);
    hrError(res, e);
  }
});

router.get('/api/staff/me/resignation', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const [rows] = await pool.query(
      `SELECT id, last_working_day, reason_note, status, hr_note, created_at, decided_at
         FROM staff_resignations
        WHERE tenant_id=? AND staff_id=? ORDER BY created_at DESC LIMIT 20`,
      [req.tenantId, me.id]
    );
    res.json(rows);
  } catch (e) {
    logger.error('[staff/me/resignation/list]', e.message);
    hrError(res, e);
  }
});

/**
 * A resignation *request*, not an offboarding. staff_offboarding deliberately
 * refuses to let an employee start their own exit process — that stays HR's
 * call. This is the notice that reaches HR so they can start it.
 */
router.post('/api/staff/me/resignation', requireAuth, async (req, res) => {
  try {
    const me = await _resolveStaffByUser(req);
    if (!me) return res.status(404).json({ error: 'Staff record not found' });
    const note = String(req.body?.reasonNote || '').trim();
    const lastDay = String(req.body?.lastWorkingDay || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay)) return res.status(400).json({ error: 'آخر يوم عمل مطلوب' });
    if (note.length > MAX_BODY) return res.status(400).json({ error: 'النص طويل جدًا' });
    const [[pending]] = await pool.query(
      `SELECT id FROM staff_resignations
        WHERE tenant_id=? AND staff_id=? AND status='pending' LIMIT 1`,
      [req.tenantId, me.id]
    );
    if (pending) return res.status(409).json({ error: 'لديك طلب استقالة قيد المراجعة بالفعل' });
    const id = uuidv4();
    await pool.query(
      `INSERT INTO staff_resignations
         (id, tenant_id, staff_id, staff_name, last_working_day, reason_note)
       VALUES (?,?,?,?,?,?)`,
      [id, req.tenantId, me.id, me.name || '', lastDay, note || null]
    );
    await createNotification(
      'hr', 'طلب استقالة', `${me.name || ''} — آخر يوم عمل ${lastDay}`,
      { resignationId: id, staffId: me.id }, req.tenantId
    ).catch(() => {});
    res.json({ ok: true, id });
  } catch (e) {
    logger.error('[staff/me/resignation/create]', e.message);
    hrError(res, e);
  }
});

// ── HR side: see and decide on resignation requests ──────────────────────────

router.get('/api/admin/hr/resignations', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT r.id, r.staff_id, r.staff_name, r.last_working_day, r.reason_note,
              r.status, r.hr_note, r.created_at, r.decided_at, s.role
         FROM staff_resignations r
         LEFT JOIN staff s ON s.id = r.staff_id AND s.tenant_id = r.tenant_id
        WHERE r.tenant_id=? ORDER BY r.created_at DESC LIMIT 200`,
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) {
    logger.error('[hr/resignations/list]', e.message);
    hrError(res, e);
  }
});

router.put('/api/admin/hr/resignations/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_offboarding'), async (req, res) => {
  try {
    const status = String(req.body?.status || '');
    if (!['accepted', 'declined', 'withdrawn'].includes(status)) {
      return res.status(400).json({ error: 'status غير مدعوم' });
    }
    const [result] = await pool.query(
      `UPDATE staff_resignations SET status=?, hr_note=?, decided_by=?, decided_at=NOW()
        WHERE id=? AND tenant_id=? AND status='pending'`,
      [status, String(req.body?.hrNote || '').slice(0, MAX_BODY) || null,
        req.staffRecord?.id || null, req.params.id, req.tenantId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'الطلب غير موجود أو تم البت فيه' });
    const [[decided]] = await pool.query('SELECT staff_id FROM staff_resignations WHERE id=? AND tenant_id=? LIMIT 1', [req.params.id, req.tenantId]);
    createNotification('hr', { accepted: 'اتوافق على طلب استقالتك', declined: 'طلب استقالتك اترفض', withdrawn: 'طلب استقالتك اتسحب' }[status],
      String(req.body?.hrNote || '').slice(0, 300), { resignationId: req.params.id, tab: 'staff_home' }, req.tenantId, decided?.staff_id).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    logger.error('[hr/resignations/decide]', e.message);
    hrError(res, e);
  }
});

// GET /api/admin/hr/staff/:id/activity — the staff page's «الأداء / التواصل / الحجوزات» figures over every lead and client the
// employee holds. The page counted them out of «the 500 newest» leads and clients the browser had downloaded (18 Nov 2026), so a rep
// whose leads were older read zeros, and opening a profile downloaded 2 MB.
router.get('/api/admin/hr/staff/:id/activity', requireAuth, requireAdminOrStaff, requirePermissionOrSelf('view_staff_activity'), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const [[staff]] = await pool.query('SELECT id, name, commission_rate FROM staff WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL', [tenantId, req.params.id]);
    if (!staff) return res.status(404).json({ error: 'الموظف مش موجود' });
    const today = cairoToday();
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const at = day => cairoDayStartUtc(day);
    const b = { today: at(today), yesterday: at(addDaysToDateOnly(today, -1)), week: at(addDaysToDateOnly(today, -weekday)), month: at(`${today.slice(0, 7)}-01`), tomorrow: at(addDaysToDateOnly(today, 1)) };
    const mine = '(l.assigned_sales_id = ? OR (l.assigned_sales_id IS NULL AND l.assigned_sales_name = ?))';
    const periods = col => `SUM(${col} >= ? AND ${col} < ?) AS today, SUM(${col} >= ? AND ${col} < ?) AS yesterday, SUM(${col} >= ?) AS week, SUM(${col} >= ?) AS month`;
    const windowParams = [b.today, b.tomorrow, b.yesterday, b.today, b.week, b.month];
    const money = "COALESCE(p.amount_egp, CASE WHEN p.currency = 'EGP' THEN p.amount ELSE 0 END)";
    const moneyWindow = `SUM(CASE WHEN p.date >= ? AND p.date < ? THEN ${money} ELSE 0 END) AS today, SUM(CASE WHEN p.date >= ? AND p.date < ? THEN ${money} ELSE 0 END) AS yesterday,
      SUM(CASE WHEN p.date >= ? THEN ${money} ELSE 0 END) AS week, SUM(CASE WHEN p.date >= ? THEN ${money} ELSE 0 END) AS month, SUM(${money}) AS total, COUNT(*) AS n`;
    // The employee's sales as their profile, their targets and the boards count them (lib/repRevenue.js): the money on them, certificates and books apart.
    const paid = `p.deleted_at IS NULL AND p.status = 'paid' AND ${repMoneySql('p')}`;
    const [[leads], [comms], [commList], [pay], [payList]] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS total, ${periods('l.created_at')}, SUM(l.status IN ${CONVERTED_SQL}) AS converted,
                        SUM(l.status IN ${CONVERTED_SQL} AND l.created_at >= ?) AS convertedMonth, SUM(l.status = 'lost') AS lost, SUM(l.status = 'new') AS pending,
                        SUM(l.status = 'contacted') AS contacted, SUM(l.status = 'no_answer') AS noAnswer, SUM(l.status = 'not_interested') AS notInterested,
                        SUM(l.status = 'interested') AS interested
                   FROM leads l WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND ${mine}`, [...windowParams, b.month, tenantId, staff.id, staff.name]),
      pool.query(`SELECT COUNT(*) AS total, ${periods('c.date')} FROM communications c JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id
                   WHERE c.tenant_id = ? AND ${mine}`, [...windowParams, tenantId, staff.id, staff.name]),
      pool.query(`SELECT c.id, c.type, c.date, c.notes, c.outcome, l.id AS leadId, l.name AS leadName, l.phone AS leadPhone
                   FROM communications c JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id
                   WHERE c.tenant_id = ? AND ${mine} ORDER BY c.date DESC LIMIT 100`, [tenantId, staff.id, staff.name]),
      pool.query(`SELECT ${moneyWindow} FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
                   WHERE p.tenant_id = ? AND ${paid} AND p.staff_id = ?`, [...windowParams, tenantId, staff.id]),
      pool.query(`SELECT p.id, p.amount, p.currency, p.date AS at, p.note, p.payment_type AS paymentType, s.name AS subName, s.id AS subId, s.client_code AS subCode
                   FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
                   WHERE p.tenant_id = ? AND ${paid} AND p.staff_id = ? ORDER BY p.date DESC LIMIT 100`, [tenantId, staff.id]),
    ]);
    const n = v => Number(v) || 0;
    const L = leads[0]; const C = comms[0]; const P = pay[0];
    const revTotal = Math.round(n(P.total));
    const rate = n(staff.commission_rate);
    // Fourteen days of calls and conversions, for the page's chart.
    const since = cairoDayStartUtc(addDaysToDateOnly(today, -13));
    const [[callsDaily], [convDaily]] = await Promise.all([
      pool.query(`SELECT DATE(${sqlCairoWall('c.date')}) AS day, COUNT(*) AS n FROM communications c JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id
                   WHERE c.tenant_id = ? AND ${mine} AND c.date >= ? GROUP BY day`, [tenantId, staff.id, staff.name, since]),
      pool.query(`SELECT DATE(${sqlCairoWall('l.created_at')}) AS day, COUNT(*) AS n FROM leads l
                   WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND ${mine} AND l.status IN ${CONVERTED_SQL} AND l.created_at >= ? GROUP BY day`, [tenantId, staff.id, staff.name, since]),
    ]);
    const byDay = rows => Object.fromEntries(rows.map(r => [String(r.day instanceof Date ? r.day.toISOString() : r.day).slice(0, 10), n(r.n)]));
    res.json({
      total: n(L.total), today: n(L.today), yesterday: n(L.yesterday), week: n(L.week), month: n(L.month),
      converted: n(L.converted), convertedMonth: n(L.convertedMonth), lost: n(L.lost), pending: n(L.pending), contacted: n(L.contacted),
      noAnswer: n(L.noAnswer), notInterested: n(L.notInterested), interested: n(L.interested),
      revTotal, revToday: Math.round(n(P.today)), revYest: Math.round(n(P.yesterday)), revWeek: Math.round(n(P.week)), revMonth: Math.round(n(P.month)),
      commission: !ownPayOrHr(req, staff.id) ? null : rate ? Math.round(revTotal * rate / 100) : 0,
      callsTotal: n(C.total), callsToday: n(C.today), callsYest: n(C.yesterday), callsWeek: n(C.week), callsMonth: n(C.month),
      bookingsTotal: n(P.n),
      comms: commList, bookings: payList, callsByDay: byDay(callsDaily), conversionsByDay: byDay(convDaily),
    });
  } catch (e) { logger.error('[staff-activity]', e.message); res.status(500).json({ error: 'تعذّر تحميل أرقام الموظف' }); }
});

module.exports = router;
