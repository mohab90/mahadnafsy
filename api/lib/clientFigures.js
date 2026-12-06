'use strict';
const { paymentEgpSql } = require('./paymentEgp');

// Figures the course and customer-care screens show about clients, counted by the database over every client the person may see.
// They were counted in the browser over `subscribers`, the 500 newest clients the screens held as a list.
// `base` is { where, params } over the alias `s` (routes/admin/stafflists.js activeClientsBase).

const NPS_CLASS = `CASE WHEN s.client_status_shown = 'finished' THEN 'promoter' WHEN s.client_status_shown = 'refunded' THEN 'detractor' ELSE 'passive' END`;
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
  const scopeParams = [tenantId, ...base.params];
  const [overallRows] = await pool.query(
    `SELECT ${NPS_CLASS} AS kind, COUNT(*) AS n FROM subscribers s
      WHERE s.tenant_id = ? AND (${base.where}) AND s.created_at >= ?${courseId ? ' AND EXISTS (SELECT 1 FROM enrollments e WHERE e.subscriber_id = s.id AND e.course_id = ? AND e.tenant_id = s.tenant_id)' : ''}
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
      WHERE s.tenant_id = ? AND (${base.where}) AND s.created_at >= ? GROUP BY month, kind`, [...scopeParams, first.toISOString().slice(0, 10)]);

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

const MONEY_EGP = paymentEgpSql('p');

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

const RANGE_MONTHS = { month: 0, '3months': 3, '6months': 6 };
// the chart shows the last 1, 3 or 6 calendar months; the figures above it count from the first day of the month that many months back
const CHART_MONTHS = { month: 1, '3months': 3, '6months': 6 };
const STATUSES = ['active', 'finished', 'paused', 'refunded', 'leads'];

/**
 * «الاشتراكات»: the sign-up analytics of every client the person may see — how many clients per status, the clients who joined in the range (their number, how many are
 * active, what they paid), sign-ups and the revenue of those who joined per month, and the courses with the most clients. The screen downloaded the whole client table
 * with every client's total paid (6 MB on the lab) to add this up in the browser.
 * `today` is the Cairo day; `range` month | 3months | 6months | all; `status` one of STATUSES or 'all'.
 */
async function subscriptionsSummary(pool, tenantId, base, { range = '6months', status = 'all', today }) {
  const monthStart = back => { const [year, month] = today.slice(0, 7).split('-').map(Number); return new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 10); };
  const paidPerClient = `(SELECT p.subscriber_id AS id, SUM(${MONEY_EGP}) AS egp FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL GROUP BY p.subscriber_id)`;
  const scopeParams = [tenantId, ...base.params];

  // The five reads do not wait for one another (each adds up every payment per client: 0.4-0.8 s on the lab, 2.2 s one after the other); only the months chart needs the
  // first sign-up month, and only when the range is «all».
  const start = range in RANGE_MONTHS ? monthStart(RANGE_MONTHS[range]) : '2000-01-01';
  const statusSql = STATUSES.includes(status) ? ' AND s.client_status_shown = ?' : '';
  const thisMonth = today.slice(0, 7);
  const statusQuery = pool.query(`SELECT NULLIF(s.client_status_shown, '') AS status, COUNT(*) AS n FROM subscribers s WHERE s.tenant_id = ? AND (${base.where}) GROUP BY NULLIF(s.client_status_shown, '')`, scopeParams);
  const kpiQuery = pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(s.client_status_shown IN ('active', '')), 0) AS active, COALESCE(SUM(pd.egp), 0) AS revenue
       FROM subscribers s LEFT JOIN ${paidPerClient} pd ON pd.id = s.id
      WHERE s.tenant_id = ? AND (${base.where}) AND s.created_at >= ?${statusSql}`, [tenantId, ...scopeParams, start, ...(statusSql ? [status] : [])]);
  const earliestOf = range in CHART_MONTHS
    ? Promise.resolve(monthStart(CHART_MONTHS[range] - 1).slice(0, 7))
    : pool.query(`SELECT DATE_FORMAT(MIN(s.created_at), '%Y-%m') AS month FROM subscribers s WHERE s.tenant_id = ? AND (${base.where})`, scopeParams)
      .then(([[first]]) => (first.month && first.month < thisMonth ? first.month : thisMonth));
  const monthsQuery = earliestOf.then(earliest => pool.query(
    `SELECT DATE_FORMAT(s.created_at, '%Y-%m') AS month, COUNT(*) AS n, COALESCE(SUM(pd.egp), 0) AS revenue
       FROM subscribers s LEFT JOIN ${paidPerClient} pd ON pd.id = s.id
      WHERE s.tenant_id = ? AND (${base.where}) AND s.created_at >= ? GROUP BY month`, [tenantId, ...scopeParams, `${earliest}-01`]).then(([rows]) => ({ earliest, rows })));
  // The courses joined in the range, each with the money paid on that course (6 Dec 2026, L5: every client's whole payments were counted under each course they hold,
  // over all time, so the table summed to about 8 M under a period total of 2.35 M, and its shares — of all the clients — added up to 109%).
  const enrolledSql = `FROM enrollments e JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id
      WHERE e.tenant_id = ? AND e.course_id IS NOT NULL AND (e.status IS NULL OR e.status = 'active') AND COALESCE(e.enrolled_at, s.created_at) >= ? AND (${base.where})`;
  const enrolledParams = [tenantId, start, ...base.params];
  const coursesQuery = pool.query(`SELECT e.course_id AS course_id, COUNT(*) AS n ${enrolledSql} GROUP BY e.course_id ORDER BY n DESC LIMIT 8`, enrolledParams);
  // each payment once, though a client joined the course twice
  const courseMoneyQuery = pool.query(
    `SELECT x.course_id, SUM(x.egp) AS egp FROM (
        SELECT DISTINCT e.course_id, p.id, ${MONEY_EGP} AS egp ${enrolledSql.replace('WHERE e.tenant_id = ?', `JOIN payments p ON p.subscriber_id = e.subscriber_id AND p.tenant_id = e.tenant_id AND p.course_id = e.course_id AND p.status = 'paid' AND p.deleted_at IS NULL
      WHERE e.tenant_id = ?`)}
      ) x GROUP BY x.course_id`, enrolledParams);
  const enrolledQuery = pool.query(`SELECT COUNT(*) AS n ${enrolledSql}`, enrolledParams);
  const [[statusRows], [[kpi]], { earliest, rows: monthRows }, [courseRows], [courseMoney], [[enrolled]]] = await Promise.all([statusQuery, kpiQuery, monthsQuery, coursesQuery, courseMoneyQuery, enrolledQuery]);
  const moneyOf = new Map(courseMoney.map(row => [String(row.course_id), Number(row.egp) || 0]));

  const byStatus = Object.fromEntries(STATUSES.map(name => [name, 0]));
  let total = 0;
  for (const row of statusRows) { total += Number(row.n) || 0; if (row.status in byStatus) byStatus[row.status] += Number(row.n) || 0; }
  const byMonth = new Map(monthRows.map(row => [row.month, row]));
  const months = [];
  for (let at = new Date(`${earliest}-01T00:00:00Z`); at.toISOString().slice(0, 7) <= thisMonth; at.setUTCMonth(at.getUTCMonth() + 1)) {
    const key = at.toISOString().slice(0, 7);
    const row = byMonth.get(key);
    months.push({ month: key, subscriptions: Number(row?.n) || 0, revenue: Math.round(Number(row?.revenue) || 0) });
  }

  return {
    total, byStatus,
    filtered: { count: Number(kpi.n) || 0, active: Number(kpi.active) || 0, revenue: Math.round(Number(kpi.revenue) || 0) },
    months,
    // each course's share is of every course joined in the range, so the shares of all the courses add up to 100%
    enrolments: Number(enrolled?.n) || 0,
    courses: courseRows.map(row => ({ courseId: row.course_id, count: Number(row.n) || 0, revenue: Math.round(moneyOf.get(String(row.course_id)) || 0) })),
  };
}

module.exports = { npsSummary, courseEnrollmentStats, repRevenueByMonth, subscriptionsSummary };
