'use strict';

// A consultation was marked completed (by the lecturer, the administration or the old therapist screen): the lecturer's
// fee is recorded for the accounts team to approve (lib/instructorPay.js) and the client is asked to rate the session
// (lib/consultationRating.js). Idempotent — the fee is keyed on the consultation and the invitation has a dedupe key —
// so every route that completes one simply calls this, whether or not the status was already COMPLETED.

const logger = require('./logger');
const { recordConsultationFee } = require('./instructorPay');
const { inviteToRateConsultation } = require('./consultationRating');

/**
 * A booking made on the site is opened against its order and stamped paid when that order is paid (lib/consultationRequests.js), so one that carries an order
 * which is not paid and has no paid time is still waiting for its money. A consultation the desk entered has no order and is not judged here.
 */
const awaitsPayment = row => Boolean(row.order_id) && !row.paid_at && row.order_status !== 'PAID';

async function consultationAwaitsPayment(db, { tenantId, consultationId }) {
  const [[row]] = await db.query(
    `SELECT c.order_id, c.paid_at, o.status AS order_status FROM consultations c LEFT JOIN orders o ON o.id=c.order_id AND o.tenant_id=c.tenant_id
      WHERE c.id=? AND c.tenant_id=? AND c.deleted_at IS NULL LIMIT 1`, [consultationId, tenantId]);
  return Boolean(row) && awaitsPayment(row);
}

async function onConsultationCompleted(db, { tenantId, consultationId, actor = null }) {
  try {
    const [[consultation]] = await db.query(
      `SELECT c.id, c.status, c.therapist_id, c.client_name, c.client_phone, c.amount, c.currency, c.session_duration_minutes,
              c.order_id, c.paid_at, o.status AS order_status, t.name AS therapist_name
         FROM consultations c LEFT JOIN therapists t ON t.id=c.therapist_id AND t.tenant_id=c.tenant_id
         LEFT JOIN orders o ON o.id=c.order_id AND o.tenant_id=c.tenant_id
        WHERE c.id=? AND c.tenant_id=? AND c.deleted_at IS NULL LIMIT 1`, [consultationId, tenantId]);
    // No fee is recorded, and no rating asked for, on an amount nobody has paid.
    if (!consultation || consultation.status !== 'COMPLETED' || awaitsPayment(consultation)) return { fee: false, invited: false };
    const fee = await recordConsultationFee(db, { tenantId, consultation, actor });
    const invited = await inviteToRateConsultation(db, { tenantId, consultation, lecturerName: consultation.therapist_name || '' });
    return { fee: fee.recorded, invited };
  } catch (error) {
    // Completing a session must never fail because the money or the invitation could not be written.
    logger.warn('[consultation-completed] follow-ups failed:', error.message);
    return { fee: false, invited: false };
  }
}

module.exports = { onConsultationCompleted, consultationAwaitsPayment };
