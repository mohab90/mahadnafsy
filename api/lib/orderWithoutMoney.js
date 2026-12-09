'use strict';
/**
 * An order confirmed by hand is shown as paid money by its own row. Deleting the payment from the client's file or the register left that row behind:
 * «مؤكد» in «مدفوعات مؤكدة» and counted in the day's revenue with no money under it (9 Dec 2026 report, night check 1 and 3).
 * The one rule for such an order: paid, its payment was deleted, and no live payment carries its number. Used by the delete route and
 * tools/archive-orders-without-money.cjs. An order that never had a payment is not matched.
 */
const SAME_MONEY = alias => `(${alias}.id = o.transaction_id OR ${alias}.transaction_id = o.transaction_id)`;
const ORDER_WITHOUT_MONEY = `o.deleted_at IS NULL AND o.status = 'paid' AND COALESCE(o.transaction_id, '') <> ''
  AND EXISTS (SELECT 1 FROM payments gone WHERE gone.tenant_id = o.tenant_id AND gone.deleted_at IS NOT NULL AND ${SAME_MONEY('gone')}
                 AND (o.subscriber_id IS NULL OR gone.subscriber_id = o.subscriber_id))
  AND NOT EXISTS (SELECT 1 FROM payments live WHERE live.tenant_id = o.tenant_id AND live.deleted_at IS NULL AND ${SAME_MONEY('live')})`;

/** After a payment is deleted: the order it was the money of goes with it, in the same transaction. */
async function archiveOrdersLeftByPayment(conn, { tenantId, paymentId }) {
  const [[pay]] = await conn.query('SELECT id, transaction_id FROM payments WHERE id=? AND tenant_id=? LIMIT 1', [paymentId, tenantId]);
  if (!pay) return;
  await conn.query(
    `UPDATE orders o SET o.deleted_at = NOW() WHERE o.tenant_id = ? AND o.transaction_id IN (?) AND ${ORDER_WITHOUT_MONEY}`,
    [tenantId, [pay.id, pay.transaction_id].filter(Boolean)]);
}

module.exports = { ORDER_WITHOUT_MONEY, archiveOrdersLeftByPayment };
