'use strict';

/**
 * A request under review that looks like a second copy of another (2 Dec 2026 live test: one client, two pending orders of 150 and 149 SAR two days apart —
 * the same transfer sent twice, or a second try after the first looked lost). Nothing is refused or merged: the row is marked, so whoever confirms sees the
 * other one beside it and decides.
 *
 * Twins: the same client, the same currency, amounts within 5% (or one unit), at most three days apart, both still waiting or one already confirmed — and not
 * an order and the payment it became (they share the order's id as the payment's transaction id).
 */

const DAYS = 3;
const MS_DAY = 24 * 60 * 60 * 1000;

const near = (a, b) => Math.abs(a - b) <= Math.max(1, Math.max(a, b) * 0.05);
const sameMoney = (a, b) => a.id === b.transaction_id || b.id === a.transaction_id
  || (a.src !== b.src && a.transaction_id && a.transaction_id === b.transaction_id);

/** id → the other row it looks like ({ id, amount, currency, status, at }), for each pending row in `rows` that has a twin in `book`. Pure. */
function twinsOf(rows, book) {
  const out = new Map();
  for (const row of rows) {
    if (row.status !== 'pending' || !row.subscriber_id) continue;
    const at = new Date(row.at).getTime();
    const twin = book.find(other => other.id !== row.id && other.subscriber_id === row.subscriber_id
      && String(other.currency || 'EGP').toUpperCase() === String(row.currency || 'EGP').toUpperCase()
      && near(Number(other.amount) || 0, Number(row.amount) || 0)
      && Math.abs(new Date(other.at).getTime() - at) <= DAYS * MS_DAY
      && !sameMoney(row, other));
    if (twin) out.set(row.id, { id: twin.id, amount: Number(twin.amount) || 0, currency: twin.currency || 'EGP', status: twin.status, at: twin.at });
  }
  return out;
}

/** The twins of the pending rows on a page, read from the payments and orders of those clients around those days. */
async function duplicateHints(db, tenantId, rows) {
  const pending = rows.filter(row => row.status === 'pending' && row.subscriber_id);
  if (!pending.length) return new Map();
  const clients = [...new Set(pending.map(row => row.subscriber_id))];
  const times = pending.map(row => new Date(row.at).getTime()).filter(Number.isFinite);
  const from = new Date(Math.min(...times) - DAYS * MS_DAY);
  const to = new Date(Math.max(...times) + DAYS * MS_DAY);
  const marks = clients.map(() => '?').join(',');
  const [[payments], [orders]] = await Promise.all([
    db.query(
      `SELECT 'crm' AS src, id, subscriber_id, amount, currency, LOWER(COALESCE(NULLIF(status, ''), 'paid')) AS status, COALESCE(created_at, date) AS at, transaction_id
         FROM payments WHERE tenant_id = ? AND subscriber_id IN (${marks}) AND deleted_at IS NULL AND amount > 0
          AND COALESCE(NULLIF(status, ''), 'paid') IN ('pending', 'paid') AND COALESCE(created_at, date) BETWEEN ? AND ?`, [tenantId, ...clients, from, to]),
    db.query(
      `SELECT 'order' AS src, id, subscriber_id, amount, currency, status, created_at AS at, transaction_id
         FROM orders WHERE tenant_id = ? AND subscriber_id IN (${marks}) AND deleted_at IS NULL
          AND status IN ('PENDING', 'PAID') AND created_at BETWEEN ? AND ?`, [tenantId, ...clients, from, to]),
  ]);
  return twinsOf(pending, [...payments, ...orders.map(order => ({ ...order, status: String(order.status).toLowerCase() }))]);
}

module.exports = { twinsOf, duplicateHints, DAYS };
