'use strict';

/**
 * «فريق وتقارير X» — ONE payload for every department's team page (18 Nov 2026, the owner: «كل الصفحات اللي زيها فريق وتقارير في كل الاقسام لازم تكون بنفس الشكل
 * والنمط ومتطوره لاقصي درجة»). Sales, online/collection, customer service and HR each answer the same shape, which one screen draws (admin/pages/dashboard/tabs/management/TeamHubPage.tsx):
 *
 *   { dept, title, from, to, previous: { from, to }, kpis: [{ key, label, value, format, change, sub, tone }],
 *     columns: [{ key, label, format, hint }], rows: [{ id, name, group, rank, drill, ...values, changes: {…} }], groups: [{ label, totals }], note }
 *
 * Every figure is added up by the database over every row of the period (never a first-500 list), against the stretch of the same length just before it, so each card
 * and each person reads with a trend. A figure a department has no record of is null («—»), not a zero.
 */
const { pool, cached } = require('./db');
const { addDaysToDateOnly, cairoDayStartUtc } = require('./dates');
const { buildTeamDailyReport, PAYMENT_EGP_SQL, PAYMENT_REP_SQL } = require('./teamDailyReport');
const { buildOnlineTeamReport, buildSupportTeamReport } = require('./teamReports');
const { salesPaymentSql } = require('./salesMoney');

const num = value => Number(value) || 0;
const round1 = value => Math.round(value * 10) / 10;
const pct = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : null);
const change = (now, before) => (before === null || before === undefined || before <= 0 ? null : Math.round(((now - before) / before) * 100));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;

function previousRange(from, to) {
  const days = daysBetween(from, to);
  const prevTo = addDaysToDateOnly(from, -1);
  return { from: addDaysToDateOnly(prevTo, -(days - 1)), to: prevTo };
}
const rank = (rows, key) => {
  const order = rows.map(row => row[key]).filter(value => value !== null && value !== undefined).sort((a, b) => b - a);
  rows.forEach(row => { row.rank = row[key] === null || row[key] === undefined || !(row[key] > 0) ? null : order.indexOf(row[key]) + 1; });
};
const kpi = (key, label, value, format, { before = null, sub = null, tone = null, goodWhenUp = true } = {}) =>
  ({ key, label, value, format, change: before === null ? null : change(value, before), sub, tone, goodWhenUp });

// ── المبيعات ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function salesExtras(db, { tenantId, from, to }) {
  const startUtc = cairoDayStartUtc(from); const endUtc = cairoDayStartUtc(addDaysToDateOnly(to, 1)); const dayAfter = addDaysToDateOnly(to, 1);
  const [money] = await db.query(
    `SELECT ${PAYMENT_REP_SQL} AS rep,
            SUM(CASE WHEN p.is_installment=0 THEN ${PAYMENT_EGP_SQL} ELSE 0 END) AS bookingsEgp,
            SUM(CASE WHEN p.is_installment=1 THEN ${PAYMENT_EGP_SQL} ELSE 0 END) AS installmentsEgp
       FROM payments p
       LEFT JOIN subscribers sub ON sub.id=p.subscriber_id AND sub.tenant_id=p.tenant_id
       LEFT JOIN leads l ON l.id=sub.lead_id AND l.tenant_id=sub.tenant_id
      WHERE p.tenant_id=? AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status='paid') AND ${salesPaymentSql('p')} AND p.date >= ? AND p.date < ?
      GROUP BY rep`, [tenantId, from, dayAfter]);
  // How long a rep takes to first reach a lead handed to them: minutes from the hand-over to the first logged contact (leads handed over in the period).
  const [response] = await db.query(
    `SELECT l.assigned_sales_id AS rep, AVG(TIMESTAMPDIFF(MINUTE, l.assigned_at, fc.first_at)) AS minutes
       FROM leads l
       JOIN (SELECT lead_id, MIN(date) AS first_at FROM communications WHERE tenant_id=? AND lead_id IS NOT NULL AND date >= ? GROUP BY lead_id) fc ON fc.lead_id=l.id
      WHERE l.tenant_id=? AND l.hidden=0 AND l.assigned_at >= ? AND l.assigned_at < ? AND fc.first_at >= l.assigned_at
      GROUP BY l.assigned_sales_id`, [tenantId, startUtc, tenantId, startUtc, endUtc]);
  const by = rows => new Map(rows.map(row => [String(row.rep || ''), row]));
  return { money: by(money), response: by(response) };
}

async function salesHub({ tenantId, from, to, today }) {
  const previous = previousRange(from, to);
  const [current, before, extras] = await Promise.all([
    buildTeamDailyReport({ tenantId, from, to, today }),
    cached(`figures:team-hub-sales-prev:${tenantId}:${previous.from}:${previous.to}`, 60 * 1000, () => buildTeamDailyReport({ tenantId, from: previous.from, to: previous.to, today })),
    salesExtras(pool, { tenantId, from, to }),
  ]);
  const beforeBy = new Map(before.reps.map(rep => [String(rep.id), rep]));
  const rows = current.reps.map(rep => {
    const id = String(rep.id);
    const money = extras.money.get(id) || {}; const prev = beforeBy.get(id) || {};
    const bookingsEgp = Math.round(num(money.bookingsEgp));
    return {
      id, name: rep.name, drill: rep.newLeads > 0,
      leadsReceived: rep.newLeads, contacted: rep.leadsContacted, contactRate: pct(rep.leadsContacted, rep.newLeads), calls: rep.calls,
      bookings: rep.bookings, conversion: pct(rep.bookings, rep.newLeads), salesEgp: bookingsEgp, collectedEgp: rep.moneyEgp,
      avgDeal: rep.bookings > 0 ? Math.round(bookingsEgp / rep.bookings) : null,
      responseMinutes: extras.response.get(id) ? Math.round(num(extras.response.get(id).minutes)) : null,
      followUpsDue: rep.followUpsDue, followUpsOverdue: rep.followUpsOverdue,
      changes: { leadsReceived: change(rep.newLeads, num(prev.newLeads)), bookings: change(rep.bookings, num(prev.bookings)), collectedEgp: change(rep.moneyEgp, num(prev.moneyEgp)) },
    };
  });
  rank(rows, 'collectedEgp');
  const t = current.team; const b = before.team;
  const totalSales = rows.reduce((sum, row) => sum + row.salesEgp, 0);
  const answered = rows.filter(row => row.responseMinutes !== null);
  return {
    kpis: [
      kpi('leads', 'ليدز دخلت', t.newLeads, 'int', { before: b.newLeads, sub: t.newLeadsUnassigned ? `${t.newLeadsUnassigned} مستنيين توزيع` : 'كلهم اتوزعوا' }),
      kpi('contacted', 'اتكلمنا مع', t.leadsContacted, 'int', { before: b.leadsContacted, sub: `${t.calls} مكالمة · ${t.whatsapp} واتساب` }),
      kpi('contactRate', 'نسبة التواصل', pct(t.leadsContacted, t.newLeads), 'pct', { before: pct(b.leadsContacted, b.newLeads) }),
      kpi('bookings', 'حجوزات', t.bookings, 'int', { before: b.bookings, sub: t.installments ? `+ ${t.installments} قسط` : 'بدون أقساط' }),
      kpi('conversion', 'حجوزات لكل 100 ليد', pct(t.bookings, t.newLeads), 'pct', { before: pct(b.bookings, b.newLeads), tone: 'indigo' }),
      kpi('salesEgp', 'مبيعات (حجوزات)', totalSales, 'egp', { tone: 'emerald' }),
      kpi('collectedEgp', 'اتحصّل', t.moneyEgp, 'egp', { before: b.moneyEgp, tone: 'emerald', sub: 'حجوزات وأقساط' }),
      kpi('avgDeal', 'متوسط الحجز', t.bookings > 0 ? Math.round(totalSales / t.bookings) : null, 'egp'),
      kpi('response', 'سرعة الرد على الليد', answered.length ? Math.round(answered.reduce((sum, row) => sum + row.responseMinutes, 0) / answered.length) : null, 'minutes', { goodWhenUp: false, sub: 'من التسليم لأول تواصل' }),
      kpi('overdue', 'متابعات متأخرة', t.followUpsOverdue, 'int', { tone: 'red', goodWhenUp: false, sub: `${t.followUpsDue} مستحقة في الفترة` }),
    ],
    columns: [
      { key: 'leadsReceived', label: 'ليدز استلمها', format: 'int', trend: true }, { key: 'contacted', label: 'اتكلم مع', format: 'int' }, { key: 'contactRate', label: 'نسبة التواصل', format: 'pct' },
      { key: 'bookings', label: 'حجوزات', format: 'int', trend: true }, { key: 'conversion', label: 'حجوزات لكل 100 ليد', format: 'pct' }, { key: 'salesEgp', label: 'المبيعات', format: 'egp' },
      { key: 'collectedEgp', label: 'اتحصّل', format: 'egp', trend: true }, { key: 'avgDeal', label: 'متوسط الحجز', format: 'egp' },
      { key: 'responseMinutes', label: 'سرعة الرد', format: 'minutes' }, { key: 'followUpsOverdue', label: 'متابعات متأخرة', format: 'int', bad: true },
    ],
    rows,
    note: 'نسبة التواصل = الليدز اللي اتكلمنا معاها ÷ اللي استلمها. حجوزات لكل 100 ليد = الحجوزات ÷ الليدز اللي دخلت في الفترة (ممكن تعدّي 100 لو الحجوزات من ليدز أقدم). سرعة الرد بالدقايق من تسليم الليد لأول مكالمة أو رسالة مسجلة. المكالمات من «سجل التواصل» اللي الموظف بيسجله.',
    previous,
  };
}

// ── الأونلاين (التحصيل) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function onlineHub({ tenantId, from, to, today }) {
  const previous = previousRange(from, to);
  const [current, before] = await Promise.all([
    buildOnlineTeamReport({ tenantId, from, to, today }),
    cached(`figures:team-hub-online-prev:${tenantId}:${previous.from}:${previous.to}`, 60 * 1000, () => buildOnlineTeamReport({ tenantId, from: previous.from, to: previous.to, today })),
  ]);
  const beforeBy = new Map(before.rows.map(row => [String(row.id), row]));
  const rows = current.rows.map(row => {
    const prev = beforeBy.get(String(row.id)) || {};
    const contacts = row.calls + row.whatsapp + row.followUps;
    return {
      id: row.id, name: row.name, drill: false,
      clients: row.clients, received: row.received, contacts, reached: row.reached, payments: row.payments, installments: row.installments,
      collectedEgp: row.collectedEgp, certificatesEgp: row.certificatesEgp, pendingReview: row.pendingReview,
      changes: { collectedEgp: change(row.collectedEgp, num(prev.collectedEgp)), contacts: change(contacts, num(prev.calls) + num(prev.whatsapp) + num(prev.followUps)) },
    };
  });
  rank(rows, 'collectedEgp');
  const t = current.totals; const b = before.totals;
  return {
    kpis: [
      kpi('clients', 'عملاء الفريق', t.clients, 'int'),
      kpi('received', 'اتوزعوا في الفترة', t.received, 'int', { before: b.received }),
      kpi('contacts', 'تواصل', t.calls + t.whatsapp, 'int', { before: b.calls + b.whatsapp, sub: `${t.reached} عميل اتكلم` }),
      kpi('payments', 'دفعات اتحصّلت', t.payments, 'int', { before: b.payments }),
      kpi('collectedEgp', 'اتحصّل', t.collectedEgp, 'egp', { before: b.collectedEgp, tone: 'emerald', sub: `منه شهادات ${t.certificatesEgp.toLocaleString('en-US')} ج` }),
      kpi('onlineMoney', 'كل دخل الأونلاين', t.onlineMoneyEgp, 'egp', { before: b.onlineMoneyEgp }),
    ],
    columns: [
      { key: 'clients', label: 'عملاء مسئول عنهم', format: 'int' }, { key: 'received', label: 'اتسلموا في الفترة', format: 'int' }, { key: 'contacts', label: 'تواصل', format: 'int', trend: true },
      { key: 'reached', label: 'عملاء اتكلموا', format: 'int' }, { key: 'payments', label: 'دفعات', format: 'int' }, { key: 'installments', label: 'أقساط', format: 'int' },
      { key: 'collectedEgp', label: 'اللي اتحصّل', format: 'egp', trend: true }, { key: 'certificatesEgp', label: 'منه شهادات', format: 'egp' }, { key: 'pendingReview', label: 'مستنية مراجعة', format: 'int', bad: true },
    ],
    rows,
    note: 'التحصيل بيتحسب لمسئول التحصيل بتاع العميل. المكالمات والواتساب من «سجل التواصل».',
    previous,
  };
}

// ── خدمة العملاء ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function supportHub({ tenantId, from, to, today }) {
  const previous = previousRange(from, to);
  const [current, before] = await Promise.all([
    buildSupportTeamReport({ tenantId, from, to, today }),
    cached(`figures:team-hub-support-prev:${tenantId}:${previous.from}:${previous.to}`, 60 * 1000, () => buildSupportTeamReport({ tenantId, from: previous.from, to: previous.to, today })),
  ]);
  const beforeBy = new Map(before.rows.map(row => [String(row.id), row]));
  const rows = current.rows.map(row => {
    const prev = beforeBy.get(String(row.id)) || {};
    const contacts = row.calls + row.whatsapp + row.replies;
    return {
      id: row.id, name: row.name, drill: false,
      contacts, clientsReviewed: row.clientsReviewed, problemsResolved: row.problemsResolved, replies: row.replies, certificatesHandled: row.certificatesHandled,
      ratings: row.ratings, ratingAvg: row.ratingAvg, refundsEscalated: row.refundsEscalated,
      changes: { problemsResolved: change(row.problemsResolved, num(prev.problemsResolved)), contacts: change(contacts, num(prev.calls) + num(prev.whatsapp) + num(prev.replies)) },
    };
  });
  rank(rows, 'problemsResolved');
  const t = current.totals; const b = before.totals;
  return {
    kpis: [
      kpi('opened', 'مشاكل جديدة', t.problemsOpened, 'int', { before: b.problemsOpened }),
      kpi('resolved', 'اتحلت', t.problemsResolved, 'int', { before: b.problemsResolved, tone: 'emerald' }),
      kpi('open', 'لسه مفتوحة', t.problemsOpen, 'int', { tone: 'red', goodWhenUp: false }),
      kpi('certs', 'شهادات اتطلبت', t.certificatesRequested, 'int', { before: b.certificatesRequested, sub: `${t.certificatesIssued} اتصدرت · ${t.certificatesWaiting} مستنية` }),
      kpi('refunds', 'طلبات استرداد', t.refundsRequested, 'int', { before: b.refundsRequested, sub: `${t.refundsWaiting} مستنية` }),
      kpi('score', 'تقييم العملاء', t.surveyScore, 'rating', { before: b.surveyScore, sub: `${t.surveysAnswered} رد من ${t.surveysSent}` }),
    ],
    columns: [
      { key: 'contacts', label: 'تواصل (مكالمات وردود)', format: 'int', trend: true }, { key: 'clientsReviewed', label: 'عملاء راجعهم', format: 'int' },
      { key: 'problemsResolved', label: 'مشاكل حلها', format: 'int', trend: true }, { key: 'replies', label: 'ردود على مشاكل', format: 'int' },
      { key: 'certificatesHandled', label: 'شهادات اشتغل عليها', format: 'int' }, { key: 'ratings', label: 'تقييمات العملاء', format: 'int' },
      { key: 'ratingAvg', label: 'متوسط التقييم', format: 'rating' }, { key: 'refundsEscalated', label: 'استردادات رفعها', format: 'int' },
    ],
    rows,
    note: 'المكالمات والواتساب من «سجل التواصل». الحل والردود من تذاكر الدعم.',
    previous,
  };
}

// ── الموارد البشرية ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function hrFigures(db, { tenantId, from, to }) {
  const [attendance] = await db.query(
    `SELECT a.staff_id AS id,
            SUM(a.status IN ('PRESENT', 'REMOTE', 'HALF_DAY', 'LATE')) AS presentDays,
            SUM(a.status = 'LATE' OR a.late_minutes > 0) AS lateDays, COALESCE(SUM(a.late_minutes), 0) AS lateMinutes,
            SUM(a.status = 'ABSENT') AS absentDays, SUM(a.status = 'LEAVE') AS leaveDays,
            COALESCE(SUM(a.deduction_days), 0) AS deductionDays, COALESCE(SUM(a.overtime_days), 0) AS overtimeDays
       FROM attendance_logs a WHERE a.tenant_id=? AND a.date >= ? AND a.date <= ? GROUP BY a.staff_id`, [tenantId, from, to]);
  const [leaves] = await db.query(
    `SELECT l.staff_id AS id, COUNT(*) AS requests, COALESCE(SUM(l.status = 'PENDING'), 0) AS pending
       FROM leaves l WHERE l.tenant_id=? AND l.start_date <= ? AND l.end_date >= ? AND l.status IN ('PENDING', 'APPROVED') GROUP BY l.staff_id`, [tenantId, to, from]);
  const [payroll] = await db.query(
    `SELECT i.staff_id AS id, SUM(i.net_salary) AS net, SUM(i.late_deductions + i.absence_deductions + i.other_deductions) AS deductions, SUM(i.commission + i.bonus) AS extras
       FROM payroll_items i JOIN payroll_runs r ON r.id = i.payroll_run_id AND r.tenant_id = ? AND r.status <> 'CANCELLED'
      WHERE i.tenant_id = ? AND STR_TO_DATE(CONCAT(r.year, '-', LPAD(r.month, 2, '0'), '-01'), '%Y-%m-%d') BETWEEN ? AND ?
      GROUP BY i.staff_id`, [tenantId, tenantId, `${from.slice(0, 7)}-01`, to]);
  const [people] = await db.query(
    `SELECT s.id, s.name, COALESCE(d.name, 'من غير قسم') AS department FROM staff s LEFT JOIN hr_departments d ON d.id = s.department_id AND d.tenant_id = s.tenant_id
      WHERE s.tenant_id = ? AND s.is_active = 1 AND s.deleted_at IS NULL ORDER BY d.name, s.name`, [tenantId]);
  const by = rows => new Map(rows.map(row => [String(row.id), row]));
  return { attendance: by(attendance), leaves: by(leaves), payroll: by(payroll), people };
}

async function hrHub({ tenantId, from, to }) {
  const previous = previousRange(from, to);
  const [now, before] = await Promise.all([hrFigures(pool, { tenantId, from, to }), hrFigures(pool, { tenantId, from: previous.from, to: previous.to })]);
  const rows = now.people.map(person => {
    const a = now.attendance.get(String(person.id)) || {}; const l = now.leaves.get(String(person.id)) || {}; const p = now.payroll.get(String(person.id));
    const prev = before.attendance.get(String(person.id)) || {};
    return {
      id: person.id, name: person.name, group: person.department, drill: true,
      presentDays: num(a.presentDays), lateDays: num(a.lateDays), lateMinutes: num(a.lateMinutes), absentDays: num(a.absentDays), leaveDays: num(a.leaveDays),
      leaveRequests: num(l.requests), deductionDays: round1(num(a.deductionDays)), overtimeDays: round1(num(a.overtimeDays)),
      netSalary: p ? Math.round(num(p.net)) : null, deductions: p ? Math.round(num(p.deductions)) : null,
      changes: { absentDays: change(num(a.absentDays), num(prev.absentDays)), lateMinutes: change(num(a.lateMinutes), num(prev.lateMinutes)) },
    };
  });
  const sum = (key, list = rows) => list.reduce((total, row) => total + (row[key] || 0), 0);
  const prevSum = key => [...before.attendance.values()].reduce((total, row) => total + num(row[key]), 0);
  const groups = [...new Set(rows.map(row => row.group))].map(label => {
    const list = rows.filter(row => row.group === label);
    return { label, totals: { presentDays: sum('presentDays', list), lateDays: sum('lateDays', list), lateMinutes: sum('lateMinutes', list), absentDays: sum('absentDays', list), leaveDays: sum('leaveDays', list), netSalary: list.some(row => row.netSalary !== null) ? sum('netSalary', list) : null } };
  });
  return {
    kpis: [
      kpi('staff', 'موظفين شغالين', rows.length, 'int'),
      kpi('present', 'أيام حضور', sum('presentDays'), 'int', { before: prevSum('presentDays'), tone: 'emerald' }),
      kpi('late', 'أيام تأخير', sum('lateDays'), 'int', { before: prevSum('lateDays'), goodWhenUp: false, sub: `${sum('lateMinutes').toLocaleString('en-US')} دقيقة` }),
      kpi('absent', 'أيام غياب', sum('absentDays'), 'int', { before: prevSum('absentDays'), tone: 'red', goodWhenUp: false }),
      kpi('leave', 'أيام إجازة', sum('leaveDays'), 'int', { before: prevSum('leaveDays'), sub: `${sum('leaveRequests')} طلب إجازة` }),
      kpi('deductions', 'أيام خصم', sum('deductionDays'), 'int', { goodWhenUp: false, tone: 'red' }),
      kpi('payroll', 'صافي المرتبات', rows.some(row => row.netSalary !== null) ? sum('netSalary') : null, 'egp', { sub: rows.some(row => row.deductions !== null) ? `خصومات ${sum('deductions').toLocaleString('en-US')} ج` : 'مفيش مسير في الفترة' }),
    ],
    columns: [
      { key: 'presentDays', label: 'أيام حضور', format: 'int' }, { key: 'lateDays', label: 'أيام تأخير', format: 'int', bad: true }, { key: 'lateMinutes', label: 'دقايق تأخير', format: 'int', trend: true, bad: true },
      { key: 'absentDays', label: 'أيام غياب', format: 'int', trend: true, bad: true }, { key: 'leaveDays', label: 'أيام إجازة', format: 'int' }, { key: 'leaveRequests', label: 'طلبات إجازة', format: 'int' },
      { key: 'deductionDays', label: 'أيام خصم', format: 'int', bad: true }, { key: 'overtimeDays', label: 'أيام إضافي', format: 'int' },
      { key: 'netSalary', label: 'صافي المرتب', format: 'egp' }, { key: 'deductions', label: 'خصومات المرتب', format: 'egp', bad: true },
    ],
    rows, groups,
    note: 'من سجل الحضور وطلبات الإجازة ومسيرات المرتبات (المسير بيظهر للشهور اللي فيها الفترة).',
    previous,
  };
}

/** The days behind a person's figures — the list a row opens. [{ day, text }] */
async function personDrill(dept, { tenantId, personId, from, to }) {
  if (dept === 'hr') {
    const [rows] = await pool.query(
      `SELECT a.date, a.status, a.late_minutes, a.deduction_days, a.notes FROM attendance_logs a
        WHERE a.tenant_id=? AND a.staff_id=? AND a.date >= ? AND a.date <= ? AND (a.status IN ('LATE', 'ABSENT', 'LEAVE', 'HALF_DAY') OR a.late_minutes > 0 OR a.deduction_days > 0)
        ORDER BY a.date DESC LIMIT 100`, [tenantId, personId, from, to]);
    const WORD = { LATE: 'اتأخر', ABSENT: 'غاب', LEAVE: 'إجازة', HALF_DAY: 'نص يوم', PRESENT: 'حضر', REMOTE: 'شغل من البيت' };
    return rows.map(row => ({
      day: row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date).slice(0, 10),
      text: [WORD[row.status] || 'حضر', num(row.late_minutes) ? `${num(row.late_minutes)} دقيقة تأخير` : null, num(row.deduction_days) ? `خصم ${num(row.deduction_days)} يوم` : null, row.notes || null].filter(Boolean).join(' — '),
    }));
  }
  if (dept === 'sales') {
    const startUtc = cairoDayStartUtc(from); const endUtc = cairoDayStartUtc(addDaysToDateOnly(to, 1));
    const [rows] = await pool.query(
      `SELECT l.name, l.phone, l.status, l.assigned_at, (SELECT MIN(c.date) FROM communications c WHERE c.tenant_id=l.tenant_id AND c.lead_id=l.id AND c.date >= l.assigned_at) AS first_contact
         FROM leads l WHERE l.tenant_id=? AND l.hidden=0 AND l.assigned_sales_id=? AND l.assigned_at >= ? AND l.assigned_at < ? ORDER BY l.assigned_at DESC LIMIT 100`, [tenantId, personId, startUtc, endUtc]);
    return rows.map(row => ({
      day: row.assigned_at instanceof Date ? row.assigned_at.toISOString().slice(0, 10) : String(row.assigned_at).slice(0, 10),
      text: `${row.name || row.phone || 'ليد'} — ${row.first_contact ? 'اتكلم معاه' : 'لسه ما اتكلمش معاه'}`,
    }));
  }
  return [];
}

const HUBS = {
  sales: { title: 'فريق وتقارير المبيعات', build: salesHub },
  online: { title: 'فريق وتقارير الأونلاين والتحصيل', build: onlineHub },
  support: { title: 'فريق وتقارير خدمة العملاء', build: supportHub },
  hr: { title: 'فريق وتقارير الموارد البشرية', build: hrHub },
};

async function buildTeamHub(dept, { tenantId, from, to, today }) {
  const hub = HUBS[dept];
  if (!hub) return null;
  const built = await hub.build({ tenantId, from, to, today });
  return { dept, title: hub.title, from, to, ...built };
}

module.exports = { HUBS, buildTeamHub, personDrill, previousRange };
