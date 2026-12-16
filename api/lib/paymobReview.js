'use strict';
// Paymob money the system has to hear about even when it cannot credit it (QA 22 and 23, 12 Dec 2026; the owner, 13 Dec 2026:
// «لازم تسمع عندنا اي عمليه تبع باي موب»).
//
// - A capture that cannot pay its order — the amount or the currency is not the order's, the order was already paid by another
//   transaction, or it was cancelled — was a log line only: the card was charged and nobody was told. It is now a row on the incoming
//   transfers ledger (lib/incomingTransfers.js), on the Paymob box, free to be tied to the payment it belongs to, and the accounts are told.
// - A refund or a void made from Paymob's own dashboard never reached the books. It is now a refund request on the payment it returned,
//   marked as Paymob's (created_by = PAYMOB_GATEWAY_ACTOR), and the accounts are told. Approving it books the refund as any other;
//   a Paymob payment may be reversed only this way, because here the gateway itself says the money went back (lib/refunds.js).

const logger = require('./logger').child({ module: 'paymob-review' });
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { cairoToday } = require('./dates');
const { PAYMOB } = require('./boxCatalog');
const { createNotification } = require('./notification');

/** Who opened a refund request that Paymob's own callback reported. */
const PAYMOB_GATEWAY_ACTOR = 'paymob';

const round2 = value => Math.round(Number(value) * 100) / 100;
const endsWith = text => `%${String(text).replace(/[\\%_]/g, ch => `\\${ch}`)}`;

/**
 * Captured money that did not pay its order, held on the ledger for the accounts. Repeated callbacks for one transaction add one row.
 * @returns {Promise<{ held: boolean, transferId?: string, duplicate?: boolean }>}
 */
async function holdCapturedMoney({ tenantId, order, transactionId = null, capture = null, reason }, db = pool) {
  const cents = capture && Number.isFinite(capture.amountCents) && capture.amountCents > 0 ? capture.amountCents : null;
  const amount = cents != null ? cents / 100 : Number(order.charge_amount) > 0 ? Number(order.charge_amount) : Number(order.amount);
  const currency = String(capture?.currency || order.charge_currency || order.currency || 'EGP').toUpperCase().slice(0, 3);
  if (!(amount > 0)) {
    logger.error('[paymob] money to hold has no amount', { orderId: order.id, transactionId, reason });
    return { held: false };
  }
  const reference = String(transactionId || `paymob-order-${order.id}`).slice(0, 191);
  const note = `دفعة كارت من Paymob محتاجة مراجعة: ${reason} — طلب ${order.id}${transactionId ? ` | معاملة ${transactionId}` : ''}`;
  const insert = ref => db.query(
    `INSERT INTO incoming_transfers
       (id, tenant_id, amount, currency, method, reference, sender_name, sender_phone, received_on, note, recorded_by, recorded_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,NULL,'Paymob')`,
    [id, tenantId, round2(amount), currency, PAYMOB, ref, order.customer_name || null, order.customer_phone || null, cairoToday(), note.slice(0, 2000)]);
  const id = uuidv4();
  try {
    await insert(reference);
  } catch (error) {
    if (error?.code !== 'ER_DUP_ENTRY') throw error;
    const [[same]] = await db.query(
      'SELECT id FROM incoming_transfers WHERE tenant_id=? AND method=? AND reference=? LIMIT 1', [tenantId, PAYMOB, reference]);
    if (same) return { held: true, transferId: same.id, duplicate: true };
    // Another transfer holds the same digits (an operation number typed on another box): Paymob's is told apart by its name.
    await insert(`Paymob ${reference}`.slice(0, 191));
  }
  createNotification('payment', '⚠️ فلوس اتخصمت بالكارت ومحتاجة مراجعة الحسابات',
    `${reason} — ${order.customer_name || order.customer_email || 'عميل'} — ${round2(amount)} ${currency} — متسجلة في التحويلات الواردة على Paymob`,
    { orderId: order.id, transferId: id, transactionId, amount: round2(amount), currency, link: '/dashboard?tab=orders' }, tenantId)
    .catch(error => logger.warn('[paymob] hold notification failed', { orderId: order.id, error: error.message }));
  logger.warn('[paymob] captured money held for review', { orderId: order.id, transactionId, amount, currency, reason });
  return { held: true, transferId: id };
}

/**
 * A refund or a void that Paymob reports (paymobGateway.paymobReversal), recorded once per Paymob transaction.
 * @returns {Promise<{ recorded?: boolean, refundRequestId?: string, duplicate?: boolean, noPayment?: boolean }>}
 */
async function recordGatewayReversal({ tenantId, merchantOrderId, transactionId = null, reversal }, db = pool) {
  const word = reversal.kind === 'void' ? 'إلغاء' : 'استرداد';
  const ids = [transactionId, reversal.parentTransactionId].filter(Boolean).map(String);
  const orderPaymentId = `paymob-${merchantOrderId}`;
  const [[byTransaction]] = ids.length ? await db.query(
    `SELECT id, subscriber_id, amount, currency, transaction_id FROM payments
      WHERE tenant_id=? AND deleted_at IS NULL AND transaction_id IN (?) ORDER BY created_at LIMIT 1`, [tenantId, ids]) : [[null]];
  let payment = byTransaction || null;
  if (!payment) {
    // Money that was held, not credited (holdCapturedMoney): what went back is noted on its row.
    const [[held]] = ids.length ? await db.query(
      `SELECT id, amount, currency, note FROM incoming_transfers WHERE tenant_id=? AND method=? AND (reference IN (?) OR reference IN (?)) LIMIT 1`,
      [tenantId, PAYMOB, ids, ids.map(ref => `Paymob ${ref}`)]) : [[null]];
    if (held) {
      const line = `${word} من لوحة Paymob${transactionId ? ` (معاملة ${transactionId})` : ''} يوم ${cairoToday()}`;
      if (!String(held.note || '').includes(line)) {
        await db.query('UPDATE incoming_transfers SET note=CONCAT(COALESCE(note,\'\'), ?) WHERE id=? AND tenant_id=?', [` | ${line}`, held.id, tenantId]);
        createNotification('payment', `↩️ ${word} من لوحة Paymob على فلوس مستنية مراجعة`,
          `${line} — راجع التحويل الوارد على Paymob`, { transferId: held.id, orderId: merchantOrderId, link: '/dashboard?tab=orders' }, tenantId)
          .catch(() => {});
      }
      return { recorded: true, heldTransferId: held.id };
    }
    const [[ofOrder]] = await db.query(
      'SELECT id, subscriber_id, amount, currency, transaction_id FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
      [orderPaymentId, tenantId]);
    payment = ofOrder || null;
  }
  if (!payment) {
    logger.error('[paymob] a refund or void with no payment to put it on', { merchantOrderId, transactionId, reversal });
    createNotification('payment', `⚠️ ${word} من لوحة Paymob مش لاقي دفعته`,
      `طلب ${merchantOrderId}${transactionId ? ` — معاملة ${transactionId}` : ''} — راجع Paymob والحسابات`,
      { orderId: merchantOrderId, transactionId, link: '/dashboard?tab=payments' }, tenantId).catch(() => {});
    return { noPayment: true };
  }
  const key = `معاملة Paymob ${transactionId || reversal.parentTransactionId || merchantOrderId}`;
  // The reason ends with the key: matched at its end, so transaction 12 is not found inside transaction 123.
  const [[already]] = await db.query(
    `SELECT id FROM refund_requests WHERE tenant_id=? AND payment_id=? AND created_by=? AND reason LIKE ? LIMIT 1`,
    [tenantId, payment.id, PAYMOB_GATEWAY_ACTOR, endsWith(key)]);
  if (already) return { duplicate: true, refundRequestId: already.id };
  // One refund reaches us twice: the transaction that returns the money, and Paymob's update of the payment it returned (is_refunded), each with
  // its own transaction id — and it was booked twice. What is still to record is what the payment has had returned, less what is recorded on it
  // already: the update carries the total returned on the payment, a returning transaction its own amount, never past what the payment took.
  const [[recorded]] = await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM refund_requests
      WHERE tenant_id=? AND payment_id=? AND created_by=? AND UPPER(COALESCE(status, '')) <> 'REJECTED'`,
    [tenantId, payment.id, PAYMOB_GATEWAY_ACTOR]);
  const alreadyRecorded = Number(recorded?.total) || 0;
  const reported = reversal.amountCents ? reversal.amountCents / 100 : Number(payment.amount);
  const amount = round2(reversal.inAll
    ? reported - alreadyRecorded
    : Math.min(reported, (Number(payment.amount) || reported) - alreadyRecorded));
  if (!(amount > 0.004)) return { duplicate: true };
  const currency = String(reversal.currency || payment.currency || 'EGP').toUpperCase();
  const id = uuidv4();
  await db.query(
    'INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, currency, reason, created_by) VALUES (?,?,?,?,?,?,?,?)',
    [id, tenantId, payment.subscriber_id || '', payment.id, round2(amount), currency,
      `${word} اتعمل من لوحة Paymob والفلوس رجعت للعميل — اعتمده عشان يتسجل في الحسابات — طلب ${merchantOrderId} | ${key}`,
      PAYMOB_GATEWAY_ACTOR]);
  createNotification('refund', `↩️ ${word} اتعمل من لوحة Paymob`,
    `${round2(amount)} ${currency} على دفعة ${payment.id} — اعتمد طلب الاسترداد عشان يتسجل في الحسابات`,
    { refundId: id, paymentId: payment.id, orderId: merchantOrderId, link: '/dashboard?tab=refunds' }, tenantId).catch(() => {});
  return { recorded: true, refundRequestId: id };
}

module.exports = { holdCapturedMoney, recordGatewayReversal, PAYMOB_GATEWAY_ACTOR };
