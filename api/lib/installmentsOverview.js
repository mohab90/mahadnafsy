'use strict';

// «الأقساط» in the accounts: what the clients with an instalment plan owe, counted by the database over every one of them.
// The screen used to add up the plans of the first 500 clients the browser held (30,015 clients held plans on the lab; it saw 496).
//   summary  — the unpaid instalments, and those past their day, per currency (the screen converts with the rates it shows), plus how many
//              plans and clients there are;
//   clients  — a page of the clients who hold a plan, newest first, and how many there are in all.
// `base` is { where, params } over the alias `s` (the clients the person may see: routes/admin/stafflists.js activeClientsBase); `branch` is a physical
// branch code or null for every branch.

const PAGE_MAX = 100;

function scopeOf(base, branch) {
  return { where: `s.deleted_at IS NULL AND (${base.where})${branch ? ' AND s.branch = ?' : ''}`, params: [...base.params, ...(branch ? [branch] : [])] };
}

async function installmentsSummary(pool, tenantId, base, branch, today) {
  const scope = scopeOf(base, branch);
  // One pass over the unpaid instalments of each plan (idx_entry_owed, migration 398), then each plan's currency and client: joining the instalments
  // themselves one by one to their plans and clients took 2 s over 270,000 of them.
  const [unpaid] = await pool.query(
    `SELECT STRAIGHT_JOIN ip.currency AS currency, SUM(g.n) AS entries, SUM(g.owed) AS outstanding, SUM(g.late_n) AS overdue_entries, SUM(g.late) AS overdue
       FROM (SELECT e.plan_id, MIN(e.subscriber_id) AS subscriber_id, COUNT(*) AS n, SUM(e.amount) AS owed,
                    SUM(e.due_date < ?) AS late_n, SUM(CASE WHEN e.due_date < ? THEN e.amount ELSE 0 END) AS late
               FROM installment_entries e FORCE INDEX (idx_entry_owed) WHERE e.tenant_id = ? AND e.paid = 0 GROUP BY e.plan_id) g
       STRAIGHT_JOIN installment_plans ip ON ip.id = g.plan_id
       STRAIGHT_JOIN subscribers s ON s.id = g.subscriber_id AND s.tenant_id = ?
      WHERE ${scope.where}
      GROUP BY ip.currency`, [today, today, tenantId, tenantId, ...scope.params]);
  const [[held]] = await pool.query(
    `SELECT COUNT(*) AS plans, COUNT(DISTINCT ip.subscriber_id) AS clients
       FROM installment_plans ip JOIN subscribers s ON s.id = ip.subscriber_id AND s.tenant_id = ip.tenant_id
      WHERE ip.tenant_id = ? AND ${scope.where}`, [tenantId, ...scope.params]);
  return {
    byCurrency: unpaid.map(row => ({
      currency: row.currency || 'EGP', entries: Number(row.entries) || 0, outstanding: Number(row.outstanding) || 0,
      overdueEntries: Number(row.overdue_entries) || 0, overdue: Number(row.overdue) || 0,
    })),
    plans: Number(held.plans) || 0, clients: Number(held.clients) || 0,
  };
}

// the ids of one page of them (their count is the summary's `clients`)
async function installmentClientIds(pool, tenantId, base, branch, limit, offset) {
  const scope = scopeOf(base, branch);
  const where = `WHERE s.tenant_id = ? AND ${scope.where}
          AND EXISTS (SELECT 1 FROM installment_plans ip WHERE ip.tenant_id = s.tenant_id AND ip.subscriber_id = s.id)`;
  const [rows] = await pool.query(
    `SELECT s.id FROM subscribers s ${where} ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`,
    [tenantId, ...scope.params, Math.min(Math.max(limit, 1), PAGE_MAX), Math.max(offset, 0)]);
  return rows.map(row => row.id);
}

module.exports = { installmentsSummary, installmentClientIds, PAGE_MAX };
