'use strict';

/**
 * «تقارير الإدارة», organised (7 Nov 2026): every report is one entry — a group (sales, finance, collections, HR, marketing, operations), a one-line description and a
 * run(range) that answers { columns, rows, notes } — so the page lists them the same way, and exports (CSV, fetched on click) and prints any of them the same way.
 *
 * The existing figures (income by branch, department, type and day, the best-selling courses, the sources, the leaders) come from buildManagementReport, unchanged:
 * the numbers here and on the team pages are one number. The new ones — the daily digest, staff productivity, client retention by cohort, the branch comparison and the
 * instalment ageing — are computed here from the database.
 */

const { pool, cached } = require('./db');
const { LIVE_CLIENT } = require('./installmentEntries');
const { entryOutstandingOf } = require('./installmentMath');
const { addDaysToDateOnly, cairoDayStartUtc, cairoToday } = require('./dates');
const { buildManagementReport } = require('./managementReport');
const { buildPerformance } = require('./performanceBoard');
const { buildOverviewBoard } = require('./overviewBoard');
const { listPresence } = require('./staffPresence');
const { salesPaymentSql } = require('./salesMoney');
const { PAYMENT_EGP_SQL, PAYMENT_REP_SQL } = require('./teamDailyReport');
const { CATEGORY_META } = require('./ticketRouting');
const { BRANCH_LABELS_AR } = require('./branches');

const num = value => Number(value) || 0;
const pct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

const GROUPS = {
  sales: 'المبيعات والأونلاين', dokki: 'الدقي', finance: 'المالية', collections: 'التحصيل', refunds: 'الاسترداد', support: 'خدمة العملاء', hr: 'الموارد البشرية', marketing: 'التسويق', operations: 'العمليات',
};
const col = (key, label, kind = 'text') => ({ key, label, kind });
const MONEY_COLS = [col('label', 'البند'), col('payments', 'عدد الدفعات', 'number'), col('moneyEgp', 'المبلغ (ج.م)', 'money')];

// The management report of a range, built once and shared by the reports that read it (30 s, dropped by the next write like every figure).
const managementOf = (tenantId, range) => cached(`figures:mgmt:${tenantId}:${range.from}:${range.to}`, 30 * 1000, () => buildManagementReport({ tenantId, ...range }));
const leadersRows = rows => rows.map((row, i) => ({ rank: i + 1, name: row.name, value: row.value }));
const LEADER_COLS = valueLabel => [col('rank', '#', 'number'), col('name', 'الاسم'), col('value', valueLabel, 'number')];

async function dailyDigest(tenantId, range) {
  const board = await buildOverviewBoard(tenantId, { today: range.to, canSeeMonitor: true, canSeePresence: true });
  const { today, yesterday, lastWeek } = board.periods;
  const rows = [['leads', 'ليدات جديدة'], ['bookings', 'حجوزات'], ['courseMoney', 'تحصيل الكورسات (ج)'], ['certificateMoney', 'تحصيل الشهادات (ج)'], ['otherMoney', 'استشارات وكارنيهات وكتب (ج)'], ['expenses', 'مصروفات (ج)'], ['net', 'الصافي (ج)']]
    .map(([key, label]) => ({ label, today: today[key], yesterday: yesterday[key], lastWeek: lastWeek[key], change: pct(today[key], yesterday[key]) }));
  const { alerts } = board;
  const notes = [];
  if (alerts.overdueInstallments.count) notes.push(`${alerts.overdueInstallments.count} قسط متأخر عند ${alerts.overdueInstallments.clients} عميل`);
  if (alerts.leadsWithoutFollowUp.count) notes.push(`${alerts.leadsWithoutFollowUp.count} ليد مفتوح من غير موعد متابعة`);
  for (const flag of board.anomalies) notes.push(`⚠ ${flag.text}`);
  if (alerts.collection.belowTarget) notes.push(`التحصيل ${alerts.collection.pctOfPace}٪ من المفروض لحد النهارده (${alerts.collection.collected} من ${alerts.collection.target})`);
  return {
    columns: [col('label', 'المؤشر'), col('today', range.to === cairoToday() ? 'النهارده' : range.to, 'number'), col('yesterday', 'اليوم اللي قبله', 'number'), col('lastWeek', 'نفس اليوم الأسبوع اللي فات', 'number'), col('change', 'التغيير ٪', 'number')],
    rows, notes,
  };
}

// «إنتاجية الموظفين»: what each member of staff did in the system — actions from the activity log, the hours in which they did anything (a distinct hour with at least
// one action counts as an active hour), and so the actions per active hour; and, for today, when they first appeared and were last seen (staff_presence).
async function staffProductivity(tenantId, range) {
  const [[rows], presence] = await Promise.all([
    pool.query(
      `SELECT s.id, s.name, s.role, COUNT(*) AS actions, COUNT(DISTINCT DATE_FORMAT(a.at, '%Y-%m-%d %H')) AS active_hours, COUNT(DISTINCT DATE(a.at)) AS active_days
         FROM activity_logs a JOIN staff s ON s.tenant_id = a.tenant_id AND s.email = a.actor
        WHERE a.tenant_id = ? AND a.at >= ? AND a.at < ? AND s.is_active = 1 AND s.deleted_at IS NULL GROUP BY s.id, s.name, s.role`,
      [tenantId, cairoDayStartUtc(range.from), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))]),
    listPresence(tenantId),
  ]);
  const seen = new Map(presence.map(p => [p.staffKey, p]));
  const clock = ms => (ms ? new Date(ms).toISOString().slice(11, 16) : '—');
  return {
    columns: [col('name', 'الموظف'), col('role', 'الوظيفة'), col('actions', 'عدد الإجراءات', 'number'), col('activeHours', 'ساعات النشاط', 'number'), col('perHour', 'إجراء في الساعة', 'number'),
      col('activeDays', 'أيام النشاط', 'number'), col('firstSeenToday', 'أول ظهور النهارده (UTC)'), col('lastSeen', 'آخر ظهور (UTC)')],
    rows: rows.map(row => ({
      name: row.name, role: row.role, actions: num(row.actions), activeHours: num(row.active_hours), perHour: num(row.active_hours) ? Math.round((num(row.actions) / num(row.active_hours)) * 10) / 10 : 0,
      activeDays: num(row.active_days), firstSeenToday: clock(seen.get(String(row.id))?.firstSeenToday), lastSeen: clock(seen.get(String(row.id))?.lastSeenAt),
    })).sort((a, b) => b.actions - a.actions),
    notes: ['الأوقات بتوقيت UTC (القاهرة = +2 أو +3). ساعة النشاط = ساعة فيها إجراء واحد على الأقل في سجل النشاط.'],
  };
}

// «الاحتفاظ بالعملاء»: each signup month's clients and the share of them that paid for a course in the month of signing up and in the three after it.
async function cohortRetention(tenantId, range) {
  const first = `${addDaysToDateOnly(range.to, -150).slice(0, 7)}-01`;
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(s.created_at, '%Y-%m') AS cohort, TIMESTAMPDIFF(MONTH, DATE_FORMAT(s.created_at, '%Y-%m-01'), DATE_FORMAT(p.date, '%Y-%m-01')) AS k, COUNT(DISTINCT s.id) AS paid
       FROM subscribers s JOIN payments p ON p.tenant_id = s.tenant_id AND p.subscriber_id = s.id AND p.status = 'paid' AND p.deleted_at IS NULL
        AND ${salesPaymentSql('p')} AND p.date >= s.created_at
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.created_at >= ? AND s.created_at < ? GROUP BY 1, 2`,
    [tenantId, cairoDayStartUtc(first), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))]);
  const [sizes] = await pool.query(
    "SELECT DATE_FORMAT(created_at, '%Y-%m') AS cohort, COUNT(*) AS n FROM subscribers WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY 1 ORDER BY 1",
    [tenantId, cairoDayStartUtc(first), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))]);
  const paid = new Map(rows.map(row => [`${row.cohort}:${num(row.k)}`, num(row.paid)]));
  const share = (cohort, k, size) => (size ? Math.round((num(paid.get(`${cohort}:${k}`)) / size) * 100) : 0);
  return {
    columns: [col('cohort', 'شهر التسجيل'), col('size', 'عدد العملاء', 'number'), col('m0', 'دفع في نفس الشهر ٪', 'number'), col('m1', 'بعد شهر ٪', 'number'), col('m2', 'بعد شهرين ٪', 'number'), col('m3', 'بعد 3 شهور ٪', 'number')],
    rows: sizes.map(size => ({ cohort: size.cohort, size: num(size.n), m0: share(size.cohort, 0, num(size.n)), m1: share(size.cohort, 1, num(size.n)), m2: share(size.cohort, 2, num(size.n)), m3: share(size.cohort, 3, num(size.n)) })),
    notes: ['النسبة = عملاء الشهر ده اللي دفعوا فلوس كورسات أو مسارات في الشهر المذكور ÷ كل عملاء الشهر.'],
  };
}

async function branchComparison(tenantId, range) {
  const [performance, [expenses], [clients]] = await Promise.all([
    buildPerformance(tenantId, range),
    pool.query("SELECT COALESCE(NULLIF(b.branch_key, ''), e.branch_id) AS branch, COALESCE(SUM(COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0))), 0) AS expenses FROM expenses e LEFT JOIN branches b ON b.id = e.branch_id AND b.tenant_id = e.tenant_id WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND e.date >= ? AND e.date < ? GROUP BY 1",
      [tenantId, cairoDayStartUtc(range.from), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))]),
    pool.query("SELECT COALESCE(branch, 'OTHER') AS branch, COUNT(*) AS n FROM subscribers WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY 1",
      [tenantId, cairoDayStartUtc(range.from), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))]),
  ]);
  const spent = new Map(expenses.map(row => [String(row.branch).toUpperCase(), num(row.expenses)]));
  const clientsBy = new Map(clients.map(row => [row.branch, num(row.n)]));
  return {
    columns: [col('branch', 'الفرع'), col('received', 'ليدات', 'number'), col('converted', 'اتحول', 'number'), col('rate', 'التحويل ٪', 'number'), col('newClients', 'عملاء جدد', 'number'),
      col('revenue', 'مبيعات (ج)', 'money'), col('collections', 'تحصيل (ج)', 'money'), col('certificates', 'شهادات (ج)', 'money'), col('expenses', 'مصروفات (ج)', 'money'), col('net', 'الصافي (ج)', 'money')],
    rows: performance.branches.map(b => {
      const expense = Math.round(num(spent.get(b.branch)));
      return { branch: b.branch, received: b.received, converted: b.converted, rate: b.rate, newClients: num(clientsBy.get(b.branch)), revenue: b.revenue, collections: b.collections, certificates: b.certificates, expenses: expense, net: b.total - expense };
    }),
    notes: ['الصافي = مبيعات + تحصيل الكورسات − مصروفات الفرع (الشهادات منفصلة).'],
  };
}

async function instalmentAgeing(tenantId, range) {
  const today = range.to;
  const buckets = [['1–7 أيام', 1, 7], ['8–30 يوم', 8, 30], ['31–90 يوم', 31, 90], ['أكتر من 90 يوم', 91, 100000]];
  const sums = buckets.map(([, from, to]) => `SUM(DATEDIFF(?, e.due_date) BETWEEN ${from} AND ${to}) AS b${from}`).join(', ');
  const [[row]] = await pool.query(`SELECT ${sums}, COUNT(DISTINCT e.subscriber_id) AS clients FROM installment_entries e WHERE e.tenant_id = ? AND e.paid = 0 AND e.due_date < ? AND ${LIVE_CLIENT}`, [...buckets.map(() => today), tenantId, today]);
  return {
    columns: [col('label', 'مدة التأخير'), col('count', 'عدد الأقساط', 'number')],
    rows: buckets.map(([label, from]) => ({ label, count: num(row[`b${from}`]) })),
    notes: [`${num(row.clients)} عميل عليه قسط متأخر.`],
  };
}

// 5 Dec 2026, the owner: «تحميل لتقرير معين مفصل ... للمبيعات والاسترداد والتحصيل والدقي والاونلاين وخدمه العملاء وكل شئ». The detailed ones below are one row per
// payment, request, instalment or ticket, so the downloaded sheet is the whole list; a list stops at ROW_CAP and says so.
const ROW_CAP = 5000;
const capped = (rows, notes = [], more = 'صغّر الفترة عشان تشوف الباقي.') => ({ rows: rows.slice(0, ROW_CAP), notes: rows.length > ROW_CAP ? [...notes, `أول ${ROW_CAP} صف بس — ${more}`] : notes });
// [first day, the day after the last]: payments.date carries a time (a corrected one is at 12:00), so the last day is « < the day after », never « <= the last day ».
const dayRange = range => [range.from, addDaysToDateOnly(range.to, 1)];
const instantRange = range => [cairoDayStartUtc(range.from), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))];
const day = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
const BRANCH = BRANCH_LABELS_AR;
const TYPE = { COURSE: 'كورس', BUNDLE: 'مسار', TRACK: 'مسار', CERTIFICATE: 'شهادة', CONSULTATION: 'استشارة', CARNET: 'كارنيه', BOOK: 'كتاب' };
const PAYMENT_STATUS = { paid: 'مؤكدة', pending: 'بانتظار الاعتماد', failed: 'مرفوضة', refunded: 'مستردة' };

// Every payment of the period, confirmed or waiting, with its receipt number, item, rep and who recorded it. Refunds are the refunds report's.
async function paymentsDetailed(tenantId, range, where = '', label = '') {
  const [rows] = await pool.query(
    `SELECT p.date, p.income_no, p.status, p.payment_type, p.amount, p.currency, ${PAYMENT_EGP_SQL} AS egp, p.payment_method, p.transaction_id, p.branch, p.is_installment, p.staff_name,
            sub.client_code, sub.name, sub.phone, COALESCE(b.title, NULLIF(c.title_ar, ''), c.title, p.item_title) AS item, rep.name AS rep
       FROM payments p LEFT JOIN subscribers sub ON sub.id = p.subscriber_id AND sub.tenant_id = p.tenant_id LEFT JOIN leads l ON l.id = sub.lead_id AND l.tenant_id = sub.tenant_id
       LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
       LEFT JOIN staff rep ON rep.tenant_id = p.tenant_id AND rep.id = ${PAYMENT_REP_SQL}
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.amount > 0 AND COALESCE(p.source, '') <> 'refund' AND p.date >= ? AND p.date < ?${where}
      ORDER BY p.date, p.income_no LIMIT ${ROW_CAP + 1}`, [tenantId, ...dayRange(range)]);
  return {
    columns: [col('date', 'التاريخ'), col('receipt', 'رقم الإيصال'), col('code', 'كود العميل'), col('name', 'العميل'), col('phone', 'التليفون'), col('type', 'النوع'), col('item', 'البند'),
      col('kind', 'حجز / قسط'), col('amount', 'المبلغ'), col('egp', 'بالجنيه', 'money'), col('method', 'طريقة الدفع'), col('transfer', 'رقم التحويل'), col('branch', 'الفرع'),
      col('rep', 'السيلز'), col('by', 'سجّلها'), col('status', 'الحالة')],
    ...capped(rows.map(row => ({
      date: day(row.date), receipt: row.income_no || '', code: row.client_code || '', name: row.name || '', phone: row.phone || '', type: TYPE[String(row.payment_type || '').toUpperCase()] || row.payment_type || '',
      item: row.item || '', kind: paymentKindWord(row), amount: `${num(row.amount)} ${row.currency || 'EGP'}`, egp: Math.round(num(row.egp)), method: row.payment_method || '',
      transfer: row.transaction_id || '', branch: BRANCH[row.branch] || row.branch || '', rep: row.rep || '', by: row.staff_name || '', status: PAYMENT_STATUS[row.status || 'paid'] || row.status,
    })), label ? [label] : []),
  };
}

/** «حجز / قسط» is a course's or a track's; a certificate says «شهادة» or «قسط شهادة», anything else nothing (18 Dec 2026: a certificate payment read «حجز»). */
function paymentKindWord(row) {
  const type = String(row.payment_type || '').toUpperCase();
  if (type === 'CERTIFICATE') return num(row.is_installment) ? 'قسط شهادة' : 'شهادة';
  if (!type || ['COURSE', 'BUNDLE', 'OTHER'].includes(type)) return num(row.is_installment) ? 'قسط' : 'حجز';
  return '—';
}

const REFUND_STATUS = { PENDING: 'مستني', ESCALATED: 'اتصعّد للإدارة', APPROVED: 'اتوافق عليه', REFUNDED: 'اترد', REJECTED: 'اترفض', REFUND_APPROVED_KEPT: 'اتوافق والعميل كمّل' };
async function refundsDetailed(tenantId, range) {
  const [rows] = await pool.query(
    `SELECT r.created_at, r.status, r.amount, r.currency, r.refunded_amount, r.reason, r.decision_note, COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, r.course_item) AS course_item, r.resolved_at, r.created_by, s.client_code, s.name, s.phone, s.branch
       FROM refund_requests r LEFT JOIN subscribers s ON s.id = r.subscriber_id AND s.tenant_id = r.tenant_id
       LEFT JOIN courses c ON c.id = r.course_item AND c.tenant_id = r.tenant_id LEFT JOIN bundles b ON b.id = r.course_item AND b.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.deleted_at IS NULL AND r.created_at >= ? AND r.created_at < ? ORDER BY r.created_at LIMIT ${ROW_CAP + 1}`, [tenantId, ...instantRange(range)]);
  const refunded = rows.filter(row => row.status === 'REFUNDED').reduce((sum, row) => sum + num(row.refunded_amount || row.amount), 0);
  return {
    columns: [col('date', 'تاريخ الطلب'), col('code', 'كود العميل'), col('name', 'العميل'), col('phone', 'التليفون'), col('branch', 'الفرع'), col('item', 'الكورس'), col('amount', 'المطلوب'),
      col('refunded', 'اللي اترد', 'money'), col('status', 'الحالة'), col('reason', 'السبب'), col('decision', 'قرار الإدارة'), col('resolved', 'اتقفل في'), col('by', 'سجّله')],
    ...capped(rows.map(row => ({
      date: day(row.created_at), code: row.client_code || '', name: row.name || '', phone: row.phone || '', branch: BRANCH[row.branch] || row.branch || '', item: row.course_item || '',
      amount: `${num(row.amount)} ${row.currency || 'EGP'}`, refunded: num(row.refunded_amount), status: REFUND_STATUS[row.status] || row.status, reason: row.reason || '', decision: row.decision_note || '',
      resolved: day(row.resolved_at), by: row.created_by || '',
    })), [`${rows.length} طلب استرداد في الفترة، منهم ${rows.filter(row => row.status === 'REFUNDED').length} اترد بإجمالي ${Math.round(refunded)}.`]),
  };
}

// The instalments that are due and unpaid on the last day of the period, each with the client and who collects from them.
async function lateInstalments(tenantId, range) {
  const [rows] = await pool.query(
    // A client in the archive or deleted for good owes nothing on these lists (18 Dec 2026 live test: a purged client's instalments read as late debt with no
    // name); an instalment paid in part shows what it still asks for (lib/installmentMath.js entryOutstandingOf).
    `SELECT e.due_date, e.amount, e.seq, p.currency, p.title, p.paid_amounts, s.client_code, s.name, s.phone, s.branch, s.assigned_cs_name, DATEDIFF(?, e.due_date) AS late
       FROM installment_entries e JOIN installment_plans p ON p.id = e.plan_id AND p.tenant_id = e.tenant_id
       JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id AND s.deleted_at IS NULL
      WHERE e.tenant_id = ? AND e.paid = 0 AND e.due_date < ? AND COALESCE(p.status, '') <> 'cancelled' ORDER BY e.due_date LIMIT ${ROW_CAP + 1}`, [range.to, tenantId, range.to]);
  return {
    columns: [col('due', 'ميعاد القسط'), col('late', 'متأخر (يوم)', 'number'), col('code', 'كود العميل'), col('name', 'العميل'), col('phone', 'التليفون'), col('branch', 'الفرع'),
      col('plan', 'الخطة'), col('seq', 'رقم القسط', 'number'), col('amount', 'المبلغ'), col('collector', 'مسؤول التحصيل')],
    ...capped(rows.map(row => ({ due: day(row.due_date), late: num(row.late), code: row.client_code || '', name: row.name || '', phone: row.phone || '', branch: BRANCH[row.branch] || row.branch || '',
      plan: row.title || '', seq: num(row.seq) + 1, amount: `${entryOutstandingOf(row.amount, row.seq, row.paid_amounts)} ${row.currency || 'EGP'}`, collector: row.assigned_cs_name || '' })), [], 'الأقدم تأخيراً الأول.'),
  };
}

// Dokki: each round that was running in the period — its course, people, and the money its people paid in the period.
async function dokkiRounds(tenantId, range) {
  const [rows] = await pool.query(
    `SELECT r.code, r.day_of_week, r.time_slot, r.start_date, r.status, r.current_lecture, r.instructor_name, COALESCE(NULLIF(c.title_ar, ''), c.title) AS course,
            (SELECT COUNT(*) FROM daqqi_attendees a WHERE a.round_id = r.id AND a.tenant_id = r.tenant_id) AS people,
            (SELECT COALESCE(SUM(${PAYMENT_EGP_SQL}), 0) FROM payments p WHERE p.tenant_id = r.tenant_id AND p.deleted_at IS NULL AND p.status = 'paid' AND p.amount > 0 AND p.date >= ? AND p.date < ?
                AND p.course_id = r.course_id AND p.subscriber_id IN (SELECT a.subscriber_id FROM daqqi_attendees a WHERE a.round_id = r.id AND a.tenant_id = r.tenant_id)) AS egp
       FROM daqqi_rounds r LEFT JOIN courses c ON c.id = r.course_id AND c.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND COALESCE(r.branch, 'DAQQI') = 'DAQQI' AND r.start_date <= ? AND (r.status = 'ACTIVE' OR r.start_date >= ?)
      ORDER BY r.start_date`, [...dayRange(range), tenantId, range.to, addDaysToDateOnly(range.from, -120)]);
  return {
    columns: [col('code', 'الروند'), col('course', 'الكورس'), col('slot', 'الميعاد'), col('start', 'بدأ'), col('lecture', 'المحاضرة الحالية', 'number'), col('people', 'العملاء', 'number'),
      col('egp', 'فلوس الكورس في الفترة (ج)', 'money'), col('instructor', 'المحاضر'), col('status', 'الحالة')],
    rows: rows.map(row => ({ code: row.code, course: row.course || '', slot: `${row.day_of_week || ''} ${row.time_slot === 'MORNING' ? 'صباحي' : row.time_slot === 'EVENING' ? 'مسائي' : row.time_slot || ''}`.trim(),
      start: day(row.start_date), lecture: num(row.current_lecture), people: num(row.people), egp: Math.round(num(row.egp)), instructor: row.instructor_name || '', status: row.status === 'ACTIVE' ? 'شغال' : row.status })),
    notes: ['الفلوس = دفعات كورس الروند المؤكدة من عملاء الروند في الفترة (حجز وأقساط).'],
  };
}

// Online: each rep's confirmed money and clients in the period, the three online branches apart.
async function onlineByRep(tenantId, range) {
  const [rows] = await pool.query(
    `SELECT COALESCE(rep.name, 'من غير سيلز') AS rep, p.branch, COUNT(*) AS payments, SUM(COALESCE(p.is_installment, 0) = 0) AS bookings, COUNT(DISTINCT p.subscriber_id) AS clients, COALESCE(SUM(${PAYMENT_EGP_SQL}), 0) AS egp
       FROM payments p LEFT JOIN subscribers sub ON sub.id = p.subscriber_id AND sub.tenant_id = p.tenant_id LEFT JOIN leads l ON l.id = sub.lead_id AND l.tenant_id = sub.tenant_id
       LEFT JOIN staff rep ON rep.tenant_id = p.tenant_id AND rep.id = ${PAYMENT_REP_SQL}
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'paid' AND p.amount > 0 AND COALESCE(p.source, '') <> 'refund' AND p.branch LIKE 'ONLINE%' AND p.date >= ? AND p.date < ?
      GROUP BY 1, 2 ORDER BY egp DESC`, [tenantId, ...dayRange(range)]);
  return {
    columns: [col('rep', 'السيلز'), col('branch', 'الفرع'), col('bookings', 'حجوزات', 'number'), col('payments', 'كل الدفعات', 'number'), col('clients', 'عملاء', 'number'), col('egp', 'المبلغ (ج.م)', 'money')],
    rows: rows.map(row => ({ rep: row.rep, branch: BRANCH[row.branch] || row.branch, bookings: num(row.bookings), payments: num(row.payments), clients: num(row.clients), egp: Math.round(num(row.egp)) })),
    notes: ['كل الدفعات المؤكدة (كورسات وشهادات وغيرها) لعملاء كل سيلز في فروع الأونلاين.'],
  };
}

// Customer service: the tickets opened in the period by kind — how many, closed, still open, the first answer's time and the clients' rating.
async function ticketsByKind(tenantId, range) {
  const [rows] = await pool.query(
    `SELECT COALESCE(NULLIF(category, ''), 'من غير نوع') AS kind, COUNT(*) AS opened, SUM(status IN ('resolved', 'closed')) AS resolved, SUM(status NOT IN ('resolved', 'closed')) AS still_open,
            AVG(TIMESTAMPDIFF(MINUTE, created_at, first_response_at)) AS first_minutes, AVG(csat_score) AS csat, SUM(sla_breached = 1) AS late
       FROM support_tickets WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY 1 ORDER BY opened DESC`, [tenantId, ...instantRange(range)]);
  return {
    columns: [col('kind', 'النوع'), col('opened', 'اتفتح', 'number'), col('resolved', 'اتحل', 'number'), col('open', 'لسه مفتوح', 'number'), col('late', 'عدّى الوقت', 'number'),
      col('first', 'أول رد (ساعة)', 'number'), col('csat', 'تقييم العميل من 5', 'number')],
    rows: rows.map(row => ({ kind: CATEGORY_META[row.kind]?.label || row.kind, opened: num(row.opened), resolved: num(row.resolved), open: num(row.still_open), late: num(row.late),
      first: row.first_minutes == null ? null : Math.round(num(row.first_minutes) / 6) / 10, csat: row.csat == null ? null : Math.round(num(row.csat) * 10) / 10 })),
  };
}

const income = key => async (tenantId, range) => ({ columns: MONEY_COLS, rows: (await managementOf(tenantId, range)).income[key] });
const REPORTS = [
  { key: 'payments-detailed', group: 'sales', title: 'كل الدفعات بالتفصيل', description: 'كل دفعة في الفترة: رقم الإيصال، العميل، البند، المبلغ، طريقة الدفع، السيلز واللي سجّلها.', run: (tenantId, range) => paymentsDetailed(tenantId, range) },
  { key: 'online-by-rep', group: 'sales', title: 'الأونلاين — كل سيلز', description: 'فلوس وحجوزات وعملاء كل سيلز في فروع الأونلاين.', run: onlineByRep },
  { key: 'dokki-payments', group: 'dokki', title: 'الدقي — كل الدفعات', description: 'كل دفعة لعملاء الدقي في الفترة بالتفصيل.', run: (tenantId, range) => paymentsDetailed(tenantId, range, " AND p.branch = 'DAQQI'") },
  { key: 'dokki-rounds', group: 'dokki', title: 'الدقي — الروندات', description: 'كل روند شغال: الكورس، الميعاد، عدد العملاء، والفلوس اللي اتحصلت في الفترة.', run: dokkiRounds },
  { key: 'refunds-detailed', group: 'refunds', title: 'طلبات الاسترداد', description: 'كل طلب استرداد اتسجل في الفترة: العميل، الكورس، المبلغ، الحالة، السبب وقرار الإدارة.', run: refundsDetailed },
  { key: 'late-instalments', group: 'collections', title: 'الأقساط المتأخرة بالتفصيل', description: 'كل قسط فات ميعاده ومتدفعش لحد آخر يوم في الفترة، مع العميل ومسؤول التحصيل.', run: lateInstalments },
  { key: 'instalments-paid', group: 'collections', title: 'الأقساط اللي اتحصلت', description: 'كل دفعة قسط في الفترة بالتفصيل.', run: (tenantId, range) => paymentsDetailed(tenantId, range, ' AND p.is_installment = 1') },
  { key: 'tickets-by-kind', group: 'support', title: 'خدمة العملاء — التذاكر', description: 'التذاكر اللي اتفتحت في الفترة حسب النوع: اتحل، لسه مفتوح، وقت أول رد وتقييم العميل.', run: ticketsByKind },
  { key: 'daily-digest', group: 'operations', title: 'الملخص اليومي للإدارة', description: 'إيه اللي اتغير النهارده عن إمبارح وعن نفس اليوم الأسبوع اللي فات، وأي حاجة محتاجة تدخل.', run: dailyDigest },
  { key: 'branch-comparison', group: 'operations', title: 'مقارنة الفروع', description: 'كل فرع جنب التاني: ليدات، تحويل، عملاء جدد، مبيعات، تحصيل، مصروفات وصافي.', run: branchComparison },
  { key: 'cohort-retention', group: 'operations', title: 'احتفاظ العملاء بالشهور', description: 'من كل شهر تسجيل، كام في المية دفعوا في نفس الشهر وبعده بشهر وشهرين و3.', run: cohortRetention },
  { key: 'income-by-branch', group: 'finance', title: 'الدخل حسب الفرع', description: 'اللي اتدفع في الفترة لكل فرع، بالجنيه وقت الدفع.', run: income('byBranch') },
  { key: 'income-by-department', group: 'finance', title: 'الدخل حسب القسم', description: 'الدقي والتجمع والأونلاين كل واحد لوحده.', run: income('byDepartment') },
  { key: 'income-by-type', group: 'finance', title: 'الدخل حسب النوع', description: 'كورسات، شهادات، استشارات، كتب، كارنيهات — كل نوع لوحده.', run: income('byType') },
  { key: 'income-by-day', group: 'finance', title: 'الدخل يوم بيوم', description: 'مجموع كل يوم في الفترة.', run: async (tenantId, range) => ({
    columns: [col('day', 'اليوم'), col('payments', 'عدد الدفعات', 'number'), col('moneyEgp', 'المبلغ (ج.م)', 'money')], rows: (await managementOf(tenantId, range)).income.byDay }) },
  { key: 'installment-ageing', group: 'collections', title: 'تأخر الأقساط', description: 'الأقساط المتأخرة موزعة على مدة التأخير، لحد آخر يوم في الفترة.', run: instalmentAgeing },
  { key: 'collection-leaders', group: 'collections', title: 'أكتر تحصيل', description: 'مسؤولو التحصيل حسب الفلوس اللي حصّلوها في الفترة.', run: async (tenantId, range) => ({ columns: LEADER_COLS('المبلغ (ج.م)'), rows: leadersRows((await managementOf(tenantId, range)).leaders.collectionByMoney) }) },
  { key: 'sales-by-money', group: 'sales', title: 'أكتر سيلز حقق فلوس', description: 'ترتيب السيلز بالفلوس اللي اتسجلت باسمهم في الفترة.', run: async (tenantId, range) => ({ columns: LEADER_COLS('المبلغ (ج.م)'), rows: leadersRows((await managementOf(tenantId, range)).leaders.salesByMoney) }) },
  { key: 'sales-by-calls', group: 'sales', title: 'أكتر سيلز مكالمات', description: 'ترتيب السيلز بعدد المكالمات في الفترة.', run: async (tenantId, range) => ({ columns: LEADER_COLS('المكالمات'), rows: leadersRows((await managementOf(tenantId, range)).leaders.salesByCalls) }) },
  { key: 'top-courses', group: 'sales', title: 'أكتر 10 كورسات مبيعاً', description: 'الحجوزات والعملاء والفلوس لكل كورس أو مسار.', run: async (tenantId, range) => ({
    columns: [col('title', 'الكورس / المسار'), col('bookings', 'حجوزات', 'number'), col('clients', 'عملاء', 'number'), col('moneyEgp', 'المبلغ (ج.م)', 'money')], rows: (await managementOf(tenantId, range)).topCourses }) },
  { key: 'top-sources', group: 'marketing', title: 'أكتر مصادر جابت عملاء', description: 'الليدات من كل مصدر وكام منهم بقى عميل.', run: async (tenantId, range) => ({
    columns: [col('source', 'المصدر'), col('leads', 'ليدات', 'number'), col('converted', 'اتحولوا عملاء', 'number'), col('rate', 'النسبة ٪', 'number')], rows: (await managementOf(tenantId, range)).topSources }) },
  { key: 'staff-productivity', group: 'hr', title: 'إنتاجية الموظفين', description: 'إجراءات كل موظف في السيستم، ساعات نشاطه، والإجراءات في الساعة.', run: staffProductivity },
  { key: 'support-resolved', group: 'support', title: 'خدمة العملاء — مشاكل اتحلت', description: 'ترتيب فريق الخدمة بعدد المشاكل اللي اتحلت في الفترة.', run: async (tenantId, range) => ({ columns: LEADER_COLS('مشاكل اتحلت'), rows: leadersRows((await managementOf(tenantId, range)).leaders.supportByResolved) }) },
];
const byKey = new Map(REPORTS.map(report => [report.key, report]));

const catalog = () => REPORTS.map(({ key, group, title, description }) => ({ key, group, groupLabel: GROUPS[group], title, description }));

/** One report over a range: { key, group, title, description, from, to, columns, rows, notes }; null for a key that is no report. */
async function runReport(key, tenantId, range) {
  const report = byKey.get(key);
  if (!report) return null;
  const { columns, rows, notes = [] } = await report.run(tenantId, range);
  return { key, group: report.group, groupLabel: GROUPS[report.group], title: report.title, description: report.description, from: range.from, to: range.to, columns, rows, notes };
}

module.exports = { GROUPS, REPORTS, catalog, runReport };
