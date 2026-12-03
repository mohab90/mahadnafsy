'use strict';

// «تكلفة الكورس كاملة» on «الطلبات والمدفوعات» (the owner, 3 Dec 2026: «محتاجين نخلي في عمود جديد فيه تكلفه الكورس كامل خصوصا للحجز الجديد سواء كورس او شهاده عشان
// بردو المحاسب يراجعه»): the whole price a payment row is part of, read by the rules every other screen reads it by — a course or a track by lib/agreedPrice.js
// (the client's own price, else what the booking recorded, else the catalogue), a certificate by lib/certificatePricing.js certificateDue. Null: nothing to price
// (a consultation, a row with no client, a certificate with no request).

const { agreedPrices } = require('./agreedPrice');
const { certificatePrices } = require('./itemMoney');
const { certificatePricing } = require('./certificatePayments');
const { certificateDue } = require('./certificatePricing');

/** rows: [{ subscriber_id, type, course_id, bundle_id, currency, cert_request }] → one price (or null) per row, in order. */
async function bookingFullPrices(db, { tenantId, rows }) {
  const out = rows.map(() => null);
  const courseRows = [];
  const certRows = [];
  rows.forEach((row, i) => {
    if (!row.subscriber_id) return;
    if (row.cert_request) certRows.push(i);
    else if (row.type !== 'certificate' && row.type !== 'consultation' && (row.course_id || row.bundle_id)) courseRows.push(i);
  });
  if (courseRows.length) {
    const prices = await agreedPrices(db, {
      tenantId,
      items: courseRows.map(i => ({ subscriberId: rows[i].subscriber_id, courseId: rows[i].course_id || null, bundleId: rows[i].bundle_id || null, currency: String(rows[i].currency || 'EGP').toUpperCase() })),
    });
    courseRows.forEach((i, k) => { out[i] = Number(prices[k]) > 0 ? Number(prices[k]) : null; });
  }
  if (certRows.length) {
    const ids = [...new Set(certRows.map(i => String(rows[i].cert_request)))];
    const [requests] = await db.query(
      'SELECT id, subscriber_id, type, price, paid_amount, currency, nationality FROM certificate_requests WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
    const byId = new Map(requests.map(request => [String(request.id), request]));
    const agreed = await certificatePrices(db, { tenantId, subscriberIds: [...new Set(requests.map(request => request.subscriber_id).filter(Boolean))] });
    const pricing = await certificatePricing(db, tenantId);
    for (const i of certRows) {
      const request = byId.get(String(rows[i].cert_request));
      const due = request ? Number(certificateDue(pricing, request, agreed.get(String(request.id)))) : 0;
      out[i] = due > 0 ? due : null;
    }
  }
  return out;
}

module.exports = { bookingFullPrices };
