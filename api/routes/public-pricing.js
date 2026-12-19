'use strict';
// The price the site shows, from the rule checkout charges (lib/effectivePrice.js).
//
//   GET  /api/public/prices       every published course and path, per currency:
//                                 { base, price, discount } — the list price before the pay mode
//                                 and every doctor taking sessions (consultation:<id>), and the
//                                 express session (consultation:express)
//   POST /api/public/price-quote  { itemType, itemId, payMode, promoCode, currency?, subtype? }
//                                 one item for this visitor: the code applied (or why not),
//                                 what is due now and an instalment plan's total
const express = require('express');
const { scalarFields } = require('../lib/inputFields');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'public-pricing-route' });
const { pool } = require('../lib/db');
const { publicLimiter } = require('../middleware/rateLimits');
const { optionalAuth, requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../middleware/auth');
const { resolveAudience } = require('../lib/egyptianPricing');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { maskNationalId } = require('../lib/egyptianNationalId');
const { resolveClientContext } = require('../lib/clientContext');
const { contextForClient } = require('../lib/branchCurrency');
const { WORLD_CURRENCY } = require('../lib/siteCurrency');
const { DEFAULT_TENANT_ID } = require('../lib/tenantScope');
const { CURRENCIES, loadPricingContext, resolveEffectivePrice } = require('../lib/effectivePrice');
const { expressPrice } = require('../lib/consultationRequests');

const { loadPublicPrices, expressTarget } = require('../lib/publicPrices');

router.get('/api/public/prices', publicLimiter, async (req, res) => {
  const tenantId = req.tenantId || DEFAULT_TENANT_ID;
  try {
    const data = await loadPublicPrices(tenantId);
    res.set('Cache-Control', 'public, max-age=30');
    res.json(data);
  } catch (e) {
    logger.error('[public/prices]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/admin/site-price?itemType=course|bundle&itemId=…&currency=EGP — what the site charges for the item, for the staff booking dialogs: the list price, the cash price and the
// instalment plan's total with its first payment. The very function checkout uses (resolveEffectivePrice), so the desk and the site cannot quote two prices (16 Nov 2026 full test).
router.get('/api/admin/site-price', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_payments', 'manage_leads', 'manage_financial', 'manage_subscribers'), async (req, res) => {
  try {
    const tenantId = req.tenantId || DEFAULT_TENANT_ID;
    const type = String(req.query.itemType || 'course').toLowerCase();
    const itemId = String(req.query.itemId || '').trim();
    const currency = String(req.query.currency || 'EGP').toUpperCase();
    if (!['course', 'bundle'].includes(type) || !itemId || !CURRENCIES.includes(currency)) return res.status(400).json({ error: 'itemType, itemId and currency required' });
    // The Egypt site has two prices (lib/egyptianPricing.js): a non-Egyptian resident's list price and an Egyptian's, lower. Quoted with no audience this read the
    // non-Egyptian one (4,800 list, 4,320 cash / 4,560 instalments) beside a Dokki client's 3,800 (the Egyptian catalogue price) — two prices for one course
    // (18 Dec 2026 live test). The desk asks for its client's: audience=foreign for a non-Egyptian resident, else the Egyptian price.
    const egyptian = String(req.query.audience || 'egyptian').toLowerCase() !== 'foreign';
    const context = await loadPricingContext(pool, tenantId);
    const quote = mode => resolveEffectivePrice(pool, { type, itemId, currency, tenantId, payMode: mode, context, egyptian });
    const [cash, installment] = await Promise.all([quote('cash'), quote('installment')]);
    if (!cash || !installment) return res.json({ list: null, cash: null, installment: null, currency });
    res.json({
      list: cash.base, currency, audience: cash.egyptian ? cash.egyptian.audience : null,
      cash: { price: cash.dueNow, discountPercent: Math.round(context.rates.cash * 100) },
      installment: { price: installment.planTotal, firstPayment: installment.dueNow, discountPercent: Math.round(context.rates.install * 100) },
    });
  } catch (e) {
    logger.error('[admin/site-price]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/api/public/price-quote', publicLimiter, optionalAuth, scalarFields('itemType', 'itemId', 'payMode', 'promoCode', 'currency', 'subtype', 'nationalId'), async (req, res) => {
  const tenantId = req.tenantId || DEFAULT_TENANT_ID;
  try {
    const { payMode, promoCode } = req.body || {};
    let { itemId } = req.body || {};
    const type = String(req.body?.itemType || '').toLowerCase();
    const express = type === 'consultation' && String(req.body?.subtype || '').toLowerCase() === 'express';
    if (!['course', 'bundle', 'consultation'].includes(type) || (!itemId && !express)) return res.status(400).json({ error: 'itemType and itemId required' });
    // The currency checkout will charge in: the visitor's verified location.
    const visitor = await resolveClientContext(req);
    const clientContext = req.user?.uid ? await contextForClient(pool, visitor, { tenantId, subscriberId: (await resolveSubscriberRow(req, ['id']).catch(() => null))?.id, uid: req.user.uid, email: req.user.email }) : visitor;
    const asked = String(req.body?.currency || '').toUpperCase();
    const currency = clientContext.locationResolved ? clientContext.currency : (CURRENCIES.includes(asked) ? asked : WORLD_CURRENCY);
    // The express session: its own price, the rules aimed at its doctor or at all consultations.
    let base = null;
    if (express) {
      const { content } = await loadPricingContext(pool, tenantId);
      base = expressPrice(content, currency);
      itemId = expressTarget(content);
      if (!(base > 0)) return res.status(409).json({ error: 'السعر غير متاح بالعملة دي', code: 'PRICE_UNAVAILABLE' });
    }
    const context = await loadPricingContext(pool, tenantId);
    // Who the visitor is for the Egypt site's two prices: the national ID he typed, or what his record holds. Off, none of this is read.
    let audience = null;
    if (context.egyptianPricing.enabled && currency === 'EGP' && (type === 'course' || type === 'bundle')) {
      const subscriber = req.user ? await resolveSubscriberRow(req, ['id']).catch(() => null) : null;
      audience = await resolveAudience(pool, { tenantId, subscriberId: subscriber?.id || null, typedId: req.body?.nationalId, checkTyped: false });
    }
    const quote = await resolveEffectivePrice(pool, {
      type, itemId: String(itemId), currency, tenantId, payMode, promoCode: String(promoCode || '').slice(0, 50), base, context,
      egyptian: audience?.egyptian === true,
    });
    if (!quote) return res.status(409).json({ error: 'السعر غير متاح بالعملة دي', code: 'PRICE_UNAVAILABLE' });
    if (!audience || !quote.egyptian) return res.json({ ok: true, ...quote });
    // The ID is never sent back whole: its last three digits, so a signed-in client can see which one is on his record.
    res.json({
      ok: true, ...quote,
      ...(audience.nationalId ? { nationalIdMasked: maskNationalId(audience.nationalId) } : {}),
      ...(audience.error ? { nationalIdError: { code: audience.error.code, message: audience.error.message } } : {}),
    });
  } catch (e) {
    logger.error('[public/price-quote]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
module.exports.loadPublicPrices = loadPublicPrices;
