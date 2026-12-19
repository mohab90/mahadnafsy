'use strict';

/**
 * «أداء الموظفين»: each employee against THEIR OWN target for a month, from the database over every row (18 Nov 2026).
 *
 * The measure is the one their job is judged by:
 *   sales        what they sold (course and track money, lib/repRevenue.js) — or the clients they converted, or the bookings they took, as their target is written (staff.monthly_target_type);
 *   collection   what was collected of the instalments that fell due on their clients, against that due (or their own money target);
 *   support      the problems they resolved;
 *   reception    the bookings they took;
 *   anyone else  whatever their target is written in, when they have one.
 * For each: the target, what was done, the achievement, the same figure a month earlier and the change, and a status — ahead / on track / behind — read against how much of the month has
 * passed (a finished month against the whole target). An employee with no target is listed apart, with what they did.
 */

const { pool } = require('./db');
const { cairoDayStartUtc, cairoToday } = require('./dates');
const { repMoneySql } = require('./repRevenue');
const { leadsByRep, conversionOf } = require('./leadFunnel');
const { paymentEgpSql } = require('./paymentEgp');
const { computeMonthlyBonuses } = require('./monthlyBonuses');

const num = value => Number(value) || 0;
const KIND = {
  sales: 'sales', sales_collection_manager: 'sales', sales_collection: 'sales',
  collection: 'collection', online_manager: 'collection',
  support: 'support',
  reception_daqqi: 'reception', reception_tagamoa: 'reception',
};
const LECTURER_ROLES = new Set(['instructor', 'lecturer', 'trainer', 'consultant', 'expert', 'therapist']);

const monthBounds = month => {
  const start = `${month}-01`;
  const next = new Date(`${start}T00:00:00Z`); next.setUTCMonth(next.getUTCMonth() + 1);
  const end = next.toISOString().slice(0, 10);
  return { start, end, startUtc: cairoDayStartUtc(start), endUtc: cairoDayStartUtc(end), days: Math.round((Date.parse(end) - Date.parse(start)) / 86400000) };
};
const monthBefore = month => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

/**
 * What each collection officer's online clients paid between two Cairo days (`to` not included), in pounds, by officer id: the «المحصّل» a collection officer's
 * money target is read against. One reading for «أداء الموظفين» (the HR card), the officer's own home and «مركز الأونلاين ← الأهداف»: they said 94,258,
 * 97,417 and 92.7k for one officer and one month (17 Dec 2026 live test). Read from the instalment plans alone, every officer stood at 0% (4 Dec 2026).
 */
async function officersCollected(db, { tenantId, from, to }) {
  const [rows] = await db.query(
    `SELECT sub.assigned_cs_id AS id, COALESCE(SUM(${paymentEgpSql('p')}), 0) AS money
       FROM payments p JOIN subscribers sub ON sub.id = p.subscriber_id AND sub.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status = 'paid') AND p.date >= ? AND p.date < ?
        AND sub.assigned_cs_id IS NOT NULL AND sub.assigned_cs_id <> '' AND COALESCE(sub.branch, '') NOT IN ('DAQQI','TAGAMOA')
      GROUP BY sub.assigned_cs_id`,
    [tenantId, cairoDayStartUtc(from), cairoDayStartUtc(to)]);
  return new Map(rows.map(row => [row.id, num(row.money)]));
}

/** Every figure of every active employee for one month, by staff id. */
async function monthFigures(tenantId, month, db = pool) {
  const b = monthBounds(month);
  const [[money], [leads], [due], [resolved], [collectedMoney]] = await Promise.all([
    // A booking is a client in a course or track the employee took money for this month: the second instalment of one booking is not a second booking.
    db.query(
      `SELECT staff_id AS id, COALESCE(SUM(amount_egp), 0) AS revenue,
              COUNT(DISTINCT IF(amount > 0 AND (course_id IS NOT NULL OR bundle_id IS NOT NULL), CONCAT(subscriber_id, '|', COALESCE(course_id, ''), '|', COALESCE(bundle_id, '')), NULL)) AS bookings
         FROM payments WHERE tenant_id = ? AND status = 'paid' AND deleted_at IS NULL AND date >= ? AND date < ? AND ${repMoneySql('payments')} GROUP BY staff_id`,
      [tenantId, b.startUtc, b.endUtc]),
    // Leads received and converted per rep: the one query every per-person screen reads (lib/leadFunnel.js).
    leadsByRep(db, { tenantId, startUtc: b.startUtc, endUtc: b.endUtc }).then(byRep => [[...byRep].map(([id, figures]) => ({ id, leads: figures.received, converted: figures.converted }))]),
    // The instalments that fell due in the month on a collection officer's clients, and how much of that is paid.
    db.query(
      `SELECT s.assigned_cs_id AS id, COALESCE(SUM(e.amount), 0) AS due, COALESCE(SUM(CASE WHEN e.paid = 1 THEN e.amount END), 0) AS collected
         FROM installment_entries e JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id
        WHERE e.tenant_id = ? AND e.due_date >= ? AND e.due_date < ? AND s.assigned_cs_id IS NOT NULL AND s.deleted_at IS NULL GROUP BY s.assigned_cs_id`,
      [tenantId, b.start, b.end]),
    db.query(
      `SELECT COALESCE(NULLIF(assigned_to_id, ''), assigned_to) AS id, COUNT(*) AS resolved, AVG(csat_score) AS csat FROM support_tickets
        WHERE tenant_id = ? AND deleted_at IS NULL AND resolved_at >= ? AND resolved_at < ? GROUP BY 1`,
      [tenantId, b.startUtc, b.endUtc]),
    officersCollected(db, { tenantId, from: b.start, to: b.end }).then(byId => [[...byId].map(([id, money]) => ({ id, money }))]),
  ]);
  const by = new Map();
  const at = id => { if (!by.has(id)) by.set(id, { revenue: 0, bookings: 0, leads: 0, converted: 0, due: 0, collected: 0, collectedMoney: 0, resolved: 0, csat: null }); return by.get(id); };
  for (const r of money) if (r.id) Object.assign(at(r.id), { revenue: num(r.revenue), bookings: num(r.bookings) });
  for (const r of leads) if (r.id) Object.assign(at(r.id), { leads: num(r.leads), converted: num(r.converted) });
  for (const r of due) if (r.id) Object.assign(at(r.id), { due: num(r.due), collected: num(r.collected) });
  for (const r of collectedMoney) if (r.id) at(r.id).collectedMoney = num(r.money);
  for (const r of resolved) if (r.id) Object.assign(at(r.id), { resolved: num(r.resolved), csat: r.csat === null ? null : Math.round(num(r.csat) * 10) / 10 });
  return by;
}

/** The measure of one employee for one month's figures: { key, label, unit, actual, target }. */
function measureOf(staff, figure) {
  const kind = KIND[String(staff.role || '').toLowerCase()] || 'other';
  const type = staff.monthly_target_type || 'egp';
  const goal = num(staff.monthly_target);
  const f = figure || { revenue: 0, bookings: 0, leads: 0, converted: 0, due: 0, collected: 0, resolved: 0 };
  if (kind === 'collection') {
    return type === 'egp' && goal > 0
      ? { key: 'collected', label: 'المحصّل', unit: 'egp', actual: num(f.collectedMoney), target: goal }
      : { key: 'collected', label: 'المحصّل من المستحق', unit: 'egp', actual: f.collected, target: f.due };
  }
  if (kind === 'support') return { key: 'resolved', label: 'مشاكل اتحلّت', unit: 'count', actual: f.resolved, target: goal };
  if (kind === 'reception') return { key: 'bookings', label: 'حجوزات', unit: 'count', actual: f.bookings, target: goal };
  if (type === 'clients' && goal > 0) return { key: 'converted', label: 'عملاء اتحوّلوا', unit: 'count', actual: f.converted, target: goal };
  if (type === 'bookings' && goal > 0) return { key: 'bookings', label: 'حجوزات', unit: 'count', actual: f.bookings, target: goal };
  if (kind === 'sales' || goal > 0) return { key: 'revenue', label: 'مبيعات', unit: 'egp', actual: f.revenue, target: type === 'egp' ? goal : 0 };
  return { key: 'none', label: 'من غير تارجت', unit: 'count', actual: 0, target: 0 };
}

/**
 * The measure of an employee on the institute's bonus plan (staff.bonus_scheme), from the bonus computation itself (lib/monthlyBonuses.js) — 19 Dec 2026, the HR review:
 * the board read a collector against all the money their clients paid and a rep against «clients converted of 30» with a flat 6,000, while the bonus payroll pays
 * is on what the collector recorded and on the rep's weighted bookings per round (Doaa: the board said 134% and a 2,000 bonus for November, the plan paid 0). The
 * employee's own page (lib/myTarget.js) already read the plan; now all three say one thing. Null for one on no scheme (the board's own measure applies).
 *   SALES_BOOKINGS        weighted bookings of the month against the first target of each round (a half-month plan: two rounds, so twice the first target)
 *   COLLECTION(_BOOKINGS) what they collected against their first level
 */
function planMeasureOf(result, staffId) {
  const employee = result?.employees?.find(item => item.staffId === staffId);
  if (!employee) return null;
  if (employee.scheme === 'SALES_BOOKINGS' && employee.ladder) {
    const first = num(employee.ladder.firstTarget ?? result.plan?.bookingLadder?.[0]?.bookings);
    const rounds = employee.ladder.rounds || [];
    return { key: 'plan_bookings', label: rounds.length > 1 ? `حجوزات (موزونة) — ${first} كل روند` : 'حجوزات (موزونة)', unit: 'count',
      actual: num(employee.ladder.bookings), target: first * Math.max(rounds.length, 1), bonus: num(employee.total) };
  }
  if ((employee.scheme === 'COLLECTION' || employee.scheme === 'COLLECTION_BOOKINGS') && employee.collection) {
    return { key: 'plan_collected', label: 'المحصّل (اللي سجّله)', unit: 'egp', actual: num(employee.collection.collected), target: num(employee.collection.levels?.[0]?.from), bonus: num(employee.total) };
  }
  return null;
}

/** ahead / on track / behind, or null when there is no target. A running month is read against the share of it that has passed. */
function statusOf(pct, elapsed) {
  if (pct === null) return null;
  const ratio = elapsed >= 1 ? pct / 100 : pct / 100 / Math.max(elapsed, 0.05);
  if (pct >= 100 || ratio >= 1.1) return 'ahead';
  return ratio >= 0.85 ? 'on_track' : 'behind';
}

async function buildStaffTargetBoard(tenantId, { month = cairoToday().slice(0, 7), roles = null, onlyStaffId = null, onlyKinds = null } = {}, db = pool) {
  const today = cairoToday();
  const b = monthBounds(month);
  const elapsed = today >= b.end ? 1 : today < b.start ? 0 : (Date.parse(today) - Date.parse(b.start)) / 86400000 / b.days + 1 / b.days;
  const [staffRows] = await db.query(
    `SELECT s.id, s.name, s.role, s.image, s.monthly_target, s.monthly_target_type, s.monthly_bonus, COALESCE(br.label, s.branch_id) AS branch
       FROM staff s LEFT JOIN branches br ON br.id = s.branch_id AND br.tenant_id = s.tenant_id
      WHERE s.tenant_id = ? AND s.is_active = 1 AND s.deleted_at IS NULL${onlyStaffId ? ' AND s.id = ?' : ''}`,
    onlyStaffId ? [tenantId, onlyStaffId] : [tenantId]);
  const [py, pm] = month.split('-').map(Number);
  const [by, bm] = monthBefore(month).split('-').map(Number);
  const [current, before, [attendanceToday], planNow, planBefore] = await Promise.all([
    monthFigures(tenantId, month, db), monthFigures(tenantId, monthBefore(month), db),
    // Today's line in the attendance log, for the directory card: present / late / absent / on leave, and when they checked in.
    db.query('SELECT staff_id, status, check_in FROM attendance_logs WHERE tenant_id = ? AND date = ?', [tenantId, today]),
    computeMonthlyBonuses(db, { tenantId, year: py, month: pm }).catch(() => null),
    computeMonthlyBonuses(db, { tenantId, year: by, month: bm }).catch(() => null),
  ]);
  // One target per person and month (7 Dec 2026, «أهداف السيلز موجودة ومش موجودة في نفس الوقت»): a money target set for this month in «الأهداف»
  // (sales_targets) is the target; without one, the employee's own (staff.monthly_target). GET /api/admin/sales-targets answers the same.
  const [monthTargets] = await db.query('SELECT staff_id, revenue_target FROM sales_targets WHERE tenant_id = ? AND period = ? AND revenue_target > 0', [tenantId, month]);
  const monthTargetOf = new Map(monthTargets.map(row => [row.staff_id, num(row.revenue_target)]));
  for (const s of staffRows) if (monthTargetOf.has(s.id)) { s.monthly_target = monthTargetOf.get(s.id); s.monthly_target_type = 'egp'; }
  const todayOf = new Map(attendanceToday.map(r => [r.staff_id, { status: String(r.status || '').toUpperCase(), checkIn: r.check_in ? String(r.check_in).slice(0, 5) : null }]));
  let rows = staffRows
    .filter(s => !LECTURER_ROLES.has(String(s.role || '').toLowerCase()))
    .filter(s => !onlyKinds || onlyKinds.includes(KIND[String(s.role || '').toLowerCase()] || 'other'))
    .filter(s => !roles || roles.includes(String(s.role || '').toLowerCase()))
    .map(s => {
      const figure = current.get(s.id);
      const plan = planMeasureOf(planNow, s.id);
      const measure = plan || measureOf(s, figure);
      const previous = plan ? (planMeasureOf(planBefore, s.id)?.actual ?? 0) : measureOf(s, before.get(s.id)).actual;
      const pct = measure.target > 0 ? Math.round((measure.actual / measure.target) * 100) : null;
      const f = figure || {};
      return {
        id: s.id, name: s.name, role: String(s.role || '').toLowerCase(), image: s.image || null, branch: s.branch || null,
        metric: { key: measure.key, label: measure.label, unit: measure.unit },
        // Weighted bookings keep their half (19.5 is not 20).
        target: Math.round(measure.target), actual: plan && measure.unit === 'count' ? Math.round(measure.actual * 10) / 10 : Math.round(measure.actual), pct,
        previous: plan && measure.unit === 'count' ? Math.round(previous * 10) / 10 : Math.round(previous),
        trendPct: previous > 0 ? Math.round(((measure.actual - previous) / previous) * 100) : null,
        status: statusOf(pct, elapsed),
        extras: { revenue: Math.round(num(f.revenue)), bookings: num(f.bookings), leads: num(f.leads), converted: num(f.converted), conversionRate: num(f.leads) ? conversionOf(f.leads, f.converted).rate : null, due: Math.round(num(f.due)), collected: Math.round(num(f.collected)), resolved: num(f.resolved), csat: f.csat ?? null },
        today: todayOf.get(s.id) || null,
        // On the plan: what the plan pays (a running month: what it would pay on today's figures). Otherwise the employee's own bonus once the target is reached.
        bonus: plan ? Math.round(plan.bonus) : measure.target > 0 && measure.actual >= measure.target ? Math.round(num(s.monthly_bonus)) : 0,
      };
    });
  // Ranked by achievement, then by what they did; those with no target after them.
  rows.sort((a, c) => (c.pct ?? -1) - (a.pct ?? -1) || c.actual - a.actual || String(a.name).localeCompare(String(c.name), 'ar'));
  // Ranked within the team that is measured the same way (KIND of the role: sales by money, collection, support, reception): a sales rep read
  // «رقم 10» among 6 reps (17 Dec 2026 live test) because the place was counted over everyone on the board. rankOf is how many are ranked.
  const teamOf = row => KIND[row.role] || 'other';
  const placed = new Map();
  rows = rows.map(row => {
    if (row.pct === null) return { ...row, rank: null, rankOf: null };
    const place = (placed.get(teamOf(row)) || 0) + 1;
    placed.set(teamOf(row), place);
    return { ...row, rank: place };
  });
  rows = rows.map(row => (row.rank === null ? row : { ...row, rankOf: placed.get(teamOf(row)) }));
  const rated = rows.filter(row => row.pct !== null);
  return {
    month, elapsed: Math.round(elapsed * 100) / 100, previousMonth: monthBefore(month),
    summary: {
      employees: rows.length, withTarget: rated.length,
      ahead: rated.filter(r => r.status === 'ahead').length, onTrack: rated.filter(r => r.status === 'on_track').length, behind: rated.filter(r => r.status === 'behind').length,
      averagePct: rated.length ? Math.round(rated.reduce((sum, r) => sum + Math.min(r.pct, 200), 0) / rated.length) : null,
    },
    rows,
  };
}

module.exports = { buildStaffTargetBoard, measureOf, planMeasureOf, statusOf, monthBounds, KIND, officersCollected };
