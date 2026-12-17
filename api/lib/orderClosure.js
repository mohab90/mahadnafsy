'use strict';

// What hangs on an order of the site's, closed with it when the order is deleted or refused (17 Dec 2026, the owner: a test client whose orders were
// rejected and deleted still showed, on his file, the receipts waiting for review, the payment «تحت المراجعة», a consultation «PENDING» and three
// certificates as if wanted). The order went; nothing that hung on it did. closeWhatHangsOnOrders is the one step every way an order goes takes.
//

// A certificate asked for on the site is a request (certificate_requests) and the order that pays it (orders.type='certificate', item_id = the
// request). The request was written the moment the client opened the payment page, with the name and the national ID typed there; when the order
// went — deleted, or refused because nothing was paid — the request stayed «PRICED» in «الشهادات» as if it was wanted (17 Dec 2026, the owner:
// a test client's three deleted certificate orders left three certificates, each with its own English name and national ID).
//
// (Statuses are compared as stored: the columns are case-insensitive, utf8mb4_unicode_ci.)
// The request goes with its order when nothing was paid for it: no payment points at it, no other order of it is still open, and it never left the
// stage before payment (PENDING / PRICED). A paid or started certificate is never touched here — it is the certificates desk's.

const OPEN_STAGES = ['PENDING', 'PRICED'];

/**
 * The unpaid certificate requests of these orders, removed; resolves their ids. Inside the caller's transaction (`db` its connection), after the
 * orders were deleted or refused.
 */
async function dropUnpaidCertificatesOfOrders(db, { tenantId, orderIds }) {
  const ids = [...new Set((orderIds || []).filter(Boolean).map(String))];
  if (!ids.length) return [];
  const [orders] = await db.query(
    `SELECT DISTINCT o.item_id FROM orders o
      WHERE o.tenant_id = ? AND o.id IN (${ids.map(() => '?').join(',')}) AND o.type = 'certificate' AND COALESCE(o.item_id, '') <> ''`,
    [tenantId, ...ids]);
  const requestIds = orders.map(row => String(row.item_id));
  if (!requestIds.length) return [];
  const [requests] = await db.query(
    `SELECT cr.id FROM certificate_requests cr
      WHERE cr.tenant_id = ? AND cr.id IN (${requestIds.map(() => '?').join(',')}) AND cr.status IN (${OPEN_STAGES.map(() => '?').join(',')})
        AND COALESCE(cr.paid_amount, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id = cr.tenant_id AND p.certificate_request_id = cr.id AND p.deleted_at IS NULL AND p.status <> 'failed')
        AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.tenant_id = cr.tenant_id AND o.item_id = cr.id AND o.type = 'certificate'
                          AND o.deleted_at IS NULL AND o.status NOT IN ('failed', 'cancelled'))
      FOR UPDATE`,
    [tenantId, ...requestIds, ...OPEN_STAGES]);
  const gone = requests.map(row => String(row.id));
  if (!gone.length) return [];
  await db.query(`DELETE FROM certificate_requests WHERE tenant_id = ? AND id IN (${gone.map(() => '?').join(',')})`, [tenantId, ...gone]);
  return gone;
}

/**
 * Closes what the orders carried: receipts still waiting are refused (with `reason`), the payment intents and attempts waiting on them are cancelled, a consultation
 * still waiting for its payment is cancelled, and an unpaid certificate request is removed. Inside the caller's transaction, after the orders went.
 * Nothing paid or confirmed is touched.
 */
async function closeWhatHangsOnOrders(db, { tenantId, orderIds, reason = 'الطلب اتلغى' }) {
  const ids = [...new Set((orderIds || []).filter(Boolean).map(String))];
  if (!ids.length) return { proofs: 0, intents: 0, consultations: 0, certificates: [] };
  const list = ids.map(() => '?').join(',');
  const note = String(reason || 'الطلب اتلغى').slice(0, 500);
  const [proofs] = await db.query(
    `UPDATE payment_proofs SET status='REJECTED', reviewer_note=COALESCE(NULLIF(reviewer_note, ''), ?), reviewed_at=COALESCE(reviewed_at, NOW())
      WHERE tenant_id=? AND order_id IN (${list}) AND status='PENDING'`, [note, tenantId, ...ids]);
  await db.query(
    `UPDATE payment_attempts a JOIN payment_intents i ON i.id=a.intent_id AND i.tenant_id=a.tenant_id
        SET a.status='cancelled', a.error_code='ORDER_CLOSED'
      WHERE a.tenant_id=? AND i.order_id IN (${list}) AND a.status='proof_submitted'`, [tenantId, ...ids]);
  const [intents] = await db.query(
    `UPDATE payment_intents SET status='cancelled', failure_code='ORDER_CLOSED'
      WHERE tenant_id=? AND order_id IN (${list}) AND status IN ('created', 'under_review')`, [tenantId, ...ids]);
  const [consultations] = await db.query(
    `UPDATE consultations SET status='CANCELLED'
      WHERE tenant_id=? AND order_id IN (${list}) AND deleted_at IS NULL AND status='PENDING'`, [tenantId, ...ids]);
  const certificates = await dropUnpaidCertificatesOfOrders(db, { tenantId, orderIds: ids });
  return { proofs: proofs.affectedRows || 0, intents: intents.affectedRows || 0, consultations: consultations.affectedRows || 0, certificates };
}

module.exports = { closeWhatHangsOnOrders, dropUnpaidCertificatesOfOrders };
