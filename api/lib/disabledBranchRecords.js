'use strict';
/**
 * What is still filed under a branch that is switched off in الإعدادات.
 *
 * «فرع التجمع مقفول وعملاء بيتسجلوا عليه… ومش شايفهم في أي مكان». Turning a
 * branch off must not make its leads, clients and payments disappear — they
 * stay where they are and are shown here, for the manager to move
 * (routes/admin/disabledBranchRecords.js), and for the read-only report
 * tools/disabled-branch-records.cjs. Nothing in this file writes.
 */
const { disabledBranchKeys } = require('./enabledBranches');
const { BRANCH_LABELS_AR } = require('../constants/branches');

const LIST_LIMIT = 200;

async function disabledBranchRecords(db, tenantId, { limit = LIST_LIMIT } = {}) {
  const keys = [...(await disabledBranchKeys(tenantId, db))].filter(key => key !== 'OTHER');
  const branches = keys.map(key => ({ key, label: BRANCH_LABELS_AR[key] || key }));
  const empty = { branches, counts: { leads: 0, clients: 0, payments: 0 }, paidByCurrency: {}, leads: [], clients: [], payments: [] };
  if (!keys.length) return empty;

  const cap = Math.min(Math.max(Number(limit) || LIST_LIMIT, 1), 1000);
  // One round: the seven reads are independent (they were one after another, 2.3 s on the lab with the leads walked by date).
  const [[[leadCount]], [[clientCount]], [[paymentCount]], [paid], [leads], [clients], [payments]] = await Promise.all([
    db.query('SELECT COUNT(*) n FROM leads WHERE tenant_id=? AND merged_into_lead_id IS NULL AND branch IN (?)', [tenantId, keys]),
    db.query('SELECT COUNT(*) n FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND branch IN (?)', [tenantId, keys]),
    db.query('SELECT COUNT(*) n FROM payments WHERE tenant_id=? AND deleted_at IS NULL AND branch IN (?)', [tenantId, keys]),
    db.query(`SELECT currency, ROUND(SUM(amount),2) total FROM payments
      WHERE tenant_id=? AND deleted_at IS NULL AND status='paid' AND branch IN (?) GROUP BY currency`, [tenantId, keys]),
    // idx_leads_tenant_branchkey_created (migration 413)
    db.query(`SELECT id, client_code, name, phone, status, branch, assigned_sales_name, hidden, created_at FROM leads
      WHERE tenant_id=? AND merged_into_lead_id IS NULL AND branch IN (?) ORDER BY created_at DESC LIMIT ?`, [tenantId, keys, cap]),
    db.query(`SELECT id, client_code, name, phone, branch, is_active, assigned_sales_name, assigned_cs_name, created_at FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NULL AND branch IN (?) ORDER BY created_at DESC LIMIT ?`, [tenantId, keys, cap]),
    db.query(`SELECT p.id, p.subscriber_id, s.name client_name, p.amount, p.currency, p.status, p.payment_type, p.branch, p.date
       FROM payments p LEFT JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
      WHERE p.tenant_id=? AND p.deleted_at IS NULL AND p.branch IN (?) ORDER BY p.date DESC LIMIT ?`, [tenantId, keys, cap]),
  ]);

  return {
    branches,
    counts: { leads: Number(leadCount.n), clients: Number(clientCount.n), payments: Number(paymentCount.n) },
    paidByCurrency: Object.fromEntries(paid.map(row => [row.currency, Number(row.total)])),
    leads, clients, payments,
  };
}

module.exports = { disabledBranchRecords };
