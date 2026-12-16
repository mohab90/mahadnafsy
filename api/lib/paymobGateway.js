'use strict';
// Talking to Paymob: is the gateway set up, the intention a payment opens, the
// amount it is charged in, and what a callback says happened. Used by the
// checkout routes (routes/public-orders.js) and the finalisation.
const logger = require('./logger').child({ module: 'public-orders-route' });
const { pool } = require('./db');
const { tryJson } = require('./helpers');
const { getPaymentGatewaySettings, isPaymobActive } = require('./saasSettings');
const { postPaymentJournal, logPaymentAudit, toEgp } = require('./finance');

// Boolean, not the last truthy link in the chain — an && chain returns the
// value it stopped on, which here was the stored iframe id. Callers that only
// branch on it never noticed, but /api/public/payment-availability serialises
// this straight to an anonymous visitor, so it has to be a yes or a no.
function paymobReady(config) {
  const paymob = config?.paymob || {};
  return Boolean(
    isPaymobActive(config)
    && paymob.api_key
    && paymob.hmac_secret
    && paymob.integration_id_card
    && paymob.iframe_id
  );
}

async function postPaymobJson(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    const json = tryJson(text, null);
    if (!response.ok) throw new Error(`Paymob HTTP ${response.status}: ${text.slice(0, 250)}`);
    return json || {};
  } finally {
    clearTimeout(timer);
  }
}

function buildBillingData(input = {}) {
  const nameParts = String(input.customerName || 'Mahad Customer').trim().split(/\s+/);
  return {
    first_name: nameParts[0] || 'Mahad',
    last_name: nameParts.slice(1).join(' ') || 'Customer',
    email: input.customerEmail || 'customer@example.com',
    phone_number: input.customerPhone || '01000000000',
    apartment: 'NA',
    floor: 'NA',
    street: 'NA',
    building: 'NA',
    shipping_method: 'NA',
    postal_code: 'NA',
    city: 'Cairo',
    country: 'EG',
    state: 'Cairo',
  };
}


// Where Paymob should send the customer and the payment notification. The
// legacy flow reads both from whatever is configured on the integration in
// Paymob's own dashboard; the intention flow below sends them with each
// payment, which is why it does not depend on that dashboard being correct.
function paymobCallbackUrls(paymob) {
  const webhook = String(paymob.webhook_url || '').trim();
  let origin = '';
  try { origin = new URL(webhook).origin; } catch { /* fall through */ }
  const callback = String(paymob.callback_url || '/success').trim();
  const redirection = /^https?:\/\//i.test(callback)
    ? callback
    : origin ? origin + (callback.startsWith('/') ? callback : '/' + callback) : '';
  return { notification: webhook, redirection };
}

// Paymob's Intention API mints a payment key the same iframes accept, but
// takes notification_url and redirection_url in the request body. It only
// works with a Unified (UIG) integration and the newer `egy_sk_` secret key,
// so it is used when both are present and the classic three-call flow remains
// for accounts that have neither.
// Every integration the merchant has configured. Unified Checkout offers the
// customer exactly the methods the intention was created with, so sending only
// the unified id meant the live page showed a mobile wallet field and nothing
// else — no card form at all, on a site whose customers pay by card.
function paymobPaymentMethods(paymob) {
  const ids = [paymob.integration_id_unified, paymob.integration_id_card, paymob.integration_id_wallet]
    .map(value => Number(String(value ?? '').replace(/\D+/g, '')))
    .filter(value => Number.isFinite(value) && value > 0);
  return [...new Set(ids)];
}

async function paymobIntention({ paymob, amountCents, currency, orderId, itemTitle, billing }) {
  const { notification, redirection } = paymobCallbackUrls(paymob);
  if (!notification || !redirection) throw new Error('Paymob webhook/callback URLs are not configured');
  const res = await fetch('https://accept.paymob.com/v1/intention/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Token ${paymob.secret_key}` },
    body: JSON.stringify({
      amount: amountCents,
      currency,
      payment_methods: paymobPaymentMethods(paymob),
      items: itemTitle ? [{ name: String(itemTitle).slice(0, 80), amount: amountCents, quantity: 1 }] : [],
      billing_data: billing,
      // Unique per attempt, not per order: Paymob refuses a reference it has
      // seen before, and our order id is stable by design because
      // checkout-intent is idempotent. The webhook maps it back by taking
      // everything before the "~" — a character no UUID contains.
      special_reference: `${orderId}~${Date.now().toString(36)}`,
      notification_url: notification,
      redirection_url: redirection,
    }),
    // Same bound as postPaymobJson: a stalled gateway must not hold checkout.
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch { /* non-JSON error page */ }
  const key = body?.payment_keys?.[0]?.key;
  if (!key) throw new Error(`Paymob intention failed (${res.status}): ${JSON.stringify(body?.detail || text).slice(0, 200)}`);
  return {
    key, clientSecret: body.client_secret, intentionId: body.id,
    // The Paymob order behind the intention: the id its callbacks sign.
    paymobOrderId: body.intention_order_id ?? body.payment_keys?.[0]?.order_id ?? null,
  };
}

// Paymob Egypt charges in EGP only: a SAR order sent as SAR never reached its
// dashboard. The order keeps the customer's price; the EGP figure asked of
// Paymob is fixed on the order the first time, so a retried checkout charges
// the same amount and the webhook can check the capture against it.
// Returns null when no fresh exchange rate is available — guessing one would
// charge the customer a wrong price.
/** Does the fixed EGP charge still equal the order's amount at the rate it was fixed at (within a piastre per unit)? */
function chargeStillMatches(order) {
  const rate = Number(order.charge_fx_rate);
  const amount = Number(order.amount);
  const charge = Number(order.charge_amount);
  if (!(rate > 0) || !(amount > 0) || !(charge > 0)) return false;
  return Math.abs(amount * rate - charge) <= Math.max(0.05, charge * 0.001);
}

async function paymobCharge(orderId, tenantId, order) {
  const currency = String(order.currency || 'EGP').toUpperCase();
  // A pounds order fixes its figure too (QA 22, 12 Dec 2026): with charge_amount left empty, a checkout opened again
  // (routes/lead-capture-crm.js, «AND o.charge_amount IS NULL») could rewrite the amount under a card page still open,
  // and the capture of the old figure no longer matched. Fixed at a rate of 1, the reuse guard keeps its hands off it.
  if (currency === 'EGP') {
    const egp = Number(order.amount);
    const fixed = Number(order.charge_amount) > 0 && String(order.charge_currency || '').toUpperCase() === 'EGP' && chargeStillMatches(order);
    if (!fixed && egp > 0) {
      await pool.query('UPDATE orders SET charge_amount=?, charge_currency=?, charge_fx_rate=? WHERE id=? AND tenant_id=?',
        [egp, 'EGP', 1, orderId, tenantId]);
    }
    return { amount: egp, currency: 'EGP' };
  }
  // The fixed figure is reused only while it is still this order's price at
  // that rate. An order whose amount changed after the figure was fixed (465 SAR
  // instalment → 1,700 SAR cash) kept charging the old EGP figure, and the
  // webhook, checking against it, booked the new amount as paid.
  if (Number(order.charge_amount) > 0 && String(order.charge_currency || '').toUpperCase() === 'EGP'
      && chargeStillMatches(order)) {
    return { amount: Number(order.charge_amount), currency: 'EGP' };
  }
  let egp;
  try { egp = await toEgp(order.amount, currency, tenantId); } catch (e) {
    logger.warn('[paymob-init] no EGP rate for order', { orderId, currency, reason: e.message });
    return null;
  }
  if (!(egp > 0)) return null;
  await pool.query(
    'UPDATE orders SET charge_amount=?, charge_currency=?, charge_fx_rate=? WHERE id=? AND tenant_id=?',
    [egp, 'EGP', egp / Number(order.amount), orderId, tenantId]);
  return { amount: egp, currency: 'EGP' };
}

const paymobIntentionReady = paymob => Boolean(paymob?.secret_key && paymob?.integration_id_unified);


// The captured figure, out of the same signed payload the HMAC covers.
function paymobCapture(params) {
  const cents = Number(params.amount_cents ?? params.obj?.amount_cents);
  const currency = params.currency ?? params.obj?.currency ?? null;
  return {
    amountCents: Number.isFinite(cents) ? Math.round(cents) : null,
    currency: currency ? String(currency) : null,
  };
}

const paymobFlag = (params, name) => String(params[name] ?? params.obj?.[name] ?? '').toLowerCase() === 'true';

/**
 * A callback that gives money back: a refund or a void made from Paymob's own dashboard (QA 23, 12 Dec 2026). Paymob sends it with
 * success=true — the refund itself went through — so read on success alone it looked like a payment. `is_refund`/`is_void` mark the
 * new transaction that returns the money (its parent is the payment); `is_refunded`/`is_voided` mark the payment that was returned.
 * Returns null for anything else.
 */
function paymobReversal(params) {
  const voided = paymobFlag(params, 'is_void') || paymobFlag(params, 'is_voided');
  const refunded = paymobFlag(params, 'is_refund') || paymobFlag(params, 'is_refunded');
  if (!voided && !refunded) return null;
  const read = name => params[name] ?? params.obj?.[name];
  const cents = value => { const n = Number(value); return Number.isFinite(n) && n > 0 ? Math.round(n) : null; };
  const parent = read('parent_transaction');
  const parentTransactionId = parent != null && parent !== '' ? String(parent?.id ?? parent) : null;
  return {
    kind: voided ? 'void' : 'refund',
    // The money that went back. A transaction that returns money (it names its parent) carries its own amount; the payment that was
    // returned carries what was returned on it in all (refunded_amount_cents), which after two partial refunds is more than either.
    amountCents: parentTransactionId
      ? cents(read('amount_cents')) ?? cents(read('refunded_amount_cents'))
      : cents(read('refunded_amount_cents')) ?? cents(read('amount_cents')),
    // The payment's own word on what was returned on it so far: the second callback, Paymob's update of the payment itself.
    inAll: !parentTransactionId,
    currency: read('currency') ? String(read('currency')) : null,
    parentTransactionId,
    succeeded: paymobFlag(params, 'success'),
  };
}

/** A payment that went through — and was not given back (a refund or a void is not a payment: paymobReversal). */
function paymobSuccess(params) {
  return paymobFlag(params, 'success') && !paymobReversal(params);
}

module.exports = { paymobReady, postPaymobJson, buildBillingData, paymobCallbackUrls, paymobPaymentMethods, paymobIntention, paymobCharge, chargeStillMatches, paymobIntentionReady, paymobCapture, paymobSuccess, paymobReversal };
