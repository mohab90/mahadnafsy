'use strict';

// Figures the course and customer-care screens show about clients, counted by the database over every client the person may see.
// They were counted in the browser over `subscribers`, the 500 newest clients the screens held as a list.
// `base` is { where, params } over the alias `s` (routes/admin/stafflists.js activeClientsBase).

const NPS_CLASS = `CASE WHEN s.client_status = 'finished' THEN 'promoter' WHEN s.client_status = 'refunded' THEN 'detractor' ELSE 'passive' END`;
const PERIOD_DAYS = { month: 30, quarter: 90, year: 365 };

const empty = () => ({ promoters: 0, passives: 0, detractors: 0 });
const bump = (target, kind, n) => { target[`${kind}s`] += Number(n) || 0; };

/**
 * The NPS screen: clients who joined in the period (and, when asked, hold the course) as promoters (finished their course), passives (learning or paused) and
 * detractors (refunded); the same split per course; and the last six calendar months of joiners.
 */
async function npsSummary(pool, tenantId, base, { period = 'month', courseId = '', today }) {
  const days = PERIOD_DAYS[period] || PERIOD_DAYS.month;
  const cutoff = new Date(new Date(`${today}T00:00:00Z`).getTime() - days * 86400000).toISOString().slice(0, 10);
  const scopeSql = `s.tenant_id = ? AND (${base.where})`;
  const scopeParams = [tenantId, ...base.params];
  const [overallRows] = await pool.query(
    `SELECT ${NPS_CLASS} AS kind, COUNT(*) AS n FROM subscribers s
      WHERE ${scopeSql} AND s.created_at >= ?${courseId ? ' AND EXISTS (SELECT 1 FROM enrollments e WHERE e.subscriber_id = s.id AND e.course_id = ? AND e.tenant_id = s.tenant_id)' : ''}
      GROUP BY kind`, [...scopeParams, cutoff, ...(courseId ? [courseId] : [])]);
  const [courseRows] = await pool.query(
    `SELECT e.course_id AS course_id, ${NPS_CLASS} AS kind, COUNT(DISTINCT s.id) AS n
       FROM enrollments e JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id
      WHERE e.tenant_id = ? AND e.course_id IS NOT NULL AND (${base.where}) AND s.created_at >= ?
      GROUP BY e.course_id, kind`, [tenantId, ...base.params, cutoff]);
  const first = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() - 5);
  const [trendRows] = await pool.query(
    `SELECT DATE_FORMAT(s.created_at, '%Y-%m') AS month, ${NPS_CLASS} AS kind, COUNT(*) AS n FROM subscribers s
      WHERE ${scopeSql} AND s.created_at >= ? GROUP BY month, kind`, [...scopeParams, first.toISOString().slice(0, 10)]);

  const overall = empty();
  for (const row of overallRows) bump(overall, row.kind, row.n);
  const byCourse = new Map();
  for (const row of courseRows) {
    const entry = byCourse.get(row.course_id) || { courseId: row.course_id, ...empty() };
    bump(entry, row.kind, row.n);
    byCourse.set(row.course_id, entry);
  }
  const byMonth = new Map();
  for (const row of trendRows) {
    const entry = byMonth.get(row.month) || { month: row.month, ...empty() };
    bump(entry, row.kind, row.n);
    byMonth.set(row.month, entry);
  }
  const trend = [];
  for (let i = 0; i < 6; i++) {
    const day = new Date(first);
    day.setUTCMonth(first.getUTCMonth() + i);
    const month = day.toISOString().slice(0, 7);
    trend.push(byMonth.get(month) || { month, ...empty() });
  }
  return { period, ...overall, courses: [...byCourse.values()], trend };
}

/** The courses screen: how many clients hold each course, by the access they have (full, preview, limited). */
async function courseEnrollmentStats(pool, tenantId, base) {
  const [rows] = await pool.query(
    `SELECT e.course_id AS course_id, e.access_type AS access, COUNT(*) AS n
       FROM enrollments e JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id
      WHERE e.tenant_id = ? AND e.course_id IS NOT NULL AND (e.status IS NULL OR e.status = 'active') AND (${base.where})
      GROUP BY e.course_id, e.access_type`, [tenantId, ...base.params]);
  const byCourse = {};
  const totals = { full: 0, preview: 0, limited: 0 };
  for (const row of rows) {
    const mode = row.access === 'full' ? 'full' : row.access === 'limited' ? 'limited' : 'preview';
    const entry = byCourse[row.course_id] || (byCourse[row.course_id] = { full: 0, preview: 0, limited: 0 });
    entry[mode] += Number(row.n) || 0;
    totals[mode] += Number(row.n) || 0;
  }
  return { byCourse, totals };
}

const MONEY_EGP = "COALESCE(p.amount_egp, CASE WHEN p.currency = 'EGP' THEN p.amount ELSE 0 END)";

/**
 * «الحسابات» ← العمولات: what each sales rep's clients paid in each month ('YYYY-MM' from … to, collected payments only, in pounds as the books count them),
 * over every client the rep holds — the screen took the rep's clients from the first 500 it held and added their payments up there.
 */
async function repRevenueByMonth(pool, tenantId, base, fromMonth, toMonth) {
  const [rows] = await pool.query(
    `SELECT s.assigned_sales_id AS staff_id, DATE_FORMAT(p.date, '%Y-%m') AS month, COALESCE(SUM(${MONEY_EGP}), 0) AS revenue
       FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND s.assigned_sales_id IS NOT NULL
        AND p.date >= ? AND p.date < DATE_ADD(?, INTERVAL 1 MONTH) AND (${base.where})
      GROUP BY s.assigned_sales_id, month`, [tenantId, `${fromMonth}-01`, `${toMonth}-01`, ...base.params]);
  return rows.map(row => ({ staffId: row.staff_id, month: row.month, revenue: Number(row.revenue) || 0 }));
}

module.exports = { npsSummary, courseEnrollmentStats, repRevenueByMonth };
