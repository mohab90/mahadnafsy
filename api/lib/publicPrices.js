'use strict';
// Every published item's price as the site shows it, from the rule checkout charges (lib/effectivePrice.js) — for /api/public/prices, /api/public/bootstrap
// and the customer assistant. It lived in routes/public-pricing.js, so lib required a route file for it (A1, 6 Dec 2026).
const { pool, cached } = require('./db');
const { loadTierPrices } = require('./egyptianPricing');
const { CURRENCIES, loadPricingContext, priceItem } = require('./effectivePrice');
const { expressPrice } = require('./consultationRequests');

// The rules aim at the express doctor when one is set; the price is the express one.
const expressTarget = content => String(content['express.therapistId'] || 'express');

// Every published item's price in each currency, discounts and offers applied — answered by the route below and by /api/public/bootstrap.
// Short-lived: an offer's countdown or a rule's last day changes the answer.
function loadPublicPrices(tenantId) {
  return cached(`public-prices:${tenantId}`, 30 * 1000, async () => {
      const [courses] = await pool.query(
        'SELECT id, price_egp, price_sar, price_usd FROM courses WHERE tenant_id=? AND is_published=1 AND deleted_at IS NULL', [tenantId]);
      const [bundles] = await pool.query(
        'SELECT id, price_egp, price_sar, price_usd FROM bundles WHERE tenant_id=? AND is_published=1 AND deleted_at IS NULL', [tenantId]);
      const [therapists] = await pool.query(
        'SELECT id, price_egp, price_sar, price_usd FROM therapists WHERE tenant_id=? AND is_active=1 AND is_consultation_enabled=1', [tenantId]);
      const { discounts, content, rates, egyptianPricing } = await loadPricingContext(pool, tenantId);
      // The Egypt site shows the non-Egyptian price when the owner switched that on and the item has one (lib/egyptianPricing.js); off, nothing here changes.
      const tiers = {
        course: egyptianPricing.enabled ? await loadTierPrices(pool, { tenantId, type: 'course', ids: courses.map(row => row.id) }) : new Map(),
        bundle: egyptianPricing.enabled ? await loadTierPrices(pool, { tenantId, type: 'bundle', ids: bundles.map(row => row.id) }) : new Map(),
      };
      const now = Date.now();
      const items = {};
      const add = (type, row, key = `${type}:${row.id}`, itemId = row.id) => {
        const entry = {};
        for (const currency of CURRENCIES) {
          let base = Number(row[`price_${currency.toLowerCase()}`]) || 0;
          if (!(base > 0)) continue;
          const tier = currency === 'EGP' ? tiers[type]?.get(String(row.id)) : null;
          if (tier?.foreign) {
            base = tier.foreign;
            const { list, discount } = priceItem({ type, itemId, currency, base, discounts, content, now, tierOffer: egyptianPricing.offerActive ? tier.foreignOffer || 0 : 0 });
            entry[currency] = { base, price: list, discount, egyptianTier: true };
            continue;
          }
          const { list, discount } = priceItem({ type, itemId, currency, base, discounts, content, now });
          entry[currency] = { base, price: list, discount };
        }
        items[key] = entry;
      };
      courses.forEach(row => add('course', row));
      bundles.forEach(row => add('bundle', row));
      therapists.forEach(row => add('consultation', row));
      add('consultation', Object.fromEntries(CURRENCIES.map(c => [`price_${c.toLowerCase()}`, expressPrice(content, c)])),
        'consultation:express', expressTarget(content));
      return egyptianPricing.enabled ? { items, rates, egyptianPricing: { enabled: true } } : { items, rates };
  });
}

module.exports = { loadPublicPrices, expressTarget };
