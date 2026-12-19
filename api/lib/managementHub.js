'use strict';

const { WAITING_PAYMENT_SQL, WAITING_ORDER_SQL, waitingReview, waitingReviewText } = require('./waitingReview');

/**
 * «صفحة الإدارة»: one page for the owner and the managers (16 Nov 2026) that replaces «نظرة عامة», «تقارير الإدارة», «لوحة KPI» and «مين فاتح السيستم دلوقتي».
 * It is answered in sections — money, sales, collection, dokki, certificates, hr, live, alerts — each its own aggregate over indexed columns, so the page fills in as
 * the answers arrive and none of them waits for another; every section reads under the same filters:
 *
 *   range        today · yesterday · week (the last 7 days) · 15 (the last 15) · month (this month so far) · custom (from, to)
 *   branch       one of the six branches the payments carry
 *   department   الدقي · التجمع · الأونلاين (the online branches together)
 *
 * A day is a Cairo day (its UTC bounds, as every other money screen reads it). Money is payments.amount_egp of paid, undeleted payments by payments.date; course money
 * and certificate money are kept apart as everywhere (lib/overviewBoard.js); a booking is the first payment for an item, not an instalment. The previous period is
 * the stretch of the same length just before this one, so every card reads against something.
 */

const { pool, cached } = require('./db');
const { LIVE_CLIENT } = require('./installmentEntries');
const { certificateTabCounts } = require('./certificateTabs');
const { addDaysToDateOnly, cairoDayStartUtc, cairoToday, sqlCairoWall } = require('./dates');
const { branchIdForBranch, BRANCH_LABELS_AR } = require('./branches');
const { loadExpenseCategories, mergeByCategoryLabel } = require('./expenseCategories');
const { CONVERTED_SQL } = require('./leadStatuses');
const { buildManagementReport } = require('./managementReport');
const { buildDokkiReport, rotationFor } = require('./dokkiReports');
const { disabledBranchKeys } = require('./enabledBranches');
const { LATE_DAYS, lateClients: lateClientsOf, lateFigures, agingBands } = require('./unpaidClients');
const { listPresence, statusOf } = require('./staffPresence');
const { leadSourceLabel } = require('./leadSourceLabels');
const { listOnlineUsers } = require('./onlineUsers');
const { paymentEgpSql } = require('./paymentEgp');

const { otherMoneySql, salesPaymentSql } = require('./salesMoney');
const { BOOKING_COUNT_SQL } = require('./managementReportsMoney');

const COURSE_MONEY = salesPaymentSql('p');
const OTHER_MONEY = otherMoneySql('p');
const num = value => Number(value) || 0;
const round = value => Math.round(num(value));
/**
 * The parts of a total, each a whole number, adding up to the total's own rounding (report 32a4b5df, M-01: 297,480 = 239,020 + 54,559 + 3,900 read 297,479 because each
 * piece was rounded alone). The pieces keep their floor and the units left over go to the pieces with the biggest fractions; a part below zero is only rounded.
 */
function roundedParts(parts) {
  const values = parts.map(num);
  if (values.some(value => value < 0)) return values.map(round);
  const floors = values.map(Math.floor);
  let left = Math.round(values.reduce((sum, value) => sum + value, 0)) - floors.reduce((sum, value) => sum + value, 0);
  const order = values.map((value, index) => ({ index, fraction: value - floors[index] })).sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) { if (left <= 0) break; floors[index] += 1; left -= 1; }
  return floors;
}
const pct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const ttl = 20 * 1000;

/**
 * The backlogs (120,000 overdue instalments, 150,000 leads with no follow-up date) cost 1-2 s to add up on the production-size lab and move by a few percent a day, so they are
 * answered from the last figure at once and re-added in the background when it is older than `ttlMs` (the very first ask after a start waits for it). One re-adding per key at a time.
 */
const held = new Map();
async function stale(key, ttlMs, build) {
  const entry = held.get(key);
  if (entry?.value !== undefined) {
    if (Date.now() - entry.at > ttlMs && !entry.running) {
      entry.running = build().then(value => { held.set(key, { value, at: Date.now() }); }).catch(() => { entry.running = null; });
    }
    return entry.value;
  }
  if (entry?.running) return entry.running;
  const running = build().then(value => { held.set(key, { value, at: Date.now() }); return value; }).catch(error => { held.delete(key); throw error; });
  held.set(key, { running, at: Date.now() });
  return running;
}

const RANGES = ['today', 'yesterday', 'week', '15', 'month', 'custom'];
const BRANCHES = BRANCH_LABELS_AR;
const DEPARTMENTS = { dokki: ['DAQQI'], tagamoa: ['TAGAMOA'], online: ['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD'] };
const MAX_DAYS = 400;
const isDay = text => /^\d{4}-\d{2}-\d{2}$/.test(String(text || '')) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

/** The period asked for, and the one before it of the same length. Throws a 400 for a custom span that is not two real days in order. */
function resolveRange(query = {}, today = cairoToday()) {
  const name = RANGES.includes(String(query.range)) ? String(query.range) : 'month';
  let from = today; let to = today;
  if (name === 'yesterday') { from = addDaysToDateOnly(today, -1); to = from; }
  else if (name === 'week') from = addDaysToDateOnly(today, -6);
  else if (name === '15') from = addDaysToDateOnly(today, -14);
  else if (name === 'month') from = `${today.slice(0, 7)}-01`;
  else if (name === 'custom') {
    if (!isDay(query.from) || !isDay(query.to) || query.from > query.to) throw Object.assign(new Error('اختار تاريخين صح للفترة (من ≤ إلى)'), { statusCode: 400 });
    if (daysBetween(query.from, query.to) > MAX_DAYS) throw Object.assign(new Error('الفترة أطول من اللازم (أقصاها 13 شهر)'), { statusCode: 400 });
    from = query.from; to = query.to;
  }
  const days = daysBetween(from, to);
  const prevTo = addDaysToDateOnly(from, -1);
  return { range: name, from, to, days, prevFrom: addDaysToDateOnly(prevTo, -(days - 1)), prevTo, today };
}

/** The branches the filters leave in (null = all). A branch and a department together keep what both name. */
function branchesOf({ branch, department } = {}) {
  const byDepartment = DEPARTMENTS[String(department || '')] || null;
  const one = BRANCHES[String(branch || '')] ? [String(branch)] : null;
  if (byDepartment && one) return one.filter(key => byDepartment.includes(key));
  return one || byDepartment || null;
}

const inList = list => (list.length ? list.map(() => '?').join(',') : 'NULL'); // an empty set (a branch outside the department) matches nothing
/** SQL narrowing payments to the branches (the column is nullable: none is «أخرى»). */
const paymentBranches = branches => (branches ? { sql: ` AND COALESCE(p.branch, 'OTHER') IN (${inList(branches)})`, params: branches } : { sql: '', params: [] });
const expenseBranches = (branches, category = '') => {
  const only = category ? { sql: ' AND e.category = ?', params: [category] } : { sql: '', params: [] };
  if (!branches) return only;
  const ids = branches.map(key => branchIdForBranch(key));
  return { sql: ` AND (e.branch_id IN (${inList(ids)})${branches.includes('OTHER') ? ' OR e.branch_id IS NULL' : ''})${only.sql}`, params: [...ids, ...only.params] };
};
const leadBranches = branches => (branches ? { sql: ` AND COALESCE(l.branch, 'OTHER') IN (${inList(branches)})`, params: branches } : { sql: '', params: [] });
const bounds = (from, to) => [cairoDayStartUtc(from), cairoDayStartUtc(addDaysToDateOnly(to, 1))];

// ── money: what came in, what went out, the net, the days, the branches, the best courses ─────────────────────────────────────────────────────────────
async function money(tenantId, r, branches, category = '') {
  const pay = paymentBranches(branches); const exp = expenseBranches(branches, category);
  const [curFrom, curTo] = bounds(r.from, r.to); const [prevFrom, prevTo] = bounds(r.prevFrom, r.prevTo);
  const byDay = r.days <= 62;
  const bucket = column => (byDay ? `DATE_FORMAT(${sqlCairoWall(column)}, '%Y-%m-%d')` : `DATE_FORMAT(${sqlCairoWall(column)}, '%Y-%m')`);
  const inRange = (column, from, to) => `(${column} >= '${from}' AND ${column} < '${to}')`; // bound values are our own UTC instants, never user text
  const [[[sums]], [[spent]], [series], [spentSeries], [perBranch], [perCategory], [courses], categories] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(CASE WHEN ${inRange('p.date', curFrom, curTo)} AND ${COURSE_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS course,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', curFrom, curTo)} AND UPPER(p.payment_type) = 'CERTIFICATE' THEN ${paymentEgpSql('p')} END), 0) AS cert,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', curFrom, curTo)} AND ${OTHER_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS other,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', prevFrom, prevTo)} AND ${OTHER_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS prev_other,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', curFrom, curTo)} AND ${BOOKING_COUNT_SQL} THEN 1 END), 0) AS bookings,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', curFrom, curTo)} AND p.amount > 0 THEN 1 END), 0) AS payments,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', prevFrom, prevTo)} AND ${COURSE_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS prev_course,
              COALESCE(SUM(CASE WHEN ${inRange('p.date', prevFrom, prevTo)} AND UPPER(p.payment_type) = 'CERTIFICATE' THEN ${paymentEgpSql('p')} END), 0) AS prev_cert
         FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql}`,
      [tenantId, prevFrom, curTo, ...pay.params]),
    pool.query(
      `SELECT COALESCE(SUM(CASE WHEN ${inRange('e.date', curFrom, curTo)} THEN COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0)) END), 0) AS cur,
              COALESCE(SUM(CASE WHEN ${inRange('e.date', prevFrom, prevTo)} THEN COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0)) END), 0) AS prev
         FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND e.date >= ? AND e.date < ?${exp.sql}`, [tenantId, prevFrom, curTo, ...exp.params]),
    pool.query(`SELECT ${bucket('p.date')} AS k, SUM(${paymentEgpSql('p')}) AS egp FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql} GROUP BY k`,
      [tenantId, curFrom, curTo, ...pay.params]),
    pool.query(`SELECT ${bucket('e.date')} AS k, SUM(COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0))) AS egp FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND e.date >= ? AND e.date < ?${exp.sql} GROUP BY k`,
      [tenantId, curFrom, curTo, ...exp.params]),
    pool.query(`SELECT COALESCE(p.branch, 'OTHER') AS branch, SUM(${paymentEgpSql('p')}) AS egp, COUNT(*) AS n FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql} GROUP BY 1 ORDER BY egp DESC`,
      [tenantId, curFrom, curTo, ...pay.params]),
    pool.query(`SELECT e.category, SUM(COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0))) AS total FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND e.date >= ? AND e.date < ?${exp.sql} GROUP BY e.category`,
      [tenantId, curFrom, curTo, ...exp.params]),
    // The courses and the tracks (diplomas) by the money paid on them: a track's payment carries its bundle, not a course, and was left out, so the five summed to 28,000 of
    // 137,000 (6 Dec 2026, L10).
    pool.query(
      `SELECT CASE WHEN p.bundle_id IS NOT NULL THEN CONCAT('bundle:', p.bundle_id) ELSE p.course_id END AS item,
              COALESCE(IF(p.bundle_id IS NOT NULL, b.title, NULL), c.title_ar, c.title, NULLIF(p.item_title, ''), 'غير محدد') AS title, COUNT(*) AS bookings, SUM(${paymentEgpSql('p')}) AS egp
         FROM payments p LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL) AND ${COURSE_MONEY} AND p.date >= ? AND p.date < ?${pay.sql}
        GROUP BY item, title ORDER BY egp DESC LIMIT 5`, [tenantId, curFrom, curTo, ...pay.params]),
    loadExpenseCategories(tenantId),
  ]);
  const inMap = new Map(series.map(row => [row.k, num(row.egp)]));
  const outMap = new Map(spentSeries.map(row => [row.k, num(row.egp)]));
  const keys = [];
  if (byDay) for (let day = r.from; day <= r.to; day = addDaysToDateOnly(day, 1)) keys.push(day);
  else {
    for (let month = r.from.slice(0, 7); month <= r.to.slice(0, 7);) {
      keys.push(month);
      const [y, m] = month.split('-').map(Number);
      month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    }
  }
  const course = num(sums.course); const cert = num(sums.cert); const other = num(sums.other);
  const revenue = course + cert + other; const shownRevenue = roundedParts([course, cert, other]); const prevRevenue = num(sums.prev_course) + num(sums.prev_cert) + num(sums.prev_other);
  const expenses = num(spent.cur); const prevExpenses = num(spent.prev);
  return {
    range: { from: r.from, to: r.to, days: r.days, prevFrom: r.prevFrom, prevTo: r.prevTo },
    revenue: { total: round(revenue), course: shownRevenue[0], certificates: shownRevenue[1], other: shownRevenue[2], previous: round(prevRevenue), change: pct(revenue, prevRevenue), payments: num(sums.payments), average: num(sums.payments) ? round(revenue / num(sums.payments)) : 0 },
    expenses: { total: round(expenses), previous: round(prevExpenses), change: pct(expenses, prevExpenses) },
    net: { total: round(revenue - expenses), previous: round(prevRevenue - prevExpenses), change: pct(revenue - expenses, prevRevenue - prevExpenses) },
    bookings: num(sums.bookings),
    byDay: byDay ? 'day' : 'month',
    series: keys.map(key => ({ key, revenue: round(inMap.get(key)), expenses: round(outMap.get(key)) })),
    byBranch: perBranch.map(row => ({ branch: row.branch, label: BRANCHES[row.branch] || row.branch, egp: round(row.egp), payments: num(row.n) })),
    expensesByCategory: mergeByCategoryLabel(perCategory, categories).map(row => ({ label: row.category, egp: round(row.total) })).sort((a, b) => b.egp - a.egp).slice(0, 8),
    topCourses: courses.map(row => ({ title: row.title, bookings: num(row.bookings), egp: round(row.egp) })),
  };
}

/** The sources by their Arabic names: spellings of one source are added together, the biggest five kept. */
function mergeSources(rows) {
  const merged = new Map();
  for (const row of rows) {
    const label = leadSourceLabel(row.source);
    const entry = merged.get(label) || { source: label, leads: 0, converted: 0 };
    entry.leads += num(row.leads); entry.converted += num(row.converted);
    merged.set(label, entry);
  }
  return [...merged.values()].sort((a, b) => b.leads - a.leads).slice(0, 5)
    .map(entry => ({ ...entry, rate: entry.leads ? Math.round((entry.converted / entry.leads) * 1000) / 10 : 0 }));
}

// ── sales: leads, bookings, conversion and the team ──────────────────────────────────────────────────────────────────────────────────────────────────
async function sales(tenantId, r, branches) {
  const lead = leadBranches(branches); const pay = paymentBranches(branches);
  const [curFrom, curTo] = bounds(r.from, r.to); const [prevFrom, prevTo] = bounds(r.prevFrom, r.prevTo);
  const [[[leads]], [[bookings]], [sources], report, [byDay]] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(l.created_at >= ? AND l.created_at < ?), 0) AS cur,
              COALESCE(SUM(l.created_at >= ? AND l.created_at < ?), 0) AS prev,
              COALESCE(SUM(l.created_at >= ? AND l.created_at < ? AND l.status IN ${CONVERTED_SQL}), 0) AS converted
         FROM leads l WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.hidden = 0 AND l.created_at >= ? AND l.created_at < ?${lead.sql}`,
      [curFrom, curTo, prevFrom, prevTo, curFrom, curTo, tenantId, prevFrom, curTo, ...lead.params]),
    pool.query(
      `SELECT COALESCE(SUM(p.date >= ? AND p.date < ?), 0) AS cur, COALESCE(SUM(p.date >= ? AND p.date < ?), 0) AS prev
         FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND ${BOOKING_COUNT_SQL} AND p.date >= ? AND p.date < ?${pay.sql}`,
      [curFrom, curTo, prevFrom, prevTo, tenantId, prevFrom, curTo, ...pay.params]),
    pool.query(
      `SELECT COALESCE(NULLIF(l.source, ''), 'غير محدد') AS source, COUNT(*) AS leads, COALESCE(SUM(l.status IN ${CONVERTED_SQL}), 0) AS converted
         FROM leads l WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.hidden = 0 AND l.created_at >= ? AND l.created_at < ?${lead.sql}
        GROUP BY 1 ORDER BY leads DESC LIMIT 40`, [tenantId, curFrom, curTo, ...lead.params]),
    // The sales team is the team report itself, so a figure here and on the team's own page are one figure (lib/teamDailyReport.js).
    cached(`figures:mgmt-hub-team:${tenantId}:${r.from}:${r.to}`, 60 * 1000, () => buildManagementReport({ tenantId, from: r.from, to: r.to, today: r.today })),
    pool.query(
      `SELECT DATE_FORMAT(${sqlCairoWall('l.created_at')}, '%Y-%m-%d') AS k, COUNT(*) AS n FROM leads l
        WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.hidden = 0 AND l.created_at >= ? AND l.created_at < ?${lead.sql} GROUP BY k`, [tenantId, curFrom, curTo, ...lead.params]),
  ]);
  const newLeads = num(leads.cur); const converted = num(leads.converted);
  const dayMap = new Map(byDay.map(row => [row.k, num(row.n)]));
  const days = [];
  if (r.days <= 62) for (let day = r.from; day <= r.to; day = addDaysToDateOnly(day, 1)) days.push({ key: day, leads: dayMap.get(day) || 0 });
  const salesTeam = report.teams.sales;
  return {
    leads: { total: newLeads, previous: num(leads.prev), change: pct(newLeads, num(leads.prev)), converted, conversionRate: newLeads ? Math.round((converted / newLeads) * 1000) / 10 : 0 },
    bookings: { total: num(bookings.cur), previous: num(bookings.prev), change: pct(num(bookings.cur), num(bookings.prev)) },
    leadsByDay: days,
    sources: mergeSources(sources),
    team: {
      totals: { bookings: num(salesTeam.team.bookings), installments: num(salesTeam.team.installments), moneyEgp: round(salesTeam.team.moneyEgp), calls: num(salesTeam.team.calls), followUpsOverdue: num(salesTeam.team.followUpsOverdue) },
      reps: salesTeam.reps.slice().sort((a, b) => num(b.moneyEgp) - num(a.moneyEgp)).slice(0, 10)
        .map(row => ({ id: row.id, name: row.name, bookings: num(row.bookings), installments: num(row.installments), moneyEgp: round(row.moneyEgp), calls: num(row.calls), contacts: num(row.contacts), followUpsOverdue: num(row.followUpsOverdue) })),
      note: 'أداء السيلز بيتحسب لكل الفروع — فلتر الفرع بيأثر على باقي الأرقام',
    },
  };
}

// ── collection: what fell due in the period, who is late, how late ───────────────────────────────────────────────────────────────────────────────────
// «المتأخرين صفر في كل مكان» (4 Dec 2026 evaluation): late is the clients who owe and have not paid for LATE_DAYS (lib/unpaidClients.js), banded by how long, in clients.
// The bands are «تقرير التقادم»'s own (lib/unpaidClients.js agingBands), its late ones only: the late clients have none in the first.
const lateClients = (tenantId, today) => lateClientsOf(pool, { tenantId, today });

async function collection(tenantId, r, branches) {
  const today = r.today;
  const wanted = branches ? new Set(branches) : null;
  const backlog = async () => {
    const rows = (await lateClients(tenantId, today)).filter(row => !wanted || wanted.has(row.branch || 'OTHER'));
    const egpOf = list => round(list.reduce((sum, row) => sum + num(row.outstanding), 0));
    const top = rows.slice().sort((a, b) => num(b.outstanding) - num(a.outstanding)).slice(0, 8);
    return {
      overdue: { count: rows.length, clients: rows.length, egp: egpOf(rows), days: LATE_DAYS },
      aging: agingBands(rows).bands.filter(band => band.late).map(({ key, label, count, egp }) => ({ key, label, count, egp })),
      topLate: top.map(row => ({ id: row.id, name: row.name || '—', code: row.code || null, entries: num(row.sinceDays), egp: round(row.outstanding), oldest: row.lastPaid || '' })),
    };
  };
  // What fell due in the period: the instalments are summed per client first and only those clients meet their branch.
  const dueQuery = () => pool.query(
    `SELECT COALESCE(SUM(g.n), 0) AS n, COALESCE(SUM(g.amount), 0) AS amount, COALESCE(SUM(g.paid_amount), 0) AS paid_amount, COALESCE(SUM(g.paid_n), 0) AS paid_n FROM (
        SELECT e.subscriber_id AS id, COUNT(*) AS n, SUM(e.amount) AS amount, SUM(CASE WHEN e.paid = 1 THEN e.amount ELSE 0 END) AS paid_amount, SUM(e.paid = 1) AS paid_n
          FROM installment_entries e WHERE e.tenant_id = ? AND e.due_date >= ? AND e.due_date <= ? AND ${LIVE_CLIENT} GROUP BY e.subscriber_id) g
        ${branches ? `JOIN subscribers s ON s.id = g.id AND s.tenant_id = ? WHERE COALESCE(s.branch, 'OTHER') IN (${inList(branches)})` : ''}`,
    branches ? [tenantId, r.from, r.to, tenantId, ...branches] : [tenantId, r.from, r.to]);
  const [[[due]], overdue] = await Promise.all([dueQuery(), backlog()]);
  return {
    due: { count: num(due.n), egp: round(due.amount), paidEgp: round(due.paid_amount), paidCount: num(due.paid_n), rate: num(due.amount) ? Math.round((num(due.paid_amount) / num(due.amount)) * 100) : null },
    ...overdue,
  };
}

// ── finance: the accounts summary — how the money came, what waits for a decision, the books and the boxes ──────────────────────────────────────────────
async function finance(tenantId, r, branches) {
  const pay = paymentBranches(branches);
  const [curFrom, curTo] = bounds(r.from, r.to);
  const { canonicalChannel } = require('./paymentChannels');
  const { listBoxes, totalOf } = require('./boxBalances');
  const [[byMethod], [byType], [[waiting]], [refundsByCurrency], [[unposted]], listed] = await Promise.all([
    pool.query(`SELECT p.payment_method AS method, SUM(${paymentEgpSql('p')}) AS egp, COUNT(*) AS n FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql} GROUP BY p.payment_method`, [tenantId, curFrom, curTo, ...pay.params]),
    pool.query(`SELECT COALESCE(p.payment_type, 'OTHER') AS type, SUM(${paymentEgpSql('p')}) AS egp, COUNT(*) AS n FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql} GROUP BY 1 ORDER BY egp DESC`, [tenantId, curFrom, curTo, ...pay.params]),
    // A desk payment waiting, as every board counts it (lib/waitingReview.js).
    pool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(${paymentEgpSql('p')}), 0) AS egp FROM payments p WHERE p.tenant_id = ? AND ${WAITING_PAYMENT_SQL('p')}${pay.sql}`, [tenantId, ...pay.params]),
    // Each currency on its own and then in pounds: 500 dollars waiting read as 500 pounds (7 Dec 2026 review, L5).
    pool.query("SELECT UPPER(COALESCE(NULLIF(currency, ''), 'EGP')) AS currency, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM refund_requests WHERE tenant_id = ? AND status = 'PENDING' AND deleted_at IS NULL GROUP BY 1", [tenantId]),
    pool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(${paymentEgpSql('p')}), 0) AS egp FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql}
        AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = p.tenant_id AND je.ref_type = 'payment' AND je.ref_id = p.id)`, [tenantId, curFrom, curTo, ...pay.params]),
    branches ? null : listBoxes(pool, { tenantId }),
  ]);
  // «نقدية وبنوك» (1100) in the chart of accounts, beside the boxes: the two disagreed on the live board, 661,994 against 2,160,701, with nothing on the screen saying
  // why (6 Dec 2026 report, L15). The ledger counts every entry posted to cash since the first; the boxes, what was placed in a box since they opened.
  const ledgerCash = listed ? round(num((await pool.query("SELECT COALESCE(SUM(jel.debit - jel.credit), 0) AS egp FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id AND jel.account_code = '1100' WHERE je.tenant_id = ?", [tenantId]))[0]?.[0]?.egp)) : null;
  const { toEgp } = require('./finance');
  const refunds = { n: 0, egp: 0 };
  for (const row of refundsByCurrency) {
    refunds.n += num(row.n);
    refunds.egp += row.currency === 'EGP' ? num(row.amount) : num(await toEgp(num(row.amount), row.currency, tenantId).catch(() => 0));
  }
  const channels = new Map();
  for (const row of byMethod) {
    const label = canonicalChannel(row.method) || 'غير محدد';
    const entry = channels.get(label) || { label, egp: 0, payments: 0 };
    entry.egp += num(row.egp); entry.payments += num(row.n);
    channels.set(label, entry);
  }
  const TYPE = { COURSE: 'كورسات', BUNDLE: 'مسارات', CERTIFICATE: 'شهادات', CONSULTATION: 'استشارات', BOOK: 'كتب', CARNEH: 'كارنيهات', OTHER: 'أخرى' };
  return {
    byMethod: [...channels.values()].map(row => ({ ...row, egp: round(row.egp) })).sort((a, b) => b.egp - a.egp).slice(0, 8),
    byType: byType.map(row => ({ label: TYPE[row.type] || row.type, egp: round(row.egp), payments: num(row.n) })),
    // the new clients' bookings waiting beside the payments (6 Dec 2026, R4) — the whole company only: a request has no branch until it is approved
    // The site's orders waiting and, of the clients' own transfer receipts (payment_proofs), those not yet looked at — the whole company only, like the requests.
    // The summary said «14 دفعة مستنية تأكيد المحاسب» beside a «4» on «إيصالات التحويل» with nothing saying they were two queues (17 Dec 2026 live test):
    // the 14 are desk payments, the 4 receipts the clients sent; the orders page's «قيد المراجعة» is payments + orders + requests (lib/waitingReview.js).
    waiting: {
      payments: { count: num(waiting.n), egp: round(waiting.egp) },
      requests: branches ? null : num((await pool.query("SELECT COUNT(*) AS n FROM subscriber_requests WHERE tenant_id = ? AND status = 'pending'", [tenantId]))[0]?.[0]?.n),
      orders: branches ? null : num((await pool.query(`SELECT COUNT(*) AS n FROM orders o WHERE o.tenant_id = ? AND ${WAITING_ORDER_SQL('o')}`, [tenantId]))[0]?.[0]?.n),
      proofs: branches ? null : num((await pool.query(`SELECT COUNT(*) AS n FROM payment_proofs pp WHERE pp.tenant_id = ? AND pp.status = 'PENDING'
        AND NOT EXISTS (SELECT 1 FROM orders od WHERE od.id = pp.order_id AND od.tenant_id = pp.tenant_id AND od.deleted_at IS NOT NULL)`, [tenantId]))[0]?.[0]?.n),
      refunds: { count: num(refunds.n), egp: round(refunds.egp) },
    },
    books: { unposted: num(unposted.n), unpostedEgp: round(unposted.egp) },
    boxes: listed ? {
      totalEgp: Math.round((totalOf(listed.balances, 'EGP') - listed.boxes.filter(box => box.review && box.currency === 'EGP').reduce((sum, box) => sum + box.balance, 0)) * 100) / 100,
      unplacedEgp: listed.boxes.filter(box => box.review && box.currency === 'EGP').reduce((sum, box) => sum + box.balance, 0),
      ledgerCashEgp: ledgerCash,
      top: listed.boxes.filter(box => box.currency === 'EGP' && !box.review).sort((a, b) => b.balance - a.balance).slice(0, 6).map(box => ({ method: box.method, balance: box.balance })),
    } : null,
  };
}

// ── dokki: the branch's own report over the same dates ───────────────────────────────────────────────────────────────────────────────────────────────
async function dokki(tenantId, r, branches) {
  if (branches && !branches.includes('DAQQI')) return { hidden: true };
  const report = await buildDokkiReport(pool, { tenantId, branch: 'DAQQI', period: 'custom', from: r.from, to: r.to, today: r.today });
  let requests = null;
  try {
    const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM dokki_certificate_requests WHERE tenant_id = ? AND status <> 'DELIVERED'", [tenantId]);
    requests = num(row.n);
  } catch { requests = null; }
  return { expected: report.expectedCollection, actual: report.actualCollection, late: report.lateCollection, rotation: report.rotation, certificates: report.certificates, openCertificateRequests: requests };
}

// ── certificates: the requests on their way and what was issued ──────────────────────────────────────────────────────────────────────────────────────
async function certificates(tenantId, r) {
  const [curFrom, curTo] = bounds(r.from, r.to);
  const [tabs, [[inRange]], [[issued]]] = await Promise.all([
    certificateTabCounts(pool, tenantId),
    pool.query('SELECT COUNT(*) AS n FROM certificate_requests WHERE tenant_id = ? AND requested_at >= ? AND requested_at < ?', [tenantId, curFrom, curTo]),
    pool.query('SELECT COUNT(*) AS n FROM certificate_requests WHERE tenant_id = ? AND issued_at >= ? AND issued_at < ?', [tenantId, curFrom, curTo]),
  ]);
  // The certificates page's own tabs, by its own names (lib/certificateTabs.js), so the figure here is the one on the tab it opens.
  const t = tabs.total;
  return {
    requested: num(inRange.n), issued: num(issued.n),
    pipeline: [
      { key: 'new', label: 'طلبات جديدة', count: t.new },
      { key: 'warehouse', label: 'شهادات المخزن', count: t.warehouse },
      { key: 'shipping', label: 'الشحن', count: t.shipping },
      { key: 'delivered', label: 'شهادات مُسلّمة', count: t.delivered },
    ],
  };
}

// ── hr: attendance today, leaves, payroll ────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function hr(tenantId, r, branches) {
  const today = r.today;
  const att = branches ? { sql: ` AND a.branch IN (${inList(branches)})`, params: branches } : { sql: '', params: [] };
  const [[attendance], [[staff]], [[pending]], [[onLeave]], [runs]] = await Promise.all([
    pool.query(`SELECT a.status, COUNT(*) AS n FROM attendance_logs a WHERE a.tenant_id = ? AND a.date = ?${att.sql} GROUP BY a.status`, [tenantId, today, ...att.params]),
    pool.query('SELECT COUNT(*) AS n FROM staff WHERE tenant_id = ? AND is_active = 1 AND deleted_at IS NULL', [tenantId]),
    pool.query("SELECT COUNT(*) AS n FROM leaves WHERE tenant_id = ? AND status = 'PENDING'", [tenantId]),
    pool.query("SELECT COUNT(*) AS n FROM leaves WHERE tenant_id = ? AND status = 'APPROVED' AND start_date <= ? AND end_date >= ?", [tenantId, today, today]),
    pool.query(
      `SELECT month, year, status, total_amount, employee_count, currency FROM payroll_runs
        WHERE tenant_id = ? AND status <> 'CANCELLED' ORDER BY year DESC, month DESC, created_at DESC LIMIT 3`, [tenantId]),
  ]);
  const status = Object.fromEntries(attendance.map(row => [row.status, num(row.n)]));
  const present = num(status.PRESENT) + num(status.LATE) + num(status.HALF_DAY) + num(status.REMOTE);
  const recorded = attendance.reduce((sum, row) => sum + num(row.n), 0);
  return {
    today: { staff: num(staff.n), present, late: num(status.LATE), absent: num(status.ABSENT), onLeave: num(status.LEAVE), recorded },
    leaves: { pending: num(pending.n), onLeaveToday: num(onLeave.n) },
    payroll: runs.map(row => ({ month: num(row.month), year: num(row.year), status: row.status, totalAmount: round(row.total_amount), employees: num(row.employee_count), currency: row.currency })),
  };
}

// ── live: who is in the system now ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function live(tenantId) {
  const now = Date.now();
  const [presence, clients] = await Promise.all([listPresence(tenantId, { now }), listOnlineUsers(tenantId)]);
  const rows = presence.map(row => ({ ...row, status: statusOf(row.lastSeenAt, now) }));
  return {
    online: rows.filter(row => row.status === 'online').length,
    idle: rows.filter(row => row.status === 'idle').length,
    clientsOnline: clients.length,
    staff: rows.filter(row => row.status !== 'offline').slice(0, 12)
      .map(row => ({ id: row.staffKey, name: row.name, role: row.role, status: row.status, screen: row.screen || null, lastSeenAt: row.lastSeenAt })),
  };
}

// ── alerts: what wants somebody now ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function alerts(tenantId, r) {
  const { alertsOf } = require('./overviewBoard');
  const board = await stale(`mgmt-hub-alerts:${tenantId}:${r.today}`, 60 * 1000, () => alertsOf(tenantId, r.today, { canSeeMonitor: false }));
  // The same number as the orders page's review tab: desk payments, the site's orders and new clients' requests waiting (lib/waitingReview.js).
  const [waiting, [[tickets]], [[refunds]]] = await Promise.all([
    waitingReview(pool, { tenantId }),
    // The «مستني» tile of the page the figure opens, counted the same way (lib/ticketBranchQueue.js).
    require('./ticketBranchQueue').waitingOnTheAdministration(pool, tenantId).then(n => [[{ n }]]),
    pool.query("SELECT COUNT(*) AS n FROM refund_requests WHERE tenant_id = ? AND status = 'PENDING' AND deleted_at IS NULL", [tenantId]),
  ]);
  const items = [];
  const add = (key, tone, text, to) => items.push({ key, tone, text, to });
  const late = await lateClients(tenantId, r.today);
  if (late.length) add('overdue', 'red', `${late.length.toLocaleString('en-US')} عميل أونلاين عليهم فلوس ومدفعوش من أكتر من ${LATE_DAYS} يوم (${Math.round(late.reduce((sum, row) => sum + num(row.outstanding), 0)).toLocaleString('en-US')} ج)`, '/dashboard/financial/outstanding');
  if (board.collection.belowTarget) add('pace', 'amber', `التحصيل ${board.collection.pctOfPace}% من المفروض يكون لحد النهارده`, '/dashboard/financial/statement');
  if (board.leadsWithoutFollowUp.count) add('followups', 'amber', `${board.leadsWithoutFollowUp.count.toLocaleString('en-US')} ليد مفتوح من غير موعد متابعة`, '/dashboard/leads');
  if (waiting.total) add('payments', 'amber', waitingReviewText(waiting), '/dashboard/orders');
  if (num(refunds.n)) add('refunds', 'rose', `${num(refunds.n)} طلب استرداد مستني قرار`, '/dashboard/refund_requests');
  if (num(tickets.n)) add('tickets', 'sky', `${num(tickets.n).toLocaleString('en-US')} مشكلة عميل مستنية رد`, '/dashboard/customer_inbox');
  return { items, collectionPace: board.collection };
}

// ── branches: each department apart — what it sold, what it collected, how its clients rotate, the certificates ───────────────────────────────────────
// Online and Dokki (and Tagamoa once it is switched on) side by side, whatever the page's branch filter says: the point of the block is to compare them.
const DEPARTMENT_LABELS = { online: 'الأونلاين', dokki: 'الدقي', tagamoa: 'التجمع' };
// Dokki's late is its own rule (lib/dokkiLateCollection.js: three lectures attended since the last payment), the one its section shows; the 28-day rule is the online
// clients' (lib/unpaidClients.js), so read for Dokki it was always 0 (7 Dec 2026).
async function dokkiOverdue(tenantId, today) {
  const late = await require('./dokkiLateCollection').lateClients(pool, { tenantId, branch: 'DAQQI', today });
  const clients = new Set(late.map(row => row.subscriberId)).size;
  return { count: clients, clients, egp: round(late.reduce((sum, row) => sum + num(row.amountDue), 0)), rule: 'lectures' };
}

async function branchBoard(tenantId, r) {
  const off = await disabledBranchKeys(tenantId);
  const [curFrom, curTo] = bounds(r.from, r.to); const [prevFrom, prevTo] = bounds(r.prevFrom, r.prevTo);
  const shown = ['online', 'dokki', 'tagamoa'].map(key => [key, DEPARTMENTS[key]]).filter(([, keys]) => keys.some(key => !off.has(key)));
  const departments = await Promise.all(shown.map(async ([key, keys]) => {
    const pay = paymentBranches(keys); const lead = leadBranches(keys);
    const ids = keys.map(branchKey => branchIdForBranch(branchKey));
    const [[[sums]], [[leads]], collected, rotation, requests] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? AND ${COURSE_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS course,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? AND ${COURSE_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS prev_course,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? AND ${BOOKING_COUNT_SQL} THEN 1 END), 0) AS bookings,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? AND UPPER(p.payment_type) = 'CERTIFICATE' THEN 1 END), 0) AS cert_count,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? AND UPPER(p.payment_type) = 'CERTIFICATE' THEN ${paymentEgpSql('p')} END), 0) AS cert_egp,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? AND ${OTHER_MONEY} THEN ${paymentEgpSql('p')} END), 0) AS other_egp
           FROM payments p WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ?${pay.sql}`,
        [curFrom, curTo, prevFrom, prevTo, curFrom, curTo, curFrom, curTo, curFrom, curTo, curFrom, curTo, tenantId, prevFrom, curTo, ...pay.params]),
      pool.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(l.status IN ${CONVERTED_SQL}), 0) AS converted FROM leads l
          WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.hidden = 0 AND l.created_at >= ? AND l.created_at < ?${lead.sql}`, [tenantId, curFrom, curTo, ...lead.params]),
      collection(tenantId, r, keys),
      rotationFor(pool, { tenantId, branchIds: ids, from: r.from, to: r.to }),
      openCertificateRequests(tenantId, key, keys),
    ]);
    const revenue = num(sums.course); const newLeads = num(leads.n); const converted = num(leads.converted);
    return {
      key, label: DEPARTMENT_LABELS[key],
      sales: { revenue: round(revenue), previous: round(sums.prev_course), change: pct(revenue, num(sums.prev_course)), bookings: num(sums.bookings), leads: newLeads, converted, conversionRate: newLeads ? Math.round((converted / newLeads) * 1000) / 10 : 0 },
      collection: { due: collected.due, overdue: key === 'dokki' ? await dokkiOverdue(tenantId, r.today) : collected.overdue },
      rotation,
      certificates: { count: num(sums.cert_count), amount: round(sums.cert_egp), openRequests: requests },
      other: { amount: round(sums.other_egp) },
    };
  }));
  return { departments };
}

/** The certificate requests a department's clients still have open: Dokki's own desk, or the external requests of the online clients. Null when the table is not there. */
async function openCertificateRequests(tenantId, department, keys) {
  try {
    if (department === 'dokki') {
      const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM dokki_certificate_requests WHERE tenant_id = ? AND status <> 'DELIVERED'", [tenantId]);
      return num(row.n);
    }
    const [[row]] = await pool.query(
      `SELECT COUNT(*) AS n FROM certificate_requests cr JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id = cr.tenant_id
        WHERE cr.tenant_id = ? AND cr.status IN ('PENDING','PRICED','PAID','IN_PROGRESS','NOT_SENT') AND COALESCE(s.branch, 'OTHER') IN (${inList(keys)})`, [tenantId, ...keys]);
    return num(row.n);
  } catch { return null; }
}

// ── company: every person of every department, grouped — what each was handed, how many they reached, what they booked, instalments and collection ─────
// The people are the team reports' own rows (lib/teamReports.js, lib/teamDailyReport.js), so a figure here and on the department's page are one figure. A figure a
// department has no record of is null («—» on the page), not a zero.
const COMPANY_GROUPS = [
  { key: 'sales', label: 'السيلز', online: true }, { key: 'collection', label: 'التحصيل (الأونلاين)', online: true }, { key: 'support', label: 'خدمة العملاء', online: true },
  { key: 'dokki', label: 'الدقي', branch: 'DAQQI' }, { key: 'tagamoa', label: 'التجمع', branch: 'TAGAMOA' },
];
const sumOrNull = (people, key) => (people.every(person => person[key] === null) ? null : people.reduce((total, person) => total + num(person[key]), 0));
async function company(tenantId, r, branches) {
  const report = await cached(`figures:mgmt-hub-team:${tenantId}:${r.from}:${r.to}`, 60 * 1000, () => buildManagementReport({ tenantId, from: r.from, to: r.to, today: r.today }));
  const off = await disabledBranchKeys(tenantId);
  const person = (row, fields) => ({ id: row.id, name: row.name, leadsReceived: null, contacts: null, bookings: null, installments: null, collectedEgp: null, detail: null, ...fields });
  const built = {
    sales: report.teams.sales.reps.map(row => person(row, { leadsReceived: num(row.newLeads), contacts: num(row.contacts), bookings: num(row.bookings), installments: num(row.installments), collectedEgp: round(row.moneyEgp), detail: num(row.followUpsOverdue) ? `${num(row.followUpsOverdue)} متابعة متأخرة` : null })),
    // 4 Dec 2026, the evaluation: «13 + 16 + 3 ≠ 18». A booking is the seller's (lib/teamDailyReport.js); the officer who recorded the payment booked nothing, so
    // the collection desk shows no bookings column of its own — the same payment counted twice made the departments add up to more than the company booked.
    collection: report.teams.online.rows.map(row => person(row, { leadsReceived: num(row.received), contacts: num(row.calls) + num(row.whatsapp) + num(row.followUps), installments: num(row.installments), collectedEgp: round(row.collectedEgp), detail: num(row.pendingReview) ? `${num(row.pendingReview)} دفعة مستنية مراجعة` : null })),
    support: report.teams.support.rows.map(row => person(row, { contacts: num(row.calls) + num(row.whatsapp) + num(row.replies), detail: `حلّ ${num(row.problemsResolved)} مشكلة` })),
    dokki: report.teams.daqqi.rows.map(row => person(row, { leadsReceived: num(row.leadsReceived), contacts: num(row.calls) + num(row.whatsapp), bookings: num(row.bookings), installments: num(row.installments), collectedEgp: round(row.moneyEgp) })),
    tagamoa: report.teams.tagamoa.rows.map(row => person(row, { leadsReceived: num(row.leadsReceived), contacts: num(row.calls) + num(row.whatsapp), bookings: num(row.bookings), installments: num(row.installments), collectedEgp: round(row.moneyEgp) })),
  };
  // Bookings and money of clients with no seller of the team: one line of their own, so the sales group adds up to the headline «حجوزات جديدة».
  const loose = report.teams.sales.unattributed;
  if (loose && (num(loose.bookings) || num(loose.installments) || num(loose.moneyEgp))) {
    built.sales.push(person({ id: 'unattributed', name: 'من غير سيلز مسؤول' }, { bookings: num(loose.bookings), installments: num(loose.installments), collectedEgp: round(loose.moneyEgp), detail: 'عملاء ملهمش سيلز في الفريق' }));
  }
  const wanted = group => (group.branch ? !off.has(group.branch) && (!branches || branches.includes(group.branch)) : !branches || branches.some(key => DEPARTMENTS.online.includes(key)));
  const groups = COMPANY_GROUPS.filter(wanted).map(group => {
    const people = built[group.key].sort((a, b) => (a.id === 'unattributed') - (b.id === 'unattributed') || num(b.collectedEgp) - num(a.collectedEgp) || num(b.contacts) - num(a.contacts));
    return {
      key: group.key, label: group.label, people,
      totals: { leadsReceived: sumOrNull(people, 'leadsReceived'), contacts: sumOrNull(people, 'contacts'), bookings: sumOrNull(people, 'bookings'), installments: sumOrNull(people, 'installments'), collectedEgp: sumOrNull(people, 'collectedEgp') },
    };
  });
  return { from: r.from, to: r.to, groups, note: 'الأرقام من تقارير الأقسام نفسها. الحجز بيتحسب للسيلز صاحب العميل، فمجموع حجوزات السيلز هو «حجوزات جديدة» اللي فوق؛ التحصيل بيتحسبله اللي حصّله مش حجوزات. فلتر الفرع بيأثر على الأقسام اللي بتظهر بس.' };
}

// ── late: the 28-day rule — every client whose instalment is not paid within 28 days of the last payment (or of the plan's start) ────────────────────────
// The list the page follows: who, what they owe, how many days late, when they last paid, who is responsible. Read as of today whatever the period is (a backlog), so it is
// kept for a few minutes like the other backlogs.
async function late(tenantId, r, branches) {
  const { summary, rows } = lateFigures(await lateClients(tenantId, r.today), { branches, limit: 100, today: r.today });
  return {
    count: summary.count, clients: summary.clients, byCurrency: summary.byCurrency, withoutOwner: summary.withoutOwner, neverPaid: summary.neverPaid, days: LATE_DAYS,
    rows: rows.map(plan => ({ ...plan, branchLabel: BRANCHES[plan.branch] || BRANCHES.OTHER })),
  };
}

const SECTIONS = {
  late: (tenantId, r, b) => late(tenantId, r, b),
  branches: (tenantId, r) => branchBoard(tenantId, r),
  company: (tenantId, r, b) => company(tenantId, r, b),
  money: (tenantId, r, b, category) => money(tenantId, r, b, category),
  finance: (tenantId, r, b) => finance(tenantId, r, b),
  sales: (tenantId, r, b) => sales(tenantId, r, b),
  collection: (tenantId, r, b) => collection(tenantId, r, b),
  dokki: (tenantId, r, b) => dokki(tenantId, r, b),
  certificates: (tenantId, r) => certificates(tenantId, r),
  hr: (tenantId, r, b) => hr(tenantId, r, b),
  live: tenantId => live(tenantId),
  alerts: (tenantId, r) => alerts(tenantId, r),
};

/** One section under the filters, held 20 s per tenant and filter set (dropped by the next write like every figure; «live» is always fresh). */
async function buildSection(section, { tenantId, query = {} }) {
  const build = SECTIONS[section];
  if (!build) return null;
  const category = String(query.category || '').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 40);
  const r = resolveRange(query);
  const branches = branchesOf(query);
  if (section === 'live') return build(tenantId, r, branches);
  const key = `figures:mgmt-hub:${tenantId}:${section}:${r.range}:${r.from}:${r.to}:${(branches || ['all']).join(',')}:${category}`;
  return cached(key, ttl, () => build(tenantId, r, branches, category));
}

/** Called when the page opens: the two backlog answers are read in the background so the sections that need them find them ready. */
// Through buildSection, so the page's own requests for the same sections share the one computation (its cache answers the same key once). It
// called the sections directly — outside the cache — and warmed the overdue figures of every department and branch besides: on opening the page
// that was a dozen heavy aggregates racing the page's eleven requests for the database (7-10 s each on the lab, 0.3-0.7 s alone; 18 Nov 2026).
// A department filter is computed when it is picked.
function warm(tenantId) {
  for (const section of ['alerts', 'collection', 'late']) buildSection(section, { tenantId, query: {} }).catch(() => {});
}

module.exports = { roundedParts, loadExpenseCategories, warm, BRANCHES, DEPARTMENTS, RANGES, branchesOf, buildSection, resolveRange, SECTIONS };
