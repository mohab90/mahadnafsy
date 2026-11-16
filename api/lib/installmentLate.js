'use strict';

/**
 * «متأخر» — the 28-day rule (17 Nov 2026, the owner): a client with an instalment plan pays every 28 days. An instalment not paid within 28 days of the previous
 * payment — or of the plan's start, when nothing was paid yet — is late, whatever date the schedule printed for it.
 *
 * Per plan that still has an unpaid instalment (active or overdue): the reference day is the last paid instalment's day (installment_entries.paid_at), else the day the
 * plan was made; the plan is late from the 29th day after it, and the days late count from the 28th. What it asks for is the next unpaid instalment. The owner is the
 * client's collection officer, else their sales rep. Nothing here writes; lib/installmentLateAlert.js tells the people.
 *
 * Two reads over one derived table, both answered by the database (a production-size list is ninety thousand plans): `lateInstalmentSummary` adds them up, and
 * `lateInstalmentPlans` lists the oldest `limit` of them.
 */
const { cairoToday, addDaysToDateOnly } = require('./dates');

const PAY_EVERY_DAYS = 28;
const num = value => Number(value) || 0;
const dayText = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const OWNER_SQL = "COALESCE(NULLIF(s.assigned_cs_id, ''), NULLIF(s.assigned_sales_id, ''))";

/**
 * The late plans as a derived table `late` (one row per plan, with its next unpaid instalment), and the parameters it needs.
 * The next unpaid instalment's number, amount and day travel together in one aggregate string («000003:1000.00:2026-12-30») so the instalments are read once: joining them back
 * a second time per plan took ten seconds on the production-size lab (360,000 instalments, 90,000 plans); this takes four.
 */
function lateTable(tenantId, today) {
  const cutoff = addDaysToDateOnly(today, -PAY_EVERY_DAYS);
  return {
    sql: `(SELECT p.id AS plan_id, p.subscriber_id, p.title, p.currency, agg.last_paid, COALESCE(agg.last_paid, CAST(p.created_at AS DATE)) AS reference,
                  CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(agg.next_unpaid, ':', 2), ':', -1) AS DECIMAL(12,2)) AS amount, NULLIF(SUBSTRING_INDEX(agg.next_unpaid, ':', -1), '') AS due_date
             FROM (SELECT plan_id, MAX(CASE WHEN paid = 1 THEN paid_at END) AS last_paid,
                          MIN(CASE WHEN paid = 0 THEN CONCAT(LPAD(seq, 6, '0'), ':', amount, ':', COALESCE(due_date, '')) END) AS next_unpaid
                     FROM installment_entries WHERE tenant_id = ? GROUP BY plan_id HAVING next_unpaid IS NOT NULL) agg
             JOIN installment_plans p ON p.id = agg.plan_id AND p.tenant_id = ? AND p.status IN ('active', 'overdue')
            WHERE COALESCE(agg.last_paid, CAST(p.created_at AS DATE)) < ?) late`,
    params: [tenantId, tenantId, cutoff],
  };
}
const branchClause = branches => (branches ? { sql: ` AND COALESCE(s.branch, 'OTHER') IN (${branches.length ? branches.map(() => '?').join(',') : 'NULL'})`, params: branches } : { sql: '', params: [] });

/**
 * The oldest `limit` late plans, the most days late first.
 * Each: { planId, subscriberId, name, code, phone, branch, title, currency, amount, dueDate, lastPaymentDate (null: none yet), referenceDate, daysLate, ownerId, ownerName }.
 * `branches`: only clients of these branches (null: all).
 */
async function lateInstalmentPlans(db, { tenantId, today = cairoToday(), branches = null, limit = 100 } = {}) {
  const table = lateTable(tenantId, today); const scope = branchClause(branches);
  const [rows] = await db.query(
    `SELECT late.*, s.name, s.client_code, s.phone, s.branch, ${OWNER_SQL} AS owner_id,
            COALESCE(NULLIF(s.assigned_cs_name, ''), NULLIF(s.assigned_sales_name, ''), (SELECT st.name FROM staff st WHERE st.id = ${OWNER_SQL} AND st.tenant_id = s.tenant_id LIMIT 1)) AS owner_name
       FROM ${table.sql} JOIN subscribers s ON s.id = late.subscriber_id AND s.tenant_id = ? AND s.deleted_at IS NULL
      WHERE 1 = 1${scope.sql} ORDER BY late.reference ASC LIMIT ?`,
    [...table.params, tenantId, ...scope.params, Number(limit)]);
  return rows.map(row => {
    const reference = dayText(row.reference);
    return {
      planId: row.plan_id, subscriberId: row.subscriber_id, name: row.name || '—', code: row.client_code || null, phone: row.phone || null, branch: row.branch || null,
      title: row.title || null, currency: row.currency || 'EGP', amount: num(row.amount), dueDate: dayText(row.due_date) || null,
      lastPaymentDate: row.last_paid ? dayText(row.last_paid) : null, referenceDate: reference,
      daysLate: daysBetween(addDaysToDateOnly(reference, PAY_EVERY_DAYS), today),
      ownerId: row.owner_id || null, ownerName: row.owner_name || null,
    };
  });
}

/** How many plans are late and how many clients, what they ask for per currency, and per responsible employee how many of theirs. */
async function lateInstalmentSummary(db, { tenantId, today = cairoToday(), branches = null } = {}) {
  const table = lateTable(tenantId, today); const scope = branchClause(branches);
  const from = `FROM ${table.sql} JOIN subscribers s ON s.id = late.subscriber_id AND s.tenant_id = ? AND s.deleted_at IS NULL WHERE 1 = 1${scope.sql}`;
  const params = [...table.params, tenantId, ...scope.params];
  const [[[totals]], [money], [owners]] = await Promise.all([
    db.query(`SELECT COUNT(*) AS plans, COUNT(DISTINCT late.subscriber_id) AS clients, COALESCE(SUM(${OWNER_SQL} IS NULL), 0) AS without_owner ${from}`, params),
    db.query(`SELECT late.currency AS currency, SUM(late.amount) AS amount ${from} GROUP BY late.currency`, params),
    db.query(`SELECT ${OWNER_SQL} AS owner_id, COUNT(*) AS plans, COUNT(DISTINCT late.subscriber_id) AS clients ${from} AND ${OWNER_SQL} IS NOT NULL GROUP BY owner_id`, params),
  ]);
  return {
    count: num(totals.plans), clients: num(totals.clients), withoutOwner: num(totals.without_owner),
    byCurrency: Object.fromEntries(money.map(row => [row.currency || 'EGP', Math.round(num(row.amount))])),
    owners: owners.map(row => ({ ownerId: row.owner_id, plans: num(row.plans), clients: num(row.clients) })),
  };
}

module.exports = { PAY_EVERY_DAYS, lateInstalmentPlans, lateInstalmentSummary };
