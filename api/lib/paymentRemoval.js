'use strict';

// Taking one payment out (voiding it) with everything that follows it, in the caller's transaction: the payment's journal reversed and its commissions, fees, plan and access settled
// (lib/paymentCorrections.js voidPayment), the order it left without money archived, and its receipt number exempted from the sequence check. One path for the register's delete
// button (routes/payment-corrections.js) and for «حذف العميل / الدفعات» on a client (routes/core/catalog.js), so the two can never remove a payment differently.

const { voidPayment } = require('./paymentCorrections');
const { archiveOrdersLeftByPayment } = require('./orderWithoutMoney');
const { exemptSequenceNumber } = require('./receiptNumbers');

/** @returns {Promise<object>} what voidPayment answers */
async function removePayment(conn, { tenantId, paymentId, actor, actorEmail = null, reason }) {
  const voided = await voidPayment(conn, { tenantId, paymentId, actor, reason });
  await archiveOrdersLeftByPayment(conn, { tenantId, paymentId });
  // Only the owner/admin reach a delete (requireMoneyDeleteRight): a receipt they delete is not a gap to warn about (16 Nov 2026).
  const [[gone]] = await conn.query('SELECT branch, receipt_no FROM payments WHERE id=? AND tenant_id=? LIMIT 1', [paymentId, tenantId]);
  if (gone?.receipt_no) await exemptSequenceNumber(conn, { tenantId, kind: 'receipt', branch: gone.branch, number: gone.receipt_no, reason: 'deleted_by_admin', actor: actorEmail });
  return voided;
}

module.exports = { removePayment };
