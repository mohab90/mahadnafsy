'use strict';
// Checkout: what a client can pay with, reserving an order, Paymob's
// intention, its callback and webhook. The gateway itself is lib/paymobGateway.js,
// turning a successful payment into a paid order is lib/paymobFinalise.js, and
// the order's branch and type spellings are lib/orderFields.js.
const express = require('express');
const router = express.Router();
const { priceMatches } = require('../lib/catalogPrice');
const { resolveEffectivePrice, cleanCode } = require('../lib/effectivePrice');
const { loadSettings: loadEgyptianPricing } = require('../lib/egyptianPricing');
const logger = require('../lib/logger').child({ module: 'public-orders-route' });
const { pool } = require('../lib/db');
const { getPaymentGatewaySettings, isPaymobActive } = require('../lib/saasSettings');
const { paymobLimiter, publicLimiter } = require('../middleware/rateLimits');
const { branchIdForBranch } = require('../lib/branches');
const { resolveClientContext } = require('../lib/clientContext');
const { assertBranchCurrency, assertOrderCurrency, branchOfClient } = require('../lib/branchCurrency');
const { assertPlanStillOpen, planEntryOf } = require('../lib/planEntryPayment');
const { orderPlan } = require('../lib/orderPlan');
const { DEFAULT_TENANT_ID, platformFallback } = require('../lib/tenantScope');
const {
  PAYMOB_HMAC_FIELDS,
  buildPaymobHmacPayload,
  verifyPaymobHmac,
  paymobMerchantOrderId,
  paymobSignedOrderId,
  paymobTransactionId,
} = require('../lib/paymobHmac');
const { normalizeOrderTypeForDb, normalizedOrderType, sameOrderCustomer } = require('../lib/orderFields');
const { paymobReady, postPaymobJson, buildBillingData, paymobIntention, paymobCharge, paymobIntentionReady, paymobCapture, paymobSuccess, paymobReversal } = require('../lib/paymobGateway');
const { recordGatewayReversal } = require('../lib/paymobReview');
const { finalisePaymobOrder, linkPaymobOrder, resolvePaymobMerchantOrder } = require('../lib/paymobFinalise');
const { assertCertificateOrderStillOwed } = require('../lib/certificatePayments');
const { adContextFromRequest } = require('../lib/metaCapi');
const { scalarFields } = require('../lib/inputFields');
const { attributionFromRequest, attributionValues } = require('../lib/visitAttribution');

function gatewayUnavailable(res, reason = 'gateway_disabled') {
  return res.status(503).json({
    ok: false,
    reason,
    error: 'الدفع الإلكتروني غير متاح حاليا؛ يرجى استخدام الدفع اليدوي أو التواصل مع الإدارة.',
  });
}

function isDatabaseUnavailableError(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return [
    'ECONNREFUSED',
    'PROTOCOL_CONNECTION_LOST',
    'ER_SERVER_LOST',
    'ER_ACCESS_DENIED_ERROR',
    'ER_BAD_DB_ERROR',
  ].includes(code) || /connect ECONNREFUSED|access denied|unknown database/i.test(message);
}


/**
 * Which manual channels the institute takes, for the customer screens.
 *
 * The admin edits this in الإعدادات ← وسائل الدفع, it is stored under
 * manual.supported_methods, and until now nothing customer-facing read it:
 * /checkout and /my-account each hardcoded their own list, in two different
 * vocabularies. Ticking a channel off changed nothing anyone could see.
 *
 * An empty stored list means the section has never been configured, not that
 * the institute refuses transfers — which is how most of its money arrives —
 * so it falls back to the defaults rather than leaving a customer with no way
 * to say how they paid. `manual.methods` is read too: it is the key
 * DEFAULT_PAYMENT_GATEWAY in lib/saasSettings.js seeds, and the merge leaves
 * both spellings on the stored object.
 */
function manualMethodsFor(config) {
  const manual = config?.manual || {};
  const stored = Array.isArray(manual.supported_methods) ? manual.supported_methods
    : Array.isArray(manual.methods) ? manual.methods : [];
  const known = ['cash', 'instapay', 'bank_transfer', 'vodafone_cash'];
  const clean = [...new Set(stored
    .map(entry => String(entry || '').trim().toLowerCase())
    .filter(entry => known.includes(entry)))];
  return clean.length ? clean : ['instapay', 'bank_transfer', 'vodafone_cash'];
}

// GET /api/public/payment-availability — can a visitor pay online right now?
// The customer-facing pages carried a hardcoded "الدفع الإلكتروني متوقف مؤقتاً"
// notice, so they told every customer online payment was off even once the
// gateway was fully configured, and there was no way for them to know better:
// nothing public reported gateway state. Answers only a boolean and the
// provider name — no keys, no ids, nothing that isn't already implied by the
// payment page a customer is about to be sent to.
async function loadPaymentAvailability(tenantId) {
  try {
    const config = await getPaymentGatewaySettings(tenantId);
    return {
      online: paymobReady(config),
      provider: paymobReady(config) ? 'paymob' : null,
      mode: config?.mode || 'sandbox',
      manualMethods: manualMethodsFor(config),
    };
  } catch (e) {
    // A settings lookup that fails must not read as "we take cards" — fall
    // closed so the customer is offered the manual route that always works.
    // Which is also why the manual channels fall *open* here: a lookup failure
    // must not leave the only working payment path without a way to name it.
    logger.warn('[payment-availability]', e.message);
    return {
      online: false, provider: null, mode: 'sandbox',
      manualMethods: manualMethodsFor(null),
    };
  }
}

// Answered by this route and by /api/public/bootstrap.
router.get('/api/public/payment-availability', publicLimiter, async (req, res) => {
  res.json(await loadPaymentAvailability(req.tenantId));
});


router.post('/api/payments/paymob-init', paymobLimiter, scalarFields('orderId', 'currency', 'itemTitle', 'customerName', 'customerEmail', 'customerPhone'), async (req, res) => {
  try {
    const config = await getPaymentGatewaySettings(req.tenantId);
    if (!paymobReady(config)) return gatewayUnavailable(res, 'paymob_not_configured');

    const { orderId, currency: requestedCurrency = 'EGP', itemTitle } = req.body || {};
    if (!orderId) return res.status(400).json({ error: 'orderId is required' });

    // Charged from the reserved order, never from the request. The body used to
    // carry its own amount, so even with the catalogue enforced at reserve time
    // a second call here could ask Paymob for a different figure — and the
    // webhook would still credit the order in full.
    const [[reserved]] = await pool.query(
      'SELECT id, type, item_id, subscriber_id, customer_email, customer_phone, notes, amount, currency, charge_amount, charge_currency, charge_fx_rate, status FROM orders WHERE id=? AND tenant_id=? LIMIT 1',
      [orderId, req.tenantId || DEFAULT_TENANT_ID]);
    if (!reserved) return res.status(404).json({ error: 'الطلب مش موجود — احجز الأول' });
    // A card page for an order still waiting to be paid, and for nothing else (QA 22): a paid or cancelled order got a new page,
    // and what the card took on it could not pay anything.
    if (String(reserved.status || 'pending').toLowerCase() !== 'pending') {
      const paid = String(reserved.status).toLowerCase() === 'paid';
      return res.status(409).json({
        code: paid ? 'ORDER_ALREADY_PAID' : 'ORDER_NOT_PENDING',
        error: paid ? 'الطلب ده اتدفع خلاص' : 'الطلب ده مش مستني دفع — احجز من جديد',
      });
    }
    const orderAmount = Number(reserved.amount);
    if (!Number.isFinite(orderAmount) || orderAmount <= 0) {
      return res.status(409).json({ error: 'الطلب مالوش مبلغ صالح', code: 'INVALID_ORDER_AMOUNT' });
    }
    await assertCertificateOrderStillOwed(pool, { tenantId: req.tenantId || DEFAULT_TENANT_ID, order: reserved });
    await assertOrderCurrency(pool, { tenantId: req.tenantId || DEFAULT_TENANT_ID, order: reserved });
    await assertPlanStillOpen(pool, { tenantId: req.tenantId || DEFAULT_TENANT_ID, notes: reserved.notes });
    const charge = await paymobCharge(orderId, req.tenantId || DEFAULT_TENANT_ID, {
      ...reserved, currency: reserved.currency || requestedCurrency,
    });
    if (!charge) {
      return res.status(503).json({
        ok: false, code: 'FX_UNAVAILABLE',
        error: 'تعذر تحويل المبلغ للجنيه حاليا — جرّب تاني بعد شوية أو ادفع بطريقة تانية.',
      });
    }
    const { amount, currency } = charge;

    const paymob = config.paymob || {};

    // Paymob's dashboard shows the iframe as a label ("Iframe 1051699"), and
    // that whole label gets pasted into the settings field. Interpolated as-is
    // the URL became .../iframes/Iframe%201051699 and the payment page would
    // not load, so take the digits.
    const iframeIdEarly = String(paymob.iframe_id || '').replace(/\D+/g, '');
    if (!iframeIdEarly) throw new Error('Paymob iframe id is not a number');

    if (paymobIntentionReady(paymob)) {
      const amountCents = Math.round(Number(amount) * 100);
      const intention = await paymobIntention({
        paymob, amountCents, currency, orderId,
        itemTitle, billing: buildBillingData(req.body || {}),
      });
      await linkPaymobOrder({ tenantId: req.tenantId, orderId, paymobOrderId: intention.paymobOrderId });

      // Unified Checkout is Paymob's own hosted page: it offers every method the
      // intention was created with, rather than the single one an iframe is
      // fixed to, and it is the flow the live keys are issued for. The iframe
      // stays as the destination when no public key is configured, since a
      // public key is the one thing Unified Checkout cannot do without.
      const publicKey = String(paymob.public_key || '').trim();
      const checkoutUrl = publicKey && intention.clientSecret
        ? `https://accept.paymob.com/unifiedcheckout/?publicKey=${encodeURIComponent(publicKey)}&clientSecret=${encodeURIComponent(intention.clientSecret)}`
        : `https://accept.paymob.com/api/acceptance/iframes/${iframeIdEarly}?payment_token=${encodeURIComponent(intention.key)}`;

      return res.json({
        ok: true,
        provider: 'paymob',
        flow: publicKey && intention.clientSecret ? 'unified_checkout' : 'intention_iframe',
        mode: config.mode || 'sandbox',
        iframeId: iframeIdEarly,
        paymentKey: intention.key,
        paymobOrderId: intention.intentionId || null,
        iframeUrl: checkoutUrl,
        charged: charge,
      });
    }

    const auth = await postPaymobJson('https://accept.paymob.com/api/auth/tokens', { api_key: paymob.api_key });
    if (!auth.token) throw new Error('Paymob auth token missing');

    const amountCents = Math.round(Number(amount) * 100);
    const order = await postPaymobJson('https://accept.paymob.com/api/ecommerce/orders', {
      auth_token: auth.token,
      delivery_needed: false,
      amount_cents: amountCents,
      currency,
      merchant_order_id: String(orderId),
      items: itemTitle ? [{ name: String(itemTitle).slice(0, 80), amount_cents: amountCents, quantity: 1 }] : [],
    });
    if (!order.id) throw new Error('Paymob order id missing');
    await linkPaymobOrder({ tenantId: req.tenantId, orderId, paymobOrderId: order.id });

    const paymentKey = await postPaymobJson('https://accept.paymob.com/api/acceptance/payment_keys', {
      auth_token: auth.token,
      amount_cents: amountCents,
      expiration: 3600,
      order_id: order.id,
      billing_data: buildBillingData(req.body || {}),
      currency,
      integration_id: Number(paymob.integration_id_card),
      lock_order_when_paid: true,
    });
    if (!paymentKey.token) throw new Error('Paymob payment key missing');

    const iframeId = iframeIdEarly;
    res.json({
      ok: true,
      provider: 'paymob',
      flow: 'legacy',
      mode: config.mode || 'sandbox',
      iframeId,
      paymentKey: paymentKey.token,
      paymobOrderId: order.id,
      iframeUrl: `https://accept.paymob.com/api/acceptance/iframes/${iframeId}?payment_token=${encodeURIComponent(paymentKey.token)}`,
      charged: charge,
    });
  } catch (e) {
    logger.warn('[paymob-init]', e.message);
    if (['CERTIFICATE_AMOUNT_CHANGED', 'DOKKI_POUNDS_ONLY', 'PLAN_CLOSED'].includes(e.code)) return res.status(e.statusCode).json({ error: e.message, code: e.code });
    if (isDatabaseUnavailableError(e)) return gatewayUnavailable(res, 'payment_config_unavailable');
    res.status(502).json({ ok: false, error: 'تعذر بدء الدفع الإلكتروني حاليا.', detail: e.message });
  }
});

// ── Paymob: reserve pending order before payment (client calls this before iframe) ─────────
// No auth required — consultations and certificates don't require login.
// Reserve a seat, i.e. insert the pending order that the Paymob redirect is
// about to be created for. StandalonePayment.tsx calls this immediately before
// /api/payments/paymob-init, so the gateway check below is deliberate: without
// it, a disabled gateway would leave behind a pending order nobody can ever pay.
/** Whether a pending order may be reserved again: the same order, carrying no plan of its own. */
function reservableAgain(existing, { type, itemId, amount }) {
  if (orderPlan(existing.notes, existing.amount).installment || planEntryOf(existing.notes)) return false;
  // This route writes no pay mode: an order that has one came from the checkout.
  let notes = {};
  try { notes = JSON.parse(existing.notes || '{}') || {}; } catch { return false; }
  if (notes.payMode) return false;
  return String(existing.type || '').toUpperCase() === String(type || '').toUpperCase()
    && String(existing.item_id || '') === String(itemId || '')
    && priceMatches(existing.amount, amount);
}

router.post('/api/orders/reserve', publicLimiter, scalarFields('orderId', 'type', 'itemId', 'itemTitle', 'amount', 'currency', 'paymentMethod', 'customerEmail', 'customerName', 'customerPhone', 'subscriberEmail', 'isInstallment', 'installmentLimit', 'branch', 'promoCode'), async (req, res) => {
  let conn;
  try {
    const config = await getPaymentGatewaySettings(req.tenantId);
    if (!isPaymobActive(config)) return gatewayUnavailable(res, 'paymob_disabled');
    const {
      orderId, type, itemId, itemTitle, amount, currency, paymentMethod,
      customerEmail, customerName, customerPhone, bundleCourseIds,
      subscriberEmail, isInstallment, installmentLimit, promoCode,
    } = req.body || {};
    if (!orderId || !type || !amount) return res.status(400).json({ error: 'Missing orderId, type, or amount' });
    // What the catalogue prices, and the standalone page, where the customer
    // names the amount on purpose and buys nothing with it. A consultation is
    // priced by its booking, which checkout-intent opens; taken here at the
    // caller's figure, the Paymob webhook confirmed it for whatever was paid.
    // (Unused on production: no order has ever come through this route.)
    const kind = String(type).trim().toLowerCase();
    if (!['course', 'bundle', 'standalone_payment', 'standalone'].includes(kind)) {
      return res.status(400).json({ error: 'نوع الطلب ده بيتحجز من صفحته', code: 'ORDER_TYPE_NOT_RESERVABLE' });
    }
    // The owner, 13 Dec 2026: «لازم الدفع يكون محدد وواضح». The standalone page asks what the money is for; the server holds it to that too, as the desk does.
    if ((kind === 'standalone' || kind === 'standalone_payment') && String(itemTitle || '').trim().length < 3) {
      return res.status(400).json({ error: 'اكتب الدفعة دي مقابل إيه — كورس أو شهادة أو قسط.', code: 'PAYMENT_PURPOSE_REQUIRED' });
    }
    // With the Egypt site's two prices on (lib/egyptianPricing.js) a course or path is priced by who the client is, which only checkout-intent knows (it reads the account and
    // the national ID). Here every buyer would be quoted the non-Egyptian price, so an Egyptian would be charged more than the site shows him: bought through checkout instead.
    if ((kind === 'course' || kind === 'bundle') && String(currency || 'EGP').trim().toUpperCase() === 'EGP'
      && (await loadEgyptianPricing(pool, req.tenantId || DEFAULT_TENANT_ID)).enabled) {
      return res.status(409).json({ error: 'احجز من صفحة الدفع بتاعة الكورس', code: 'USE_CHECKOUT' });
    }
    // An amount is a positive figure in a currency the site prices in. A
    // standalone order of -500 was stored as it came, and an unknown currency
    // reached the INSERT and failed there with a 500.
    const figure = Number(amount);
    if (!Number.isFinite(figure) || figure <= 0 || figure > 1000000) {
      return res.status(400).json({ error: 'المبلغ غير صحيح', code: 'INVALID_AMOUNT' });
    }
    const orderCurrency = String(currency || 'EGP').trim().toUpperCase();
    if (!['EGP', 'SAR', 'USD'].includes(orderCurrency)) {
      return res.status(400).json({ error: 'العملة غير مدعومة', code: 'INVALID_CURRENCY' });
    }
    if (orderCurrency !== 'EGP') {
      for (const who of [{ email: customerEmail }, { phone: customerPhone }]) assertBranchCurrency(await branchOfClient(pool, { tenantId: req.tenantId || DEFAULT_TENANT_ID, ...who }), orderCurrency);
    }
    // A course or path is sold in the currency of the visitor's country (lib/siteCurrency.js), the way checkout-intent charges it —
    // not in whichever of the three the request names. The standalone page keeps its own choice: there the customer names the amount.
    if (kind === 'course' || kind === 'bundle') {
      const clientContext = await resolveClientContext(req);
      if (!clientContext.locationResolved) {
        return res.status(503).json({ error: 'Customer location could not be verified', code: 'LOCATION_UNAVAILABLE' });
      }
      if (clientContext.currency !== orderCurrency) {
        return res.status(409).json({ error: 'العملة غير مطابقة لموقعك — حدّث الصفحة وجرّب تاني', code: 'CURRENCY_CONTEXT_MISMATCH' });
      }
    }

    // The price comes from the catalogue, not from the caller. This endpoint is
    // public — guests check out — and the amount used to be written straight
    // into orders.amount, which the Paymob webhook later reads back to decide
    // what the customer bought. A course could be ordered for any figure the
    // request cared to name.
    //
    // Refused rather than silently corrected: a mismatch means the page is
    // showing a price the catalogue no longer has, and quietly charging a
    // different one is its own kind of wrong.
    //
    // The figure is what the site shows and checkout-intent charges for paying
    // in full (lib/effectivePrice.js): the marketing discount running on the
    // item, the customer's code, then the cash rate. Compared with the bare
    // catalogue price, a discounted page could never be paid through here.
    const orderTypeForPrice = normalizedOrderType(type);
    const wantedCode = cleanCode(promoCode).slice(0, 50);
    const quote = await resolveEffectivePrice(pool, {
      type: orderTypeForPrice,
      itemId,
      currency: orderCurrency,
      tenantId: req.tenantId || DEFAULT_TENANT_ID,
      payMode: 'cash',
      promoCode: wantedCode,
      promoHolder: { phone: customerPhone, email: customerEmail },
    });
    if (quote?.promoError && quote.promoError.code !== 'PROMO_NOT_BETTER') {
      return res.status(400).json({ error: quote.promoError.message, code: quote.promoError.code });
    }
    const catalogPrice = quote ? quote.dueNow : null;
    // A course or path with no price in this currency is not for sale in it.
    // Taking that as «no check» let a course with no SAR or USD price be
    // ordered for 1 SAR — and a paid order grants the course.
    if (catalogPrice === null && (kind === 'course' || kind === 'bundle')) {
      return res.status(409).json({
        error: 'السعر غير متاح بالعملة دي — حدّث الصفحة أو تواصل معنا',
        code: 'PRICE_UNAVAILABLE',
      });
    }
    if (catalogPrice !== null && !priceMatches(amount, catalogPrice)) {
      logger.warn('[orders/reserve] price mismatch', {
        orderId, itemId, submitted: Number(amount), expected: catalogPrice,
      });
      return res.status(409).json({
        error: 'السعر اتغيّر — حدّث الصفحة وجرّب تاني',
        code: 'PRICE_MISMATCH',
        expected: catalogPrice,
      });
    }
    // Re-reserving an id that is already paid used to set it back to
    // 'pending'. The amount, type and item are not in the UPDATE list below so
    // they cannot be swapped after the fact, but the status walking backwards
    // is its own problem: the order stops counting as paid in every screen that
    // reads the column.
    // The id comes from the browser, so it may already be somebody else's: the
    // UPDATE below used to move another tenant's pending order to this one.
    const [[existing]] = await pool.query('SELECT status, tenant_id, customer_email, type, item_id, amount, notes FROM orders WHERE id=? LIMIT 1', [orderId]);
    // Another tenant's, or another customer's: re-reserving an id rewrites its notes and branch, which only the customer who made it may do.
    if (existing && ((existing.tenant_id || DEFAULT_TENANT_ID) !== (req.tenantId || DEFAULT_TENANT_ID) || !sameOrderCustomer(existing.customer_email, customerEmail))) {
      return res.status(409).json({ error: 'رقم الطلب مستخدم — حدّث الصفحة وجرّب تاني', code: 'ORDER_ID_TAKEN' });
    }
    if (existing && String(existing.status || '').toLowerCase() === 'paid') {
      return res.status(409).json({ error: 'الطلب مدفوع بالفعل', code: 'ORDER_ALREADY_PAID' });
    }
    // An order this route did not make: the checkout's instalment, or one entry of a plan, keeps its
    // terms in the notes, and the upsert below replaced them with this request's. Paymob then
    // confirmed a 25% instalment as the whole course, full access and nothing left owed.
    // Re-reserving is for the same order only, the way the page retries it.
    if (existing && !reservableAgain(existing, { type: normalizeOrderTypeForDb(type), itemId, amount: figure })) {
      return res.status(409).json({ error: 'رقم الطلب مستخدم — حدّث الصفحة وجرّب تاني', code: 'ORDER_ID_TAKEN' });
    }

    const extra = JSON.stringify({
      bundleCourseIds, subscriberEmail, isInstallment, installmentLimit,
      adContext: adContextFromRequest(req),
    });
    const orderBranchId = branchIdForBranch(req.body?.branch || 'ONLINE_EGYPT');
    const orderType = normalizeOrderTypeForDb(type);
    conn = await pool.getConnection();
    await conn.beginTransaction();

    await conn.query(
      `INSERT INTO orders (id, item_id, item_title, type, status, amount, currency,
         payment_method, customer_name, customer_email, customer_phone, notes, coupon_code, tenant_id, branch_id,
         utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid, created_at)
       VALUES (?,?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE
         notes      = IF(status='paid', notes,      VALUES(notes)),
         branch_id  = IF(status='paid', branch_id,  VALUES(branch_id)),
         status     = IF(status='paid', status,     'pending')`,
      [orderId, itemId||'', itemTitle||'', orderType, figure, orderCurrency,
       paymentMethod||'', customerName||'', customerEmail||'', customerPhone||'', extra, quote?.discount?.code || null,
       req.tenantId || DEFAULT_TENANT_ID, orderBranchId, ...attributionValues(attributionFromRequest(req))]
    );
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    if (conn) await conn.rollback().catch(() => {});
    if (e.code === 'DOKKI_POUNDS_ONLY') return res.status(400).json({ error: e.message, code: e.code });
    logger.error('[orders/reserve]', e.message);
    if (isDatabaseUnavailableError(e)) return gatewayUnavailable(res, 'payment_config_unavailable');
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
});


// A refund or a void made from Paymob's dashboard (QA 23): put on the payment it returned as a refund request for the accounts.
// A failed one moved no money and is left alone.
async function hearReversal(params, reversal, tenantId) {
  if (!reversal.succeeded) return;
  const merchantOrderId = await resolvePaymobMerchantOrder({
    merchantOrderId: paymobMerchantOrderId(params), signedOrderId: paymobSignedOrderId(params), tenantId,
  });
  if (!merchantOrderId) {
    logger.error('[paymob] a refund or void for an order this institute does not have', { transactionId: paymobTransactionId(params) });
    return;
  }
  await recordGatewayReversal({ tenantId: tenantId || DEFAULT_TENANT_ID, merchantOrderId, transactionId: paymobTransactionId(params), reversal });
}

router.post('/api/paymob/verify', paymobLimiter, async (req, res) => {
  try {
    const config = await getPaymentGatewaySettings(req.tenantId);
    if (!isPaymobActive(config)) return gatewayUnavailable(res, 'paymob_disabled');
    const hmacSecret = config.paymob?.hmac_secret || platformFallback(req.tenantId, process.env.PAYMOB_HMAC_SECRET) || '';
    const params = req.body || {};
    const verified = verifyPaymobHmac(params, hmacSecret);
    if (!verified) return res.status(400).json({ ok: false, verified: false, paid: false, error: 'Invalid Paymob signature' });
    const reversal = paymobReversal(params);
    if (reversal) {
      await hearReversal(params, reversal, req.tenantId);
      return res.json({ ok: true, verified: true, paid: false, ...(reversal.succeeded ? { reversed: reversal.kind } : {}) });
    }
    if (!paymobSuccess(params)) return res.json({ ok: true, verified: true, paid: false });

    if (!paymobMerchantOrderId(params)) return res.status(400).json({ ok: false, verified: true, paid: false, error: 'Missing merchant order id' });
    const merchantOrderId = await resolvePaymobMerchantOrder({
      merchantOrderId: paymobMerchantOrderId(params), signedOrderId: paymobSignedOrderId(params), tenantId: req.tenantId,
    });
    if (!merchantOrderId) return res.json({ ok: true, verified: true, paid: false, refused: 'order_mismatch' });
    const result = await finalisePaymobOrder(merchantOrderId, paymobTransactionId(params), paymobCapture(params), req.tenantId);
    // `found` only means the order exists. An order whose capture did not match
    // was deliberately NOT credited, and reporting it as paid would tell the
    // caller the opposite of what just happened.
    const refused = result.amountMismatch ? 'amount_mismatch' : result.currencyMismatch ? 'currency_mismatch' : null;
    // Another call is still crediting this order (F2): not paid yet, asked again by the page, which reads the order's own status.
    res.json({
      ok: true, verified: true,
      paid: !!result.found && !refused && !result.inFlight,
      ...(result.inFlight ? { pending: true } : {}),
      alreadyProcessed: !!result.alreadyProcessed,
      ...(refused ? { refused } : {}),
      ...(result.heldForReview ? { heldForReview: true } : {}),
    });
  } catch (e) {
    logger.error('[paymob/verify]', e.message);
    if (isDatabaseUnavailableError(e)) return gatewayUnavailable(res, 'payment_config_unavailable');
    res.status(500).json({ ok: false, verified: false, paid: false, error: 'Internal server error' });
  }
});

router.post('/api/webhooks/paymob', paymobLimiter, async (req, res) => {
  try {
    const config = await getPaymentGatewaySettings(req.tenantId);
    if (!isPaymobActive(config)) return res.status(200).json({ ok: false, reason: 'paymob_disabled' });
    const hmacSecret = config.paymob?.hmac_secret || platformFallback(req.tenantId, process.env.PAYMOB_HMAC_SECRET) || '';
    const params = req.body?.obj ? { ...req.body.obj, hmac: req.query.hmac || req.body.hmac } : (req.body || {});
    if (!verifyPaymobHmac(params, hmacSecret)) return res.status(200).json({ ok: false, reason: 'invalid_signature' });
    const reversal = paymobReversal(params);
    if (reversal) await hearReversal(params, reversal, req.tenantId);
    else if (paymobSuccess(params)) {
      const merchantOrderId = await resolvePaymobMerchantOrder({
        merchantOrderId: paymobMerchantOrderId(params), signedOrderId: paymobSignedOrderId(params), tenantId: req.tenantId,
      });
      if (merchantOrderId) await finalisePaymobOrder(merchantOrderId, paymobTransactionId(params), paymobCapture(params), req.tenantId);
    }
    res.status(200).json({ ok: true });
  } catch (e) {
    logger.error('[paymob/webhook]', e.message);
    // A 200 here told Paymob the callback was delivered: a captured payment
    // whose crediting failed (database down, period lock, a deadlock) was never
    // sent again and the order stayed unpaid. finalisePaymobOrder is safe to
    // repeat — a lock, the order's own status, and the transaction id — so a
    // retry credits it once. A bad signature or a disabled gateway stays 200:
    // sending those again changes nothing.
    res.status(500).json({ ok: false, reason: 'processing_error' });
  }
});

router._test = {
  PAYMOB_HMAC_FIELDS,
  buildPaymobHmacPayload,
  verifyPaymobHmac,
  paymobMerchantOrderId,
  paymobTransactionId,
};

module.exports = router;
module.exports.loadPaymentAvailability = loadPaymentAvailability;
module.exports._paymobCharge = paymobCharge;
