'use strict';

// A payment link is one-time, spent by a payment and not by opening the checkout. The link is stamped (used_at, used_by_order_id) when its order is made, but an
// order that was only opened — the card failed, or the customer left — leaves it open: the same link opens again on that same order. It is spent once the order is
// paid (or refunded), or a receipt for it is waiting for the accountant or approved.

/**
 * @param {{ used_at?: any, used_by_order_id?: string|null }} link
 * @returns {Promise<{ spent: boolean, reuseOrderId: string|null }>} reuseOrderId: the unpaid order the link was last opened on, to be opened again
 */
async function paymentLinkState(db, { tenantId, link }) {
  if (!link.used_at) return { spent: false, reuseOrderId: null };
  if (!link.used_by_order_id) return { spent: true, reuseOrderId: null };
  const [[order]] = await db.query('SELECT id, status FROM orders WHERE id=? AND tenant_id=? LIMIT 1', [link.used_by_order_id, tenantId]);
  if (!order) return { spent: false, reuseOrderId: null };
  if (['paid', 'refunded'].includes(String(order.status).toLowerCase())) return { spent: true, reuseOrderId: null };
  const [[receipt]] = await db.query(
    "SELECT id FROM payment_proofs WHERE tenant_id=? AND order_id=? AND status IN ('PENDING','APPROVED') LIMIT 1", [tenantId, order.id]);
  return receipt ? { spent: true, reuseOrderId: null } : { spent: false, reuseOrderId: order.id };
}

module.exports = { paymentLinkState };
