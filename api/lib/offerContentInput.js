'use strict';

/**
 * The owner's 50% cap (lib/discountCap.js) on the site offers kept in the content store, checked when the content is saved (PUT/PATCH
 * /api/admin/content). The screen (التسويق ← العروض والشرائح) checked only «below 100»: the countdown offer was saved at SAR 999 / USD 290 — 70% off —
 * and a featured-course or pop-up percent could be saved at 99 (live test, 17 Dec 2026). The checkout already never charges below the cap
 * (lib/effectivePrice.js); this refuses saving a new value over it.
 *
 * Only values that CHANGE are held to the cap: a value already stored over it stays as it is (the screen flags it), so an unrelated save of the
 * content — a banner, a template — is never refused because of an old offer.
 *
 *   percentError(before, after)                           the featured course's and the pop-up's percent
 *   offerPriceError(before, after, catalogPriceOf)        the countdown offer's typed prices against its course's catalogue price, per currency
 */

const { MAX_OFFER_DISCOUNT_PERCENT, lowestPrice } = require('./discountCap');

const PERCENT_KEYS = Object.freeze({
  'home.offer.discountPercent': 'خصم العرض',
  'popup.discountPercent': 'خصم البوب أب',
  // The cash and instalment discounts (التسويق ← الخصومات): lib/enrollmentPricing.js ignores a stored value over the cap, so saving one is refused.
  'enroll.cashDiscountPercent': 'خصم الكاش',
  'enroll.installDiscountPercent': 'خصم التقسيط',
});
const OFFER_CURRENCIES = Object.freeze(['EGP', 'SAR', 'USD']);

const num = value => {
  const n = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
};
const changed = (before, after, key) => Object.prototype.hasOwnProperty.call(after, key) && String(after[key] ?? '') !== String(before[key] ?? '');

/** The first percent key that changed to more than the cap, as an Arabic message; null when none. */
function percentError(before = {}, after = {}) {
  for (const [key, label] of Object.entries(PERCENT_KEYS)) {
    if (changed(before, after, key) && num(after[key]) > MAX_OFFER_DISCOUNT_PERCENT) {
      return `${label} ${num(after[key])}% أكبر من أقصى خصم مسموح (${MAX_OFFER_DISCOUNT_PERCENT}%)`;
    }
  }
  return null;
}

/**
 * The countdown offer's typed price in a currency may not be below half its course's catalogue price. Checked when the price or the course changes.
 * `catalogPriceOf(courseId, currency)` gives the catalogue price (0 or null when unknown: nothing to check against).
 */
async function offerPriceError(before = {}, after = {}, catalogPriceOf) {
  const merged = { ...before, ...after };
  const courseId = String(merged['offer.courseId'] || '');
  if (!courseId) return null;
  const courseChanged = changed(before, after, 'offer.courseId');
  for (const currency of OFFER_CURRENCIES) {
    const key = `offer.price.${currency}`;
    const price = num(merged[key]);
    if (!(price > 0) || !(courseChanged || changed(before, after, key))) continue;
    const base = num(await catalogPriceOf(courseId, currency));
    if (base > 0 && price < lowestPrice(base)) {
      return `سعر العرض ${price} ${currency} خصمه أكبر من ${MAX_OFFER_DISCOUNT_PERCENT}% من سعر الكورس (${base}) — أقل سعر مسموح ${lowestPrice(base)}`;
    }
  }
  return null;
}

/** Both checks; the message of the first that fails, or null. */
async function offerContentError(before, after, catalogPriceOf) {
  return percentError(before, after) || offerPriceError(before, after, catalogPriceOf);
}

module.exports = { offerContentError, percentError, offerPriceError, PERCENT_KEYS };
