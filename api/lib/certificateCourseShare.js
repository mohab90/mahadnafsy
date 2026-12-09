'use strict';

/**
 * How much of the COURSE a client has paid, for an external certificate (17 Nov 2026, the owner): the work on the certificate starts only when 90% of the course's agreed
 * price is in — course money only; the certificate's own fee is separate and never counts here. One rule, the Dokki screens' and the clients tables' (lib/agreedPrice.js
 * itemBalances: the price agreed, what the payment rows say was paid, and what was paid before the system), with the share the automatic certificate asks
 * (lib/coursePaid.js PAID_SHARE).
 *
 * A request's course_id holds a course, or a track (bundle) when it was paid on one. When no price is known anywhere, any money in counts, as it does for the
 * automatic certificate.
 */
const { itemBalances, balanceFor } = require('./agreedPrice');
const { PAID_SHARE } = require('./coursePaid');

const round1 = value => Math.round(value * 10) / 10;

/**
 * { known, met, paid, price, percent }. `known: false` (nothing to measure) when the request has no course, or the client holds nothing of it.
 * `percent` is null when there is no price to measure against.
 */
async function courseShareFor(db, { tenantId, subscriberId, courseId, balances = null }) {
  if (!courseId || !subscriberId) return { known: false, met: false, paid: 0, price: null, percent: null };
  const all = balances || await itemBalances(db, { tenantId, subscriberId });
  const line = balanceFor(all, String(courseId)) || balanceFor(all, `bundle:${courseId}`);
  if (!line) return { known: true, met: false, paid: 0, price: null, percent: null };
  const paid = (Number(line.paid) || 0) + (Number(line.priorPaid) || 0);
  const price = Number(line.expected) > 0 ? Number(line.expected) : null;
  return {
    // A share is never over 100% (7 Dec 2026 live test: «108% (7,600 من 7,000)»): the paid amount stays as it is, the share stops at the whole.
    known: true, paid, price, percent: price ? Math.min(100, Math.floor((paid / price) * 100)) : null,
    met: price ? paid >= price * PAID_SHARE - 1e-9 : paid > 0,
    currency: line.currency || 'EGP',
  };
}

module.exports = { PAID_SHARE, courseShareFor, round1 };
