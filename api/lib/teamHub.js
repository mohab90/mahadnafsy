'use strict';

const { lateClients, lateFigures } = require('./unpaidClients');

/**
 * «تقارير وأداء الفريق» — ONE payload for every department's team page (18 Nov 2026, the owner: «كل الصفحات اللي زيها فريق وتقارير في كل الاقسام لازم تكون بنفس الشكل
 * والنمط ومتطوره لاقصي درجة»; 25 Nov 2026: «… يبقوا كلهم بتصميم مميز زي بعض زي تصميم الحسابات ولوحة الادارة, ومش عاوز يبقي فيها تابات كتير»). Sales, online/collection,
 * customer service, HR, the two physical branches and marketing each answer the same shape, which one kit draws (admin/components/reports):
 *
 *   { dept, title, from, to, previous: { from, to }, kpis: [{ key, label, value, format, change, sub, tone }],
 *     columns: [{ key, label, format, trend, bad }], rows: [{ id, name, group, rank, drill, ...values, changes: {…} }], groups: [{ label, totals }], note,
 *     rowLabel, podiumKey, alerts: [{ key, tone, text, to }], series: { label, unit, format, points: [{ key, value, second }] }, breakdowns: [{ key, title, format, rows }] }
 *
 * Every figure is added up by the database over every row of the period (never a first-500 list), against the stretch of the same length just before it, so each card
 * and each person reads with a trend. A figure a department has no record of is null («—»), not a zero. Customer service carries no money of the institute (the owner,
 * 25 Nov 2026).
 */
const { pool, cached } = require('./db');
const { addDaysToDateOnly, cairoDayStartUtc, sqlCairoWall } = require('./dates');
const { buildTeamDailyReport, PAYMENT_EGP_SQL, PAYMENT_REP_SQL } = require('./teamDailyReport');
const { buildOnlineTeamReport, buildSupportTeamReport } = require('./teamReports');
const { salesPaymentSql } = require('./salesMoney');
const { buildStaffTargetBoard } = require('./staffTargetBoard');
const { leadSourceLabel } = require('./leadSourceLabels');
const { CONVERTED_SQL } = require('./leadStatuses');
const { num, round1, pct, change, previousRange, rank, kpi, daySeries, alertIf } = require('./teamHubKit');
const { branchHub } = require('./teamHubBranch');
const { marketingHub } = require('./teamHubMarketing');

/** Each employee's achievement of THEIR OWN target in the month the period ends in (lib/staffTargetBoard.js), by id. */
async function targetsOf(tenantId, to, kinds) {
  const board = await buildStaffTargetBoard(tenantId, { month: to.slice(0, 7), onlyKinds: kinds }).catch(() => null);
  return new Map((board?.rows || []).map(row => [String(row.id), row]));
}

// ── المبيعات ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function salesExtras(db, { tenantId, from, to }) {
  const startUtc = cairoDayStartUtc(from); const endUtc = cairoDayStartUtc(addDaysToDateOnly(to, 1)); const dayAfter = addDaysToDateOnly(to, 1);
  const [[money], [response], [refunds], [line], [sources], [courses], [statuses]] = await Promise.all([
    db.query(
      `SELECT ${PAYMENT_REP_SQL} AS rep,
              SUM(CASE WHEN p.is_installment=0 THEN ${PAYMENT_EGP_SQL} ELSE 0 END) AS bookingsEgp,
              SUM(CASE WHEN p.is_installment=1 THEN ${PAYMENT_EGP_SQL} ELSE 0 END) AS installmentsEgp
         FROM payments p
         LEFT JOIN subscribers sub ON sub.id=p.subscriber_id AND sub.tenant_id=p.tenant_id
         LEFT JOIN leads l ON l.id=sub.lead_id AND l.tenant_id=sub.tenant_id
        WHERE p.tenant_id=? AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status='paid') AND ${salesPaymentSql('p')} AND p.date >= ? AND p.date < ?
        GROUP BY rep`, [tenantId, from, dayAfter]),
    // How long a rep takes to first reach a lead handed to them: minutes from the hand-over to the first logged contact (leads handed over in the period).
    db.query(
      `SELECT l.assigned_sales_id AS rep, AVG(TIMESTAMPDIFF(MINUTE, l.assigned_at, fc.first_at)) AS minutes
         FROM leads l
         JOIN (SELECT lead_id, MIN(date) AS first_at FROM communications WHERE tenant_id=? AND lead_id IS NOT NULL AND date >= ? GROUP BY lead_id) fc ON fc.lead_id=l.id
        WHERE l.tenant_id=? AND l.hidden=0 AND l.assigned_at >= ? AND l.assigned_at < ? AND fc.first_at >= l.assigned_at
        GROUP BY l.assigned_sales_id`, [tenantId, startUtc, tenantId, startUtc, endUtc]),
    // A refund paid out of a box is its own negative row carrying the booking rep (24 Nov 2026, lib/refunds.js): it comes off their sales in the month it is paid out.
    db.query(
      `SELECT p.staff_id AS rep, COUNT(*) AS n, -SUM(${PAYMENT_EGP_SQL}) AS egp
         FROM payments p WHERE p.tenant_id=? AND p.deleted_at IS NULL AND p.source='refund' AND p.date >= ? AND p.date < ?
        GROUP BY p.staff_id`, [tenantId, from, dayAfter]),
    db.query(
      `SELECT DATE_FORMAT(p.date, '%Y-%m-%d') AS k, SUM(${PAYMENT_EGP_SQL}) AS v
         FROM payments p WHERE p.tenant_id=? AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status='paid') AND ${salesPaymentSql('p')} AND p.date >= ? AND p.date < ?
        GROUP BY k`, [tenantId, from, dayAfter]),
    db.query(
      `SELECT COALESCE(NULLIF(l.source, ''), 'غير محدد') AS source, COUNT(*) AS leads, SUM(l.status IN ${CONVERTED_SQL}) AS converted
         FROM leads l WHERE l.tenant_id=? AND l.hidden=0 AND l.created_at >= ? AND l.created_at < ? GROUP BY 1`, [tenantId, startUtc, endUtc]),
    db.query(
      `SELECT COALESCE(c.title_ar, c.title, NULLIF(p.item_title, ''), 'غير محدد') AS title, COUNT(*) AS n, SUM(${PAYMENT_EGP_SQL}) AS egp
         FROM payments p LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
        WHERE p.tenant_id=? AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status='paid') AND ${salesPaymentSql('p')} AND p.amount > 0 AND p.date >= ? AND p.date < ?
        GROUP BY title ORDER BY egp DESC LIMIT 6`, [tenantId, from, dayAfter]),
    db.query(
      `SELECT LOWER(COALESCE(NULLIF(l.status, ''), 'new')) AS status, COUNT(*) AS n
         FROM leads l WHERE l.tenant_id=? AND l.hidden=0 AND l.created_at >= ? AND l.created_at < ? GROUP BY 1 ORDER BY n DESC`, [tenantId, startUtc, endUtc]),
  ]);
  const by = rows => new Map(rows.map(row => [String(row.rep || ''), row]));
  return { money: by(money), response: by(response), refunds: by(refunds), line, sources: mergeSources(sources), courses, statuses };
}

// A lead's state in the words of the leads screen (admin/pages/dashboard/tabs/leadUtils.ts STATUS_CFG).
const LEAD_STATUS = {
  new: 'جديد', contacted: 'تم التواصل', interested: 'مهتم', interested_booking: 'مهتم بالحجز', interested_followup: 'مهتم ومتابعة', postpone_month: 'هيأجل أكثر من شهر',
  no_answer: 'لا يرد', no_answer_wa: 'لا يرد / واتس أرسل', no_answer_nowa: 'لا يرد / مفيش واتس', wrong_number: 'الرقم غلط / مقفول', with_colleague: 'مع زميل آخر',
  not_interested: 'غير مهتم', not_interested_hidden: 'غير مهتم / مخفي', closed: 'مغلق', converted: 'تحول لمشترك', won: 'تحول لمشترك', lost: 'مفقود',
};

/** The lead sources by their Arabic names: spellings of one source added together, the biggest first. */
function mergeSources(rows) {
  const merged = new Map();
  for (const row of rows) {
    const label = leadSourceLabel(row.source);
    const entry = merged.get(label) || { label, leads: 0, converted: 0 };
    entry.leads += num(row.leads); entry.converted += num(row.converted);
    merged.set(label, entry);
  }
  return [...merged.values()].sort((a, b) => b.leads - a.leads);
}

/** The leads of the period by state, two spellings of one state added together. */
function statusRows(rows) {
  const merged = new Map();
  for (const row of rows) { const label = LEAD_STATUS[row.status] || 'أخرى'; merged.set(label, (merged.get(label) || 0) + num(row.n)); }
  return [...merged.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 10);
}

async function salesHub({ tenantId, from, to, today }) {
  const previous = previousRange(from, to);
  const [current, before, extras, targets] = await Promise.all([
    buildTeamDailyReport({ tenantId, from, to, today }),
    cached(`figures:team-hub-sales-prev:${tenantId}:${previous.from}:${previous.to}`, 60 * 1000, () => buildTeamDailyReport({ tenantId, from: previous.from, to: previous.to, today })),
    salesExtras(pool, { tenantId, from, to }),
    targetsOf(tenantId, to, ['sales']),
  ]);
  const beforeBy = new Map(before.reps.map(rep => [String(rep.id), rep]));
  const rows = current.reps.map(rep => {
    const id = String(rep.id);
    const money = extras.money.get(id) || {}; const prev = beforeBy.get(id) || {}; const target = targets.get(id);
    const bookingsEgp = Math.round(num(money.bookingsEgp));
    const refund = extras.refunds.get(id);
    return {
      id, name: rep.name, drill: rep.newLeads > 0,
      leadsReceived: rep.newLeads, contacted: rep.leadsContacted, contactRate: pct(rep.receivedContacted, rep.newLeads), calls: rep.calls,
      bookings: rep.bookings, conversion: pct(rep.bookings, rep.newLeads), salesEgp: bookingsEgp, collectedEgp: rep.moneyEgp,
      refundsEgp: refund ? Math.round(num(refund.egp)) : 0,
      targetPct: target && target.pct !== null ? target.pct : null,
      avgDeal: rep.bookings > 0 ? Math.round(bookingsEgp / rep.bookings) : null,
      responseMinutes: extras.response.get(id) ? Math.round(num(extras.response.get(id).minutes)) : null,
      followUpsDue: rep.followUpsDue, followUpsOverdue: rep.followUpsOverdue,
      changes: { leadsReceived: change(rep.newLeads, num(prev.newLeads)), bookings: change(rep.bookings, num(prev.bookings)), collectedEgp: change(rep.moneyEgp, num(prev.moneyEgp)) },
    };
  });
  rank(rows, 'collectedEgp');
  const t = current.team; const b = before.team;
  const totalSales = rows.reduce((sum, row) => sum + row.salesEgp, 0);
  const totalRefunds = rows.reduce((sum, row) => sum + row.refundsEgp, 0);
  const answered = rows.filter(row => row.responseMinutes !== null);
  const behind = [...targets.values()].filter(row => row.status === 'behind').length;
  return {
    kpis: [
      kpi('leads', 'ليدز دخلت', t.newLeads, 'int', { before: b.newLeads, sub: t.newLeadsUnassigned ? `${t.newLeadsUnassigned} مستنيين توزيع` : 'كلهم اتوزعوا' }),
      kpi('contacted', 'ليدز اتكلمنا معاها في الفترة', t.leadsContacted, 'int', { before: b.leadsContacted, sub: `جديدة وقديمة · ${t.calls} مكالمة · ${t.whatsapp} واتساب` }),
      kpi('contactRate', 'نسبة التواصل', pct(t.receivedContacted, t.receivedLeads), 'pct', { before: pct(b.receivedContacted, b.receivedLeads), sub: `${t.receivedContacted} من ${t.receivedLeads} ليد اتوزعت في الفترة` }),
      kpi('bookings', 'حجوزات', t.bookings, 'int', { before: b.bookings, sub: t.installments ? `+ ${t.installments} قسط` : 'بدون أقساط' }),
      kpi('conversion', 'حجوزات لكل 100 ليد', pct(t.bookings, t.newLeads), 'pct', { before: pct(b.bookings, b.newLeads), tone: 'indigo' }),
      kpi('salesEgp', 'مبيعات (حجوزات)', totalSales, 'egp', { tone: 'emerald', sub: totalRefunds ? `اتخصم منها استرداد ${totalRefunds.toLocaleString('en-US')} ج` : 'مفيش استردادات' }),
      kpi('collectedEgp', 'اتحصّل', t.moneyEgp, 'egp', { before: b.moneyEgp, tone: 'emerald', sub: 'حجوزات وأقساط' }),
      kpi('avgDeal', 'متوسط الحجز', t.bookings > 0 ? Math.round(totalSales / t.bookings) : null, 'egp'),
      kpi('response', 'سرعة الرد على الليد', answered.length ? Math.round(answered.reduce((sum, row) => sum + row.responseMinutes, 0) / answered.length) : null, 'minutes', { goodWhenUp: false, sub: 'من التسليم لأول تواصل' }),
      kpi('overdue', 'متابعات متأخرة', t.followUpsOverdue, 'int', { tone: 'red', goodWhenUp: false, sub: `فات ميعادها قبل النهارده · ${t.followUpsDue} مستحقة في الفترة` }),
    ],
    columns: [
      { key: 'leadsReceived', label: 'ليدز استلمها', format: 'int', trend: true }, { key: 'contactRate', label: 'نسبة التواصل', format: 'pct' },
      { key: 'bookings', label: 'حجوزات', format: 'int', trend: true }, { key: 'conversion', label: 'حجوزات لكل 100 ليد', format: 'pct' }, { key: 'salesEgp', label: 'المبيعات', format: 'egp' },
      { key: 'collectedEgp', label: 'اتحصّل', format: 'egp', trend: true }, { key: 'refundsEgp', label: 'استرداد اتخصم', format: 'egp', bad: true },
      { key: 'targetPct', label: 'من تارجت الشهر', format: 'pct' }, { key: 'avgDeal', label: 'متوسط الحجز', format: 'egp' },
      { key: 'responseMinutes', label: 'سرعة الرد', format: 'minutes' }, { key: 'followUpsOverdue', label: 'متابعات متأخرة', format: 'int', bad: true },
    ],
    rows,
    podiumKey: 'collectedEgp',
    alerts: [
      ...alertIf(t.newLeadsUnassigned, { key: 'unassigned', tone: 'amber', text: `${t.newLeadsUnassigned} ليد من ليدز الفترة مستني توزيع`, to: '/dashboard/leads' }),
      ...alertIf(t.followUpsOverdue, { key: 'overdue', tone: 'red', text: `${t.followUpsOverdue} متابعة متأخرة على الفريق`, to: '/dashboard/leads' }),
      ...alertIf(behind, { key: 'behind', tone: 'amber', text: `${behind} سيلز متأخرين عن تارجت الشهر` }),
    ],
    series: { label: 'المبيعات اللي اتحصّلت يوم بيوم', format: 'egp', ...daySeries(from, to, extras.line) },
    breakdowns: [
      { key: 'sources', title: 'الليدز حسب المصدر', format: 'int', rows: extras.sources.slice(0, 8).map(row => ({ label: row.label, value: row.leads, sub: `· اتحوّل ${pct(row.converted, row.leads) ?? 0}%` })) },
      { key: 'courses', title: 'أعلى الكورسات مبيعًا', format: 'egp', rows: extras.courses.map(row => ({ label: row.title, value: Math.round(num(row.egp)), sub: `(${num(row.n)} دفعة)` })) },
      { key: 'status', title: 'ليدز الفترة حسب الحالة', format: 'int', rows: statusRows(extras.statuses) },
    ],
    note: 'نسبة التواصل = من الليدز اللي اتوزعت في الفترة، اللي اتكلمنا معاها بعد ما اتسلمت. «اتكلمنا مع» = كل ليد اتكلمنا معاها في الفترة، حتى لو قديمة. حجوزات لكل 100 ليد = الحجوزات ÷ الليدز اللي دخلت في الفترة (ممكن تعدّي 100 لو الحجوزات من ليدز أقدم). «استرداد اتخصم» = الاستردادات اللي اتصرفت في الفترة على حجوزات الموظف (من 24 نوفمبر الاسترداد بيتخصم من مبيعات السيلز في شهر صرفه). «من تارجت الشهر» = إنجازه من تارجته في شهر آخر يوم في الفترة. سرعة الرد بالدقايق من تسليم الليد لأول مكالمة أو رسالة مسجلة.',
    previous,
  };
}

// ── الأونلاين (التحصيل) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function onlineExtras(db, { tenantId, from, to, today }) {
  const dayAfter = addDaysToDateOnly(to, 1);
  const [[overdue], [line], [active]] = await Promise.all([
    // Each officer's late clients today — owing, and nothing paid for 28 days (lib/unpaidClients.js, the one reading every board uses).
    lateClients(db, { tenantId, today }).then(rows => [lateFigures(rows, { today, limit: 0 }).summary]),
    db.query(
      `SELECT DATE_FORMAT(p.date, '%Y-%m-%d') AS k, SUM(${PAYMENT_EGP_SQL}) AS v
         FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status='paid') AND p.date >= ? AND p.date < ?
          AND s.assigned_cs_id IS NOT NULL AND s.assigned_cs_id <> '' AND COALESCE(s.branch, '') NOT IN ('DAQQI','TAGAMOA')
        GROUP BY k`, [tenantId, from, dayAfter]),
    // Online clients with an officer who paid anything in the last 90 days — the ones the team is actually carrying —, per officer: the card counts the team's own,
    // as «عملاء الفريق» does (6 Dec 2026, L20: «عملاء الفريق 4,427 · 9,371 دفعوا في آخر 90 يوم», the 9,371 counting the clients of officers who left).
    db.query(
      `SELECT s.assigned_cs_id AS id, COUNT(DISTINCT s.id) AS n FROM subscribers s JOIN payments p ON p.subscriber_id = s.id AND p.tenant_id = s.tenant_id
        WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.assigned_cs_id IS NOT NULL AND s.assigned_cs_id <> '' AND COALESCE(s.branch, '') NOT IN ('DAQQI','TAGAMOA')
          AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status='paid') AND p.amount > 0 AND p.date >= ?
        GROUP BY s.assigned_cs_id`, [tenantId, addDaysToDateOnly(today, -89)]),
  ]);
  return { overdue: new Map(overdue.owners.map(owner => [String(owner.ownerId), owner])), late: overdue, line, activeByOfficer: new Map(active.map(row => [String(row.id), num(row.n)])) };
}

async function onlineHub({ tenantId, from, to, today }) {
  const previous = previousRange(from, to);
  const [current, before, extras, targets] = await Promise.all([
    buildOnlineTeamReport({ tenantId, from, to, today }),
    cached(`figures:team-hub-online-prev:${tenantId}:${previous.from}:${previous.to}`, 60 * 1000, () => buildOnlineTeamReport({ tenantId, from: previous.from, to: previous.to, today })),
    onlineExtras(pool, { tenantId, from, to, today }),
    targetsOf(tenantId, to, ['collection']),
  ]);
  const beforeBy = new Map(before.rows.map(row => [String(row.id), row]));
  const rows = current.rows.map(row => {
    const prev = beforeBy.get(String(row.id)) || {};
    const contacts = row.calls + row.whatsapp + row.followUps;
    const late = extras.overdue.get(String(row.id)) || {};
    const target = targets.get(String(row.id));
    return {
      id: row.id, name: row.name, drill: false,
      clients: row.clients, received: row.received, contacts, followUps: row.followUps, reached: row.reached, payments: row.payments, installments: row.installments,
      collectedEgp: row.collectedEgp, certificatesEgp: row.certificatesEgp, targetPct: target && target.pct !== null ? target.pct : null,
      overdueClients: num(late.clients), overdueEgp: Math.round(num(late.egp)), pendingReview: row.pendingReview,
      changes: { collectedEgp: change(row.collectedEgp, num(prev.collectedEgp)), contacts: change(contacts, num(prev.calls) + num(prev.whatsapp) + num(prev.followUps)) },
    };
  });
  rank(rows, 'collectedEgp');
  const t = current.totals; const b = before.totals;
  // The whole late list, as the hub and «المتأخرين» show it (6 Dec 2026, L1: this card summed the team's rows only and said 1,632 against the hub's 2,555); the part no
  // one on the team holds — no officer, or an officer who left — is named under it.
  const overdueClients = num(extras.late.count);
  const overdueEgp = Math.round(num(extras.late.byCurrency.EGP));
  const teamLate = rows.reduce((sum, row) => sum + row.overdueClients, 0);
  const outsideTeam = overdueClients - teamLate;
  const pending = rows.reduce((sum, row) => sum + num(row.pendingReview), 0);
  const activeClients = rows.reduce((sum, row) => sum + num(extras.activeByOfficer.get(String(row.id))), 0);
  return {
    kpis: [
      kpi('clients', 'عملاء الفريق', t.clients, 'int', { sub: `منهم ${activeClients.toLocaleString('en-US')} دفعوا في آخر 90 يوم` }),
      kpi('received', 'اتوزعوا في الفترة', t.received, 'int', { before: b.received }),
      kpi('contacts', 'تواصل ومتابعات', t.calls + t.whatsapp, 'int', { before: b.calls + b.whatsapp, sub: `${t.reached} عميل اتكلم` }),
      kpi('payments', 'دفعات اتحصّلت', t.payments, 'int', { before: b.payments }),
      kpi('collectedEgp', 'اتحصّل', t.collectedEgp, 'egp', { before: b.collectedEgp, tone: 'emerald', sub: `منه شهادات ${t.certificatesEgp.toLocaleString('en-US')} ج` }),
      kpi('overdue', 'متأخر دلوقتي', overdueEgp, 'egp', { tone: 'red', goodWhenUp: false, sub: `${overdueClients} عميل عليهم فلوس ومدفعوش من أكتر من 28 يوم${outsideTeam > 0 ? ` (منهم ${outsideTeam} من غير مسئول تحصيل في الفريق)` : ''}` }),
      kpi('onlineMoney', 'كل دخل الأونلاين', t.onlineMoneyEgp, 'egp', { before: b.onlineMoneyEgp }),
    ],
    columns: [
      { key: 'clients', label: 'عملاء مسئول عنهم', format: 'int' }, { key: 'received', label: 'اتسلموا في الفترة', format: 'int' }, { key: 'contacts', label: 'تواصل', format: 'int', trend: true },
      { key: 'followUps', label: 'متابعات', format: 'int' }, { key: 'reached', label: 'عملاء اتكلموا', format: 'int' }, { key: 'payments', label: 'دفعات', format: 'int' },
      { key: 'collectedEgp', label: 'اللي اتحصّل', format: 'egp', trend: true }, { key: 'certificatesEgp', label: 'منه شهادات', format: 'egp' },
      { key: 'targetPct', label: 'من تارجت الشهر', format: 'pct' }, { key: 'overdueEgp', label: 'متأخر عليه', format: 'egp', bad: true },
      { key: 'pendingReview', label: 'مستنية مراجعة', format: 'int', bad: true },
    ],
    rows,
    podiumKey: 'collectedEgp',
    alerts: [
      ...alertIf(overdueClients, { key: 'overdue', tone: 'red', text: `${overdueClients} عميل أونلاين عليهم فلوس ومدفعوش من أكتر من 28 يوم`, to: '/dashboard/financial/outstanding' }),
      ...alertIf(pending, { key: 'pending', tone: 'amber', text: `${pending} دفعة من دفعات الفريق مستنية مراجعة`, to: '/dashboard/orders' }),
    ],
    series: { label: 'التحصيل يوم بيوم', format: 'egp', ...daySeries(from, to, extras.line) },
    note: 'التحصيل بيتحسب لمسئول التحصيل بتاع العميل. «متأخر عليه» = فلوس عملاءه اللي عليهم باقي ومدفعوش من أكتر من 28 يوم (نفس قايمة المتأخرين). «من تارجت الشهر» = المحصّل من المستحق (أو من تارجته بالجنيه) في شهر آخر يوم في الفترة. المكالمات والواتساب من «سجل التواصل».',
    previous,
  };
}

// ── خدمة العملاء ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function supportTickets(db, { tenantId, from, to }) {
  const startUtc = cairoDayStartUtc(from); const endUtc = cairoDayStartUtc(addDaysToDateOnly(to, 1));
  const [[byAgent], [byStatus], [[unassigned]], [inbox], [line]] = await Promise.all([
    db.query(
      `SELECT COALESCE(NULLIF(assigned_to_id, ''), assigned_to) AS rep, COUNT(*) AS opened, SUM(resolved_at IS NOT NULL AND resolved_at < ?) AS closed,
              SUM(sla_breached = 1) AS breached,
              AVG(CASE WHEN first_response_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, created_at, first_response_at) END) AS firstResponse
         FROM support_tickets WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY rep`,
      [endUtc, tenantId, startUtc, endUtc]),
    db.query(`SELECT status, COUNT(*) AS n FROM support_tickets WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY 1 ORDER BY n DESC`,
      [tenantId, startUtc, endUtc]),
    db.query(`SELECT COUNT(*) AS n FROM support_tickets WHERE tenant_id = ? AND deleted_at IS NULL AND resolved_at IS NULL AND status NOT IN ('resolved','closed') AND (assigned_to_id IS NULL OR assigned_to_id = '')`,
      [tenantId]),
    db.query(`SELECT COALESCE(NULLIF(TRIM(MAX(st.name)), ''), 'من غير مسئول') AS name, COUNT(*) AS n, COALESCE(SUM(t.unread_count), 0) AS unread
                FROM inbox_threads t LEFT JOIN staff st ON st.id = t.assigned_staff_id AND st.tenant_id = t.tenant_id
               WHERE t.tenant_id = ? AND t.status = 'open' GROUP BY t.assigned_staff_id ORDER BY n DESC LIMIT 8`, [tenantId]),
    db.query(
      `SELECT DATE_FORMAT(${sqlCairoWall('created_at')}, '%Y-%m-%d') AS k, COUNT(*) AS v, SUM(resolved_at IS NOT NULL) AS v2
         FROM support_tickets WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY k`, [tenantId, startUtc, endUtc]),
  ]);
  return { byAgent: new Map(byAgent.map(row => [String(row.rep || ''), row])), byStatus, unassigned: num(unassigned?.n), inbox, line };
}

const TICKET_STATUS = { open: 'مفتوحة', pending: 'مستنية رد', in_progress: 'شغالين عليها', resolved: 'اتحلت', closed: 'اتقفلت', escalated: 'اتصعّدت' };

async function supportHub({ tenantId, from, to, today }) {
  const previous = previousRange(from, to);
  const [current, before, tickets] = await Promise.all([
    buildSupportTeamReport({ tenantId, from, to, today }),
    cached(`figures:team-hub-support-prev:${tenantId}:${previous.from}:${previous.to}`, 60 * 1000, () => buildSupportTeamReport({ tenantId, from: previous.from, to: previous.to, today })),
    supportTickets(pool, { tenantId, from, to }),
  ]);
  const beforeBy = new Map(before.rows.map(row => [String(row.id), row]));
  const rows = current.rows.map(row => {
    const prev = beforeBy.get(String(row.id)) || {};
    const contacts = row.calls + row.whatsapp + row.replies;
    const own = tickets.byAgent.get(String(row.id)) || {};
    return {
      id: row.id, name: row.name, drill: false,
      ticketsOpened: num(own.opened), problemsResolved: row.problemsResolved,
      firstResponse: own.firstResponse === null || own.firstResponse === undefined ? null : Math.round(num(own.firstResponse)),
      slaBreached: num(own.breached), contacts, clientsReviewed: row.clientsReviewed, replies: row.replies, certificatesHandled: row.certificatesHandled,
      ratings: row.ratings, ratingAvg: row.ratingAvg, refundsEscalated: row.refundsEscalated,
      changes: { problemsResolved: change(row.problemsResolved, num(prev.problemsResolved)), contacts: change(contacts, num(prev.calls) + num(prev.whatsapp) + num(prev.replies)) },
    };
  });
  rank(rows, 'problemsResolved');
  const t = current.totals; const b = before.totals;
  const timed = [...tickets.byAgent.values()].filter(row => row.firstResponse !== null && row.firstResponse !== undefined);
  const opened = [...tickets.byAgent.values()].reduce((sum, row) => sum + num(row.opened), 0);
  const firstResponse = timed.length ? Math.round(timed.reduce((sum, row) => sum + num(row.firstResponse) * num(row.opened), 0) / Math.max(1, timed.reduce((sum, row) => sum + num(row.opened), 0))) : null;
  const breached = [...tickets.byAgent.values()].reduce((sum, row) => sum + num(row.breached), 0);
  return {
    kpis: [
      kpi('opened', 'مشاكل جديدة', t.problemsOpened, 'int', { before: b.problemsOpened }),
      kpi('resolved', 'اتحلت', t.problemsResolved, 'int', { before: b.problemsResolved, tone: 'emerald' }),
      kpi('open', 'لسه مفتوحة', t.problemsOpen, 'int', { tone: 'red', goodWhenUp: false, sub: tickets.unassigned ? `${tickets.unassigned} من غير مسئول` : null }),
      kpi('firstResponse', 'متوسط أول رد', firstResponse, 'minutes', { goodWhenUp: false, sub: breached ? `${breached} عدّت الوقت المتفق عليه` : 'كله في الوقت' }),
      kpi('certs', 'شهادات اتطلبت', t.certificatesRequested, 'int', { before: b.certificatesRequested, sub: `${t.certificatesIssued} اتصدرت · ${t.certificatesWaiting} مستنية` }),
      kpi('refunds', 'طلبات استرداد', t.refundsRequested, 'int', { before: b.refundsRequested, sub: `${t.refundsWaiting} مستنية` }),
      kpi('score', 'تقييم العملاء', t.surveyScore, 'rating', { before: b.surveyScore, sub: `${t.surveysAnswered} رد من ${t.surveysSent}` }),
    ],
    columns: [
      { key: 'ticketsOpened', label: 'تذاكر اتفتحت له', format: 'int' }, { key: 'problemsResolved', label: 'مشاكل حلها', format: 'int', trend: true },
      { key: 'firstResponse', label: 'متوسط أول رد', format: 'minutes' }, { key: 'slaBreached', label: 'عدّت الوقت', format: 'int', bad: true },
      { key: 'contacts', label: 'تواصل (مكالمات وردود)', format: 'int', trend: true }, { key: 'clientsReviewed', label: 'عملاء راجعهم', format: 'int' },
      { key: 'certificatesHandled', label: 'شهادات اشتغل عليها', format: 'int' }, { key: 'refundsEscalated', label: 'استردادات رفعها', format: 'int' },
      { key: 'ratings', label: 'تقييمات العملاء', format: 'int' }, { key: 'ratingAvg', label: 'متوسط التقييم', format: 'rating' },
    ],
    rows,
    podiumKey: 'problemsResolved',
    alerts: [
      ...alertIf(tickets.unassigned, { key: 'unassigned', tone: 'amber', text: `${tickets.unassigned} تذكرة مفتوحة من غير مسئول`, to: '/dashboard/customer_inbox' }),
      ...alertIf(breached, { key: 'sla', tone: 'red', text: `${breached} تذكرة عدّت وقت الرد المتفق عليه` }),
      ...alertIf(t.refundsWaiting, { key: 'refunds', tone: 'sky', text: `${t.refundsWaiting} طلب استرداد مستني`, to: '/dashboard/refund_requests' }),
    ],
    series: { label: 'التذاكر يوم بيوم', format: 'int', secondLabel: 'اتحلت', ...daySeries(from, to, tickets.line, { second: true }) },
    breakdowns: [
      { key: 'status', title: 'تذاكر الفترة حسب الحالة', format: 'int', rows: tickets.byStatus.map(row => ({ label: TICKET_STATUS[String(row.status || '').toLowerCase()] || row.status, value: num(row.n) })) },
      { key: 'inbox', title: 'المحادثات الواردة', format: 'int', rows: tickets.inbox.map(row => ({ label: row.name, value: num(row.n), sub: num(row.unread) ? `· ${num(row.unread)} مش مقروءة` : null })) },
    ],
    note: 'المكالمات والواتساب من «سجل التواصل». الحل والردود من تذاكر الدعم. «متوسط أول رد» من فتح التذكرة لأول رد عليها، للتذاكر اللي اتفتحت في الفترة. الصفحة دي ما فيهاش أي فلوس للمعهد.',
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

const PAYROLL_STATUS = { DRAFT: 'مسودة', CALCULATED: 'اتحسب', APPROVED: 'معتمد', PAID: 'اتصرف', CANCELLED: 'ملغي' };

async function hrExtras(db, { tenantId, from, to }) {
  const [[line], [runs], [[pendingLeaves]]] = await Promise.all([
    db.query(
      `SELECT DATE_FORMAT(a.date, '%Y-%m-%d') AS k, SUM(a.status = 'ABSENT') AS v, SUM(a.status = 'LATE' OR a.late_minutes > 0) AS v2
         FROM attendance_logs a WHERE a.tenant_id = ? AND a.date >= ? AND a.date <= ? GROUP BY k`, [tenantId, from, to]),
    db.query(
      `SELECT month, year, status, total_amount, employee_count FROM payroll_runs
        WHERE tenant_id = ? AND status <> 'CANCELLED' AND STR_TO_DATE(CONCAT(year, '-', LPAD(month, 2, '0'), '-01'), '%Y-%m-%d') BETWEEN ? AND ?
        ORDER BY year DESC, month DESC LIMIT 3`, [tenantId, `${from.slice(0, 7)}-01`, to]),
    db.query("SELECT COUNT(*) AS n FROM leaves WHERE tenant_id = ? AND status = 'PENDING'", [tenantId]),
  ]);
  return { line, runs, pendingLeaves: num(pendingLeaves?.n) };
}

async function hrHub({ tenantId, from, to }) {
  const previous = previousRange(from, to);
  const [now, before, extras] = await Promise.all([hrFigures(pool, { tenantId, from, to }), hrFigures(pool, { tenantId, from: previous.from, to: previous.to }), hrExtras(pool, { tenantId, from, to })]);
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
  const run = extras.runs[0];
  const unpaid = extras.runs.filter(item => item.status !== 'PAID');
  return {
    kpis: [
      kpi('staff', 'موظفين شغالين', rows.length, 'int'),
      kpi('present', 'أيام حضور', sum('presentDays'), 'int', { before: prevSum('presentDays'), tone: 'emerald' }),
      kpi('late', 'أيام تأخير', sum('lateDays'), 'int', { before: prevSum('lateDays'), goodWhenUp: false, sub: `${sum('lateMinutes').toLocaleString('en-US')} دقيقة` }),
      kpi('absent', 'أيام غياب', sum('absentDays'), 'int', { before: prevSum('absentDays'), tone: 'red', goodWhenUp: false }),
      kpi('leave', 'أيام إجازة', sum('leaveDays'), 'int', { before: prevSum('leaveDays'), sub: `${sum('leaveRequests')} طلب · ${extras.pendingLeaves} مستني اعتماد` }),
      kpi('deductions', 'أيام خصم', sum('deductionDays'), 'int', { goodWhenUp: false, tone: 'red' }),
      kpi('payroll', 'صافي المرتبات', rows.some(row => row.netSalary !== null) ? sum('netSalary') : null, 'egp', {
        sub: run ? `مسير ${run.month}/${run.year}: ${PAYROLL_STATUS[run.status] || run.status}` : 'مفيش مسير في الفترة',
        tone: run && run.status === 'PAID' ? 'emerald' : null,
      }),
    ],
    columns: [
      { key: 'presentDays', label: 'أيام حضور', format: 'int' }, { key: 'lateDays', label: 'أيام تأخير', format: 'int', bad: true }, { key: 'lateMinutes', label: 'دقايق تأخير', format: 'int', trend: true, bad: true },
      { key: 'absentDays', label: 'أيام غياب', format: 'int', trend: true, bad: true }, { key: 'leaveDays', label: 'أيام إجازة', format: 'int' }, { key: 'leaveRequests', label: 'طلبات إجازة', format: 'int' },
      { key: 'deductionDays', label: 'أيام خصم', format: 'int', bad: true }, { key: 'overtimeDays', label: 'أيام إضافي', format: 'int' },
      { key: 'netSalary', label: 'صافي المرتب', format: 'egp' }, { key: 'deductions', label: 'خصومات المرتب', format: 'egp', bad: true },
    ],
    rows, groups,
    podiumKey: 'presentDays',
    alerts: [
      ...alertIf(extras.pendingLeaves, { key: 'leaves', tone: 'amber', text: `${extras.pendingLeaves} طلب إجازة مستني اعتماد`, to: '/dashboard/hr_requests' }),
      ...unpaid.map(item => ({ key: `payroll-${item.year}-${item.month}`, tone: 'sky', text: `مسير ${item.month}/${item.year} لسه ${PAYROLL_STATUS[item.status] || item.status} (${num(item.employee_count)} موظف)`, to: '/dashboard/hr' })),
    ],
    series: { label: 'الغياب والتأخير يوم بيوم', format: 'int', secondLabel: 'تأخير', ...daySeries(from, to, extras.line, { second: true }) },
    note: 'من سجل الحضور وطلبات الإجازة ومسيرات المرتبات (المسير بيظهر للشهور اللي فيها الفترة). المنصة: الأكتر أيام حضور.',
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
  // Each physical branch: Tagamoa is under preparation (the owner, 26 Nov 2026), so its page is mostly empty, but it opens for whoever reads Dokki's
  // rather than telling the owner «مش متاح لحسابك» (live test, 17 Dec 2026).
  daqqi: { title: 'فريق وتقارير الدقي', build: options => branchHub({ ...options, branch: 'DAQQI' }) },
  tagamoa: { title: 'فريق وتقارير التجمع', build: options => branchHub({ ...options, branch: 'TAGAMOA' }) },
  marketing: { title: 'تقارير وأداء التسويق', build: marketingHub },
};

/** `viewer` is the request's { tenantId, staffRecord, isSuperAdmin }: the marketing page narrows the leads and the money to what the viewer may see, as «مركز التسويق» did. */
async function buildTeamHub(dept, { tenantId, from, to, today, viewer = null }) {
  const hub = HUBS[dept];
  if (!hub) return null;
  const built = await hub.build({ tenantId, from, to, today, viewer });
  return { dept, title: hub.title, from, to, ...built };
}

module.exports = { HUBS, buildTeamHub, personDrill, previousRange, mergeSources };
