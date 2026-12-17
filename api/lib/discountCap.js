'use strict';

// The most any discount may take off a price: half (15 Dec 2026, the owner, on the coupon cap: «اقصى خصم ٥٠٪»). A code, a marketing rule, the featured
// course's and the pop-up's percent are held to it, and a fixed-amount code never brings a price below half of it. The same figure is in
// shared/siteOffers.ts for the dashboard's fields and the site's banners (tests/onePriceEverywhere.test.js keeps them equal).
const MAX_OFFER_DISCOUNT_PERCENT = 50;

/** A percent as a discount may use it: above 0, and never above the cap. 0 for anything else. */
const cappedPercent = value => {
  const n = Number(String(value ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(n) || n <= 0 || n >= 100) return 0;
  return Math.min(n, MAX_OFFER_DISCOUNT_PERCENT);
};

/** The lowest price a discount may leave of `base`. */
const lowestPrice = base => Math.round((Number(base) || 0) * (1 - MAX_OFFER_DISCOUNT_PERCENT / 100));

module.exports = { MAX_OFFER_DISCOUNT_PERCENT, cappedPercent, lowestPrice };
