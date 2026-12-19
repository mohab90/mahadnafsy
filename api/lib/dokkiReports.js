'use strict';

// «تقارير الدقي» (15 Nov 2026, the owner): for a period — today, yesterday, this week (the default), this month, the last three months or a custom span —
// the collection that was expected, the collection that was made, the late collection, the week's rotation rate, and the certificates sold.
//
// Every figure is one indexed aggregate over payments (tenant, branch, date) or installment_entries (tenant, due date), not a walk over rows. Money is the course's: a
// certificate is counted by itself and never in the collection (lib/agreedPrice.js ITEM_PAYMENT_SQL is the course money, payment_type CERTIFICATE the other).

const { ITEM_PAYMENT_SQL } = require('./agreedPrice');
const { addDaysToDateOnly, cairoToday } = require('./dates');
const { branchIdForBranch } = require('./branches');
const { lateClients } = require('./dokkiLateCollection');
const { weekKey } = require('./dokkiWeeklyReport');
const { paymentEgpSql } = require('./paymentEgp');

const PERIODS = ['today', 'yesterday', 'week', 'month', 'three_months', 'custom'];
const MAX_CUSTOM_DAYS = 400;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONEY_EGP = paymentEgpSql('p');
const num = value => Number(value) || 0;

const validDay = text => ISO_DAY.test(text || '') && !Number.isNaN(new Date(`${text}T00:00:00Z`).getTime()) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;

/** The first and last Cairo day (inclusive) of a period. Throws a 400 for a custom span that is not two real days in order. */
function resolvePeriod(period = 'week', { from, to, today = cairoToday() } = {}) {
  const name = PERIODS.includes(period) ? period : 'week';
  if (name === 'today') return { period: name, from: today, to: today };
  if (name === 'yesterday') { const day = addDaysToDateOnly(today, -1); return { period: name, from: day, to: day }; }
  if (name === 'week') { const start = weekKey(today); return { period: name, from: start, to: addDaysToDateOnly(start, 6) }; }
  if (name === 'month') {
    const start = `${today.slice(0, 8)}01`;
    const next = new Date(`${start}T00:00:00Z`); next.setUTCMonth(next.getUTCMonth() + 1);
    return { period: name, from: start, to: addDaysToDateOnly(next.toISOString().slice(0, 10), -1) };
  }
  if (name === 'three_months') {
    const back = new Date(`${today}T00:00:00Z`); back.setUTCMonth(back.getUTCMonth() - 3);
    return { period: name, from: addDaysToDateOnly(back.toISOString().slice(0, 10), 1), to: today };
  }
  if (!validDay(from) || !validDay(to) || from > to) throw Object.assign(new Error('اختار تاريخين صح للفترة (من ≤ إلى)'), { statusCode: 400 });
  const days = (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000 + 1;
  if (days > MAX_CUSTOM_DAYS) throw Object.assign(new Error('الفترة أطول من اللازم (أقصاها 13 شهر)'), { statusCode: 400 });
  return { period: 'custom', from, to };
}

/**
 * Rotation («معدل التدوير»): of the clients who paid for a course in the period at these branches, those who had already paid for another course
 * of them before. One rule for the Dokki report and for every other branch's block on the management page.
 */
async function rotationFor(db, { tenantId, branchIds, from, to }) {
  const [[row]] = await db.query(
    `SELECT COUNT(DISTINCT p.subscriber_id) AS bookers,
            COUNT(DISTINCT CASE WHEN EXISTS (
              SELECT 1 FROM payments q
               WHERE q.tenant_id = p.tenant_id AND q.subscriber_id = p.subscriber_id AND q.branch_id IN (?) AND q.course_id IS NOT NULL
                 AND q.course_id <> p.course_id AND q.status = 'paid' AND q.deleted_at IS NULL AND q.amount > 0 AND q.date < p.date) THEN p.subscriber_id END) AS rotated
       FROM payments p
      WHERE p.tenant_id = ? AND p.branch_id IN (?) AND p.date BETWEEN ? AND ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.amount > 0
        AND p.course_id IS NOT NULL AND ${ITEM_PAYMENT_SQL}`, [branchIds, tenantId, branchIds, from, to]);
  const bookers = num(row.bookers);
  return { clients: bookers, rotated: num(row.rotated), ratePercent: bookers ? Math.round((num(row.rotated) / bookers) * 1000) / 10 : 0 };
}

async function buildDokkiReport(db, { tenantId, branch = 'DAQQI', period = 'week', from, to, today = cairoToday() }) {
  const span = resolvePeriod(period, { from, to, today });
  const branchId = branchIdForBranch(branch);

  // Expected: the instalments that fall due in the period, for the branch's clients, paid or not — and, in the same pass over them, the unpaid ones whose day has passed.
  const [[expected]] = await db.query(
    `SELECT COALESCE(SUM(e.amount), 0) AS amount, COUNT(*) AS n,
            COALESCE(SUM(CASE WHEN e.paid = 0 AND e.due_date < ? THEN e.amount ELSE 0 END), 0) AS overdue_amount,
            COALESCE(SUM(CASE WHEN e.paid = 0 AND e.due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_n
       FROM installment_entries e JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id
      WHERE e.tenant_id = ? AND e.due_date BETWEEN ? AND ? AND s.branch = ? AND s.deleted_at IS NULL`, [today, today, tenantId, span.from, span.to, branch]);

  // Actual: course money received in the period at the branch.
  const [[actual]] = await db.query(
    `SELECT COALESCE(SUM(${MONEY_EGP}), 0) AS amount, COUNT(*) AS n
       FROM payments p
      WHERE p.tenant_id = ? AND p.branch_id = ? AND p.date BETWEEN ? AND ? AND p.status = 'paid' AND p.deleted_at IS NULL
        AND ${ITEM_PAYMENT_SQL}`, [tenantId, branchId, span.from, span.to]);

  // Certificates: their own money.
  const [[certificates]] = await db.query(
    `SELECT COALESCE(SUM(${MONEY_EGP}), 0) AS amount, COUNT(*) AS n
       FROM payments p
      WHERE p.tenant_id = ? AND p.branch_id = ? AND p.date BETWEEN ? AND ? AND p.status = 'paid' AND p.deleted_at IS NULL
        AND UPPER(COALESCE(p.payment_type, '')) = 'CERTIFICATE'`, [tenantId, branchId, span.from, span.to]);

  const rotation = await rotationFor(db, { tenantId, branchIds: [branchId], from: span.from, to: span.to });

  // Late: clients who attended three lectures without paying an instalment — as of now, whatever the period.
  const late = await lateClients(db, { tenantId, branch, today });
  const lateAmount = late.reduce((sum, row) => sum + row.amountDue, 0);

  return {
    branch, ...span,
    expectedCollection: { amount: Math.round(num(expected.amount)), instalments: num(expected.n) },
    actualCollection: { amount: Math.round(num(actual.amount)), payments: num(actual.n) },
    // A client late in two rounds is one client on two lines (7 Dec 2026: 24 lines were read as 24 clients, 23 people).
    lateCollection: { clients: new Set(late.map(row => row.subscriberId)).size, lines: late.length, amountDue: Math.round(lateAmount), overdueInstalments: num(expected.overdue_n), overdueInstalmentsAmount: Math.round(num(expected.overdue_amount)) },
    rotation,
    certificates: { count: num(certificates.n), amount: Math.round(num(certificates.amount)) },
  };
}

module.exports = { buildDokkiReport, resolvePeriod, rotationFor, PERIODS };
