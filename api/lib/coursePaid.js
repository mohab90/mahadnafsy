'use strict';

const { agreedPrice } = require('./agreedPrice');
const { moneyOf } = require('./itemMoney');

// Share of the agreed price that must be in before a course counts as paid for —
// the same for the automatic certificate (lib/autoCertificate.js), a completion
// recorded by staff and a client's own certificate request. Those two took any
// payment at all (CRIT-04 of the 7 Oct 2026 audit): a 25% instalment earned
// the certificate the automatic sweep would have held back.
// «لاي عميل خلص فلوسه او 90 % من فلوسه» (8 Oct 2026) — was 95%.
const PAID_SHARE = 0.9;

/**
 * Has this client paid for this course — on the course itself or on a track
 * that holds it, by its payment rows (a refund takes its amount back; the
 * certificate, carnet or book paid for beside it is not the course) and by
 * «مدفوع قبل السيستم» (client_item_money.prior_paid, the money of an old sheet's
 * «المحصل»): at least PAID_SHARE of the price agreed for it (lib/agreedPrice.js).
 * When no price is known anywhere, any money in counts, as it always did.
 *
 * Most Dokki clients' money is priorPaid with no payment row (1,609 of 1,919
 * on 3 October): it counts the same as a payment.
 */
async function hasPaidForCourse(db, { tenantId, subscriberId, courseId }) {
  const prior = (await moneyOf(db, { tenantId, subscriberId })).priorPaid;
  const [tracks] = await db.query('SELECT bundle_id FROM bundle_courses WHERE tenant_id=? AND course_id=?', [tenantId, courseId]);
  const items = [{ courseId, bundleId: null, key: String(courseId) },
    ...tracks.map(track => ({ courseId: null, bundleId: track.bundle_id, key: `bundle:${track.bundle_id}` }))];

  for (const item of items) {
    const [byCurrency] = await db.query(
      `SELECT currency, SUM(amount) AS paid FROM payments
        WHERE tenant_id=? AND subscriber_id=? AND status='paid' AND deleted_at IS NULL
          AND COALESCE(payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER')
          AND ${item.bundleId ? 'bundle_id=?' : 'course_id=? AND bundle_id IS NULL'}
        GROUP BY currency ORDER BY paid DESC`,
      [tenantId, subscriberId, item.bundleId || item.courseId]
    );
    const currency = byCurrency[0]?.currency || 'EGP';
    const paid = (Number(byCurrency[0]?.paid) || 0) + (Number(prior[item.key]) || 0);
    if (paid <= 0) continue;
    const price = await agreedPrice(db, { tenantId, subscriberId, courseId: item.courseId, bundleId: item.bundleId, currency });
    if (!price || paid >= price * PAID_SHARE) return true;
  }
  return false;
}

/**
 * Has this client paid for this TRACK (مسار): its own payments and its own «مدفوع قبل السيستم», at least PAID_SHARE of the price agreed for
 * it. The certificate of a track is earned this way — a client who booked a track gets the track's certificate, not one for each course in it.
 */
async function hasPaidForBundle(db, { tenantId, subscriberId, bundleId }) {
  const prior = (await moneyOf(db, { tenantId, subscriberId })).priorPaid;
  const [byCurrency] = await db.query(
    `SELECT currency, SUM(amount) AS paid FROM payments
      WHERE tenant_id=? AND subscriber_id=? AND status='paid' AND deleted_at IS NULL
        AND COALESCE(payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER') AND bundle_id=?
      GROUP BY currency ORDER BY paid DESC`,
    [tenantId, subscriberId, bundleId]);
  const currency = byCurrency[0]?.currency || 'EGP';
  const paid = (Number(byCurrency[0]?.paid) || 0) + (Number(prior[`bundle:${bundleId}`]) || 0);
  if (paid <= 0) return false;
  const price = await agreedPrice(db, { tenantId, subscriberId, courseId: null, bundleId, currency });
  return !price || paid >= price * PAID_SHARE;
}

/**
 * Has this client paid ANYTHING for the item — a payment row that stands, or «مدفوع قبل السيستم»? The floor under a certificate added by hand without
 * the 90% (routes/instituteCertificates.js): a certificate for a client who paid nothing at all is no one's decision to make.
 */
async function hasPaidAnythingFor(db, { tenantId, subscriberId, courseId = null, bundleId = null }) {
  const prior = (await moneyOf(db, { tenantId, subscriberId })).priorPaid;
  const [tracks] = bundleId ? [[]] : await db.query('SELECT bundle_id FROM bundle_courses WHERE tenant_id=? AND course_id=?', [tenantId, courseId]);
  const keys = bundleId ? [`bundle:${bundleId}`] : [String(courseId), ...tracks.map(track => `bundle:${track.bundle_id}`)];
  if (keys.some(key => Number(prior[key]) > 0)) return true;
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS n FROM payments
      WHERE tenant_id=? AND subscriber_id=? AND status='paid' AND deleted_at IS NULL AND amount > 0
        AND COALESCE(payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER')
        AND ${bundleId ? 'bundle_id=?' : '(course_id=? OR bundle_id IN (SELECT bc.bundle_id FROM bundle_courses bc WHERE bc.tenant_id=? AND bc.course_id=?))'}`,
    bundleId ? [tenantId, subscriberId, bundleId] : [tenantId, subscriberId, courseId, tenantId, courseId]);
  return Number(row.n) > 0;
}

module.exports = { PAID_SHARE, hasPaidAnythingFor, hasPaidForBundle, hasPaidForCourse };
