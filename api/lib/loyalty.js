'use strict';

const { pool } = require('./db');
const { toEgp } = require('./finance');
const { uuidv4 } = require('./id');
const logger = require('./logger').child({ lib: 'loyalty' });

function normalizePoints(points) {
  const n = Number(points);
  if (!Number.isInteger(n) || n <= 0) {
    const err = new Error('points must be a positive integer');
    err.statusCode = 400;
    throw err;
  }
  return n;
}

function requireTenantId(tenantId) {
  const value = String(tenantId || '').trim();
  if (!value) {
    const err = new Error('tenant id is required');
    err.statusCode = 400;
    throw err;
  }
  return value;
}

async function getBalance(tenantId, subscriberId) {
  const scopedTenantId = requireTenantId(tenantId);
  const [[row]] = await pool.query(
    `SELECT id, loyalty_points
     FROM subscribers
     WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
     LIMIT 1`,
    [subscriberId, scopedTenantId]
  );
  if (!row) {
    const err = new Error('subscriber not found');
    err.statusCode = 404;
    throw err;
  }
  return Number(row.loyalty_points || 0);
}

async function addLedger(conn, data) {
  await conn.query(
    `INSERT INTO loyalty_ledger
       (id, tenant_id, subscriber_id, points, balance_after, reason, reference_type, reference_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuidv4(),
      data.tenantId || null,
      data.subscriberId,
      data.points,
      data.balanceAfter,
      data.reason || 'manual',
      data.referenceType || null,
      data.referenceId || null,
      data.createdBy || null,
    ]
  );
}

async function awardPoints(tenantId, subscriberId, points, options = {}) {
  const scopedTenantId = requireTenantId(tenantId);
  const amount = normalizePoints(points);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[subscriber]] = await conn.query(
      `SELECT id, tenant_id, loyalty_points
       FROM subscribers
       WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
       FOR UPDATE`,
      [subscriberId, scopedTenantId]
    );
    if (!subscriber) {
      const err = new Error('subscriber not found');
      err.statusCode = 404;
      throw err;
    }

    const balanceAfter = Number(subscriber.loyalty_points || 0) + amount;
    await conn.query(
      'UPDATE subscribers SET loyalty_points = ? WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
      [balanceAfter, subscriberId, scopedTenantId]
    );
    await addLedger(conn, {
      ...options,
      tenantId: scopedTenantId,
      subscriberId,
      points: amount,
      balanceAfter,
    });
    await conn.commit();
    return { subscriberId, points: amount, balance: balanceAfter };
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.warn('awardPoints failed', { subscriberId, error: error.message });
    throw error;
  } finally {
    conn.release();
  }
}

async function redeemPoints(tenantId, subscriberId, points, options = {}) {
  const scopedTenantId = requireTenantId(tenantId);
  const amount = normalizePoints(points);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[subscriber]] = await conn.query(
      `SELECT id, tenant_id, loyalty_points
       FROM subscribers
       WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
       FOR UPDATE`,
      [subscriberId, scopedTenantId]
    );
    if (!subscriber) {
      const err = new Error('subscriber not found');
      err.statusCode = 404;
      throw err;
    }

    const current = Number(subscriber.loyalty_points || 0);
    if (current < amount) {
      const err = new Error('insufficient loyalty points');
      err.statusCode = 409;
      throw err;
    }

    const balanceAfter = current - amount;
    await conn.query(
      'UPDATE subscribers SET loyalty_points = ? WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL',
      [balanceAfter, subscriberId, scopedTenantId]
    );
    await addLedger(conn, {
      ...options,
      tenantId: scopedTenantId,
      subscriberId,
      points: -amount,
      balanceAfter,
    });
    await conn.commit();
    return { subscriberId, points: -amount, balance: balanceAfter };
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.warn('redeemPoints failed', { subscriberId, error: error.message });
    throw error;
  } finally {
    conn.release();
  }
}

async function listLedger(tenantId, subscriberId, limit = 100) {
  const scopedTenantId = requireTenantId(tenantId);
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 300);
  const [rows] = await pool.query(
    `SELECT id, points, balance_after, reason, reference_type, reference_id, created_by, created_at
     FROM loyalty_ledger
     WHERE subscriber_id = ? AND tenant_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
    [subscriberId, scopedTenantId, safeLimit]
  );
  return rows;
}

function pointsForAmount(amountEgp) {
  const egpPerPoint = Math.max(parseInt(process.env.LOYALTY_EGP_PER_POINT || '100', 10) || 100, 1);
  return Math.floor((Number(amountEgp) || 0) / egpPerPoint);
}

async function awardPointsForPayment(payment) {
  if (!payment?.subscriberId && !payment?.subscriber_id) return { skipped: true, reason: 'missing subscriber' };
  const subscriberId = payment.subscriberId || payment.subscriber_id;
  const referenceId = payment.paymentId || payment.id;
  if (!referenceId) return { skipped: true, reason: 'missing payment id' };

  try {
    let tenantId = payment.tenantId || payment.tenant_id || null;
    if (!tenantId) {
      // Compatibility for trusted payment producers that predate tenant-aware
      // loyalty calls. Subscriber ids are global primary keys.
      const [[subscriber]] = await pool.query(
        'SELECT tenant_id FROM subscribers WHERE id = ? AND deleted_at IS NULL LIMIT 1',
        [subscriberId]
      );
      tenantId = subscriber?.tenant_id || null;
    }
    // The rate is one point per LOYALTY_EGP_PER_POINT, so a payment in another
    // currency has to be converted before it is divided. Counted raw, a 500 SAR
    // order earned five points where the same purchase in Egypt (~6,500 EGP)
    // earned sixty-five. toEgp fails closed on a stale snapshot, which loses the
    // points rather than awarding a thirteenth of them.
    const amountEgp = payment.amountEgp ?? payment.amount_egp
      ?? await toEgp(payment.amount, payment.currency, tenantId || undefined);
    const points = pointsForAmount(amountEgp);
    if (points <= 0) return { skipped: true, reason: 'amount below threshold' };
    return await awardPoints(tenantId, subscriberId, points, {
      reason: payment.reason || 'paid_payment',
      referenceType: 'payment',
      referenceId,
      createdBy: payment.createdBy || 'system',
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return { skipped: true, reason: 'already awarded' };
    }
    throw error;
  }
}

/**
 * Takes back the points a payment earned, in the share of it that was refunded
 * (QA 34): a refunded payment kept its points, so a client could buy, earn,
 * refund and keep the reward. Runs inside the refund's own transaction.
 *
 * The share counts every approved refund on the payment, this one included,
 * less what earlier refunds already took back, so two partial refunds together
 * take back what one full refund would. Points already spent are not taken
 * below zero: what is left of the balance is taken, and the rest is let go.
 * One ledger row per refund (uniq_loyalty_subscriber_reference keeps it once).
 */
async function takeBackPointsForRefund(conn, { tenantId, subscriberId, paymentId, refundId, paymentAmount }) {
  const scopedTenantId = requireTenantId(tenantId);
  if (!subscriberId || !paymentId || !refundId || !(Number(paymentAmount) > 0)) return { skipped: true };
  const [[earned]] = await conn.query(
    `SELECT COALESCE(SUM(points),0) AS points FROM loyalty_ledger
      WHERE tenant_id=? AND subscriber_id=? AND reference_type='payment' AND reference_id=? AND points>0`,
    [scopedTenantId, subscriberId, paymentId]);
  const awarded = Number(earned?.points) || 0;
  if (awarded <= 0) return { skipped: true };
  const [[refunded]] = await conn.query(
    `SELECT COALESCE(SUM(refunded_amount),0) AS amount FROM refund_requests
      WHERE tenant_id=? AND payment_id=? AND status IN ('APPROVED','REFUNDED')`,
    [scopedTenantId, paymentId]);
  const [[taken]] = await conn.query(
    `SELECT COALESCE(-SUM(l.points),0) AS points FROM loyalty_ledger l
       JOIN refund_requests rr ON rr.id=l.reference_id AND rr.tenant_id=l.tenant_id
      WHERE l.tenant_id=? AND l.subscriber_id=? AND l.reference_type='refund' AND rr.payment_id=?`,
    [scopedTenantId, subscriberId, paymentId]);
  const share = Math.min(1, (Number(refunded?.amount) || 0) / Number(paymentAmount));
  const due = Math.floor(awarded * share + 1e-9) - (Number(taken?.points) || 0);
  if (due <= 0) return { skipped: true };
  const [[subscriber]] = await conn.query(
    'SELECT loyalty_points FROM subscribers WHERE id=? AND tenant_id=? FOR UPDATE', [subscriberId, scopedTenantId]);
  if (!subscriber) return { skipped: true };
  const current = Number(subscriber.loyalty_points || 0);
  const points = Math.min(due, current);
  if (points <= 0) return { skipped: true, reason: 'points already spent' };
  const balanceAfter = current - points;
  await conn.query('UPDATE subscribers SET loyalty_points=? WHERE id=? AND tenant_id=?', [balanceAfter, subscriberId, scopedTenantId]);
  await addLedger(conn, {
    tenantId: scopedTenantId, subscriberId, points: -points, balanceAfter,
    reason: 'refund', referenceType: 'refund', referenceId: refundId, createdBy: 'system',
  });
  return { subscriberId, points: -points, balance: balanceAfter };
}

module.exports = {
  takeBackPointsForRefund,
  awardPoints,
  awardPointsForPayment,
  redeemPoints,
  getBalance,
  listLedger,
};
