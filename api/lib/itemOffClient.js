'use strict';

// What follows a course or track coming off a client — by «مسح الكورس» on the client (lib/clientCourseActions.js removeClientCourse) or because the last payment for it was
// deleted (lib/paymentCorrections.js voidPayment). 18 Dec 2026 live test (C160884): after its three payments were deleted the course was gone, but its instalment plan stayed
// with four scheduled instalments — a debt the client no longer owed, on the late lists and the collections targets — and the certificate request for it stayed
// «بانتظار الدفع» with no way to remove it from the client's file.
//
//   - its open instalment plans are closed (lib/planFollowsMoney.js closeItemPlans): what was paid stays as history, the open instalments go, the plan is 'cancelled';
//   - a certificate request for it that nothing was paid on (still waiting for payment, no live payment tied to it) is removed, as the desk's own delete would;
//   - any other certificate request for it (money is on it) stays, with a line in its note for the desk to settle it (refund, move it, or delete it on purpose).
//
// Runs inside the caller's transaction. Returns what it did, for the client's history.

const planFollowsMoney = require('./planFollowsMoney');

const WAITING = ['PENDING', 'PRICED'];

/** The certificate requests of the client for this item: its own course or track, else (a request that names none) the item its payments named. */
async function certificatesOfItem(db, { tenantId, subscriberId, itemId }) {
  const [rows] = await db.query(
    `SELECT cr.id, cr.type, cr.status, cr.paid_amount, cr.prior_paid,
            (SELECT COUNT(*) FROM payments lp WHERE lp.tenant_id = cr.tenant_id AND lp.certificate_request_id = cr.id AND lp.deleted_at IS NULL) AS live_payments
       FROM certificate_requests cr
      WHERE cr.tenant_id = ? AND cr.subscriber_id = ?
        AND (cr.course_id = ? OR cr.bundle_id = ?
          OR (cr.course_id IS NULL AND cr.bundle_id IS NULL AND EXISTS (
                SELECT 1 FROM payments rp WHERE rp.tenant_id = cr.tenant_id AND rp.certificate_request_id = cr.id AND (rp.course_id = ? OR rp.bundle_id = ?))))
      FOR UPDATE`,
    [tenantId, subscriberId, itemId, itemId, itemId, itemId]);
  return Array.isArray(rows) ? rows : [];
}

/** Is a request one nothing was paid on: still waiting for its payment, no payment tied to it that is not deleted, nothing paid before the system. */
const unpaidRequest = row => WAITING.includes(String(row.status || '').toUpperCase())
  && !(Number(row.live_payments) > 0) && !(Number(row.paid_amount) > 0) && !(Number(row.prior_paid) > 0);

/**
 * @returns {Promise<{ closed: Array<{ amount: number, due: string, currency: string }>, removedCertificates: string[], flaggedCertificates: string[] }>}
 */
async function itemOffClient(db, { tenantId, subscriberId, courseId = null, bundleId = null, today, title = '' }) {
  const itemId = bundleId || courseId;
  if (!subscriberId || !itemId) return { closed: [], removedCertificates: [], flaggedCertificates: [] };
  // read through the module, so a test can stand in for it
  const closed = await planFollowsMoney.closeItemPlans(db, { tenantId, subscriberId, courseId: bundleId ? null : courseId, bundleId: bundleId || null, today });
  const removedCertificates = [];
  const flaggedCertificates = [];
  for (const row of await certificatesOfItem(db, { tenantId, subscriberId, itemId })) {
    if (unpaidRequest(row)) {
      await db.query('DELETE FROM certificate_requests WHERE id = ? AND tenant_id = ?', [row.id, tenantId]);
      removedCertificates.push(row.type || row.id);
    } else if (!['DELIVERED', 'RETURNED'].includes(String(row.status || '').toUpperCase())) {
      const line = `⚠️ الكورس${title ? ` «${title}»` : ''} اتشال من العميل — راجع الشهادة دي (استرداد أو نقل أو مسح)`;
      await db.query(
        `UPDATE certificate_requests SET admin_note = CONCAT(COALESCE(admin_note, ''), IF(admin_note IS NULL OR admin_note = '', '', ' | '), ?)
          WHERE id = ? AND tenant_id = ? AND (admin_note IS NULL OR admin_note NOT LIKE CONCAT('%', ?, '%'))`,
        [line.slice(0, 400), row.id, tenantId, line.slice(0, 400)]);
      flaggedCertificates.push(row.type || row.id);
    }
  }
  return { closed, removedCertificates, flaggedCertificates };
}

/** The history's words for what itemOffClient did beside the plans (lib/clientCourseActions.js closedText says the plans). */
function certificatesText({ removedCertificates = [], flaggedCertificates = [] }) {
  return (removedCertificates.length ? ` · اتشال طلب شهادة مكانش عليه فلوس (${removedCertificates.join('، ')})` : '')
    + (flaggedCertificates.length ? ` · طلب شهادة عليه فلوس محتاج مراجعة (${flaggedCertificates.join('، ')})` : '');
}

module.exports = { itemOffClient, certificatesText, unpaidRequest };
