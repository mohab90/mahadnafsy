// ══════════════════════════════════════════════════════════════
// lib/tracking.ts — the Meta pixel and Google Analytics, past the first page
// ══════════════════════════════════════════════════════════════
//
// «تتبّع الإعلانات صح» (11 Oct 2026). index.html loads both tags and they sent
// one PageView, for whatever page the visitor landed on, and nothing after it:
// a single-page app never reloads, so every page after the first went unseen,
// and no form sent, checkout begun or card payment told the ads anything. The
// campaigns were being optimised on visits.
//
// Lead and Purchase are also sent by the server (api/lib/metaCapi.js), so an
// ad blocker or a tab closed on the payment page does not lose them. Both
// copies carry one event id and Meta counts the pair once:
//   • a lead form sends the id it is about to fire with as X-Event-Id
//     (leadHeaders, used by lib/mysqlapi.ts), then fires with it (trackLead);
//   • a purchase is «purchase-<order id>» on both sides.
//
// Consent: the site has no cookie banner. Global Privacy Control is honoured,
// and so is «denied» under CONSENT_KEY, which is where a banner would put it;
// the server is told through X-Ad-Consent and sends nothing either.

import { funnelStep } from './funnel';

type Tag = (...args: unknown[]) => void;
type TrackedWindow = Window & { fbq?: Tag; gtag?: Tag };

const CONSENT_KEY = 'mahad-ad-consent';
const ORDER_KEY = 'mahad-checkout-order';
const SENT_KEY = 'mahad-purchase-sent';

export function adConsentDenied(): boolean {
  try {
    if ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return true;
  } catch { /* no navigator */ }
  try { return localStorage.getItem(CONSENT_KEY) === 'denied'; } catch { return false; }
}

const newEventId = (): string => {
  try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID(); } catch { /* insecure context */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

// A tag that failed to load, or a blocker that stubbed it badly, must never
// break the page that called it.
function fbq(...args: unknown[]): void {
  if (adConsentDenied()) return;
  try { (window as TrackedWindow).fbq?.(...args); } catch { /* tag unavailable */ }
}
function gtag(...args: unknown[]): void {
  if (adConsentDenied()) return;
  try { (window as TrackedWindow).gtag?.(...args); } catch { /* tag unavailable */ }
}

// Google Ads (9 Dec 2026, the owner: «عاوز اضيف البيكسل بتاع جوجل سواء للشراء او للتسجيل»). Its conversion tag rides the same gtag.js the site loads for Analytics;
// the account's id (AW-…) and each conversion's label are set in the panel (التكاملات ← تتبّع إعلانات جوجل, the site's content keys tracking.google_ads_*),
// so a new label needs no release. Unset, nothing is sent.
export const GOOGLE_ADS_KEYS = { id: 'tracking.google_ads_id', lead: 'tracking.google_ads_lead_label', signup: 'tracking.google_ads_signup_label', purchase: 'tracking.google_ads_purchase_label' } as const;
type AdsConversion = 'lead' | 'signup' | 'purchase';
let googleAds: ({ id: string } & Partial<Record<AdsConversion, string>>) | null = null;
const ADS_ID = /^AW-[0-9]{6,15}$/;
const ADS_LABEL = /^[A-Za-z0-9_-]{4,64}$/;

/** The site's texts arrived: the Google Ads account and its labels, if the panel has them. */
export function configureGoogleAds(content: Record<string, string> | null | undefined): void {
  const id = String(content?.[GOOGLE_ADS_KEYS.id] || '').trim().toUpperCase();
  if (!ADS_ID.test(id)) { googleAds = null; return; }
  const label = (key: string) => { const value = String(content?.[key] || '').trim(); return ADS_LABEL.test(value) ? value : undefined; };
  const first = googleAds?.id !== id;
  googleAds = { id, lead: label(GOOGLE_ADS_KEYS.lead), signup: label(GOOGLE_ADS_KEYS.signup), purchase: label(GOOGLE_ADS_KEYS.purchase) };
  if (first) gtag('config', id);
}

function adsConversion(kind: AdsConversion, details: Record<string, unknown> = {}): void {
  const label = googleAds?.[kind];
  if (googleAds && label) gtag('event', 'conversion', { send_to: `${googleAds.id}/${label}`, ...details });
}

let lastPage = '';

// The personal links carry their key in the address: an account's activation (/activate?t=), a payment link (?paymentToken= / ?token=),
// a rating or a rescheduling (?t=). The address is what a page view sends, so such a key went to Google and Meta with it (21 Nov 2026).
const SECRET_PARAMS = ['t', 'token', 'paymentToken'];

/** The address without its keys, and whether it had one. */
export function withoutSecrets(address: string): { clean: string; hadSecret: boolean } {
  const url = new URL(address, 'https://x.invalid');
  const hadSecret = SECRET_PARAMS.some(name => url.searchParams.has(name));
  SECRET_PARAMS.forEach(name => url.searchParams.delete(name));
  const clean = /^[a-z]+:/i.test(address) ? url.href : `${url.pathname}${url.search}${url.hash}`;
  return { clean, hadSecret };
}

/** Every route the app shows, the first one included (index.html no longer sends it). */
export function trackPageView(path: string): void {
  if (!path || path === lastPage) return;
  lastPage = path;
  const page = withoutSecrets(path);
  // The pixel reads the address itself, and may send it later, from its queue: a page holding a key is not told to it at all.
  if (!page.hadSecret) fbq('track', 'PageView');
  // Google's own later events (engagement, scroll) read the address from the page unless told otherwise: it is set for all of them, not only this view.
  const location = withoutSecrets(window.location.href).clean;
  const referrer = typeof document !== 'undefined' && document.referrer ? withoutSecrets(document.referrer).clean : undefined;
  gtag('set', { page_location: location, ...(referrer ? { page_referrer: referrer } : {}) });
  gtag('event', 'page_view', { page_path: page.clean, page_location: location });
}

// ── Lead ─────────────────────────────────────────────────────────────────────
let pendingLeadId = newEventId();

/** Headers a lead form posts with, so the server's Lead carries the same id. */
export function leadHeaders(): Record<string, string> {
  return adConsentDenied() ? { 'X-Ad-Consent': 'denied' } : { 'X-Event-Id': pendingLeadId };
}

/** A lead, contact or registration form went through. */
export function trackLead(details: { source?: string; contentName?: string } = {}): void {
  const eventID = pendingLeadId;
  pendingLeadId = newEventId();
  fbq('track', 'Lead', {
    ...(details.contentName ? { content_name: details.contentName } : {}),
    ...(details.source ? { content_category: details.source } : {}),
  }, { eventID });
  gtag('event', 'generate_lead', { ...(details.source ? { lead_source: details.source } : {}) });
  adsConversion('lead');
  funnelStep('lead');
}

/** A new account, from the sign-up page or the enrolment form. Browser only — the server's copy is the Lead its sign-up files. */
export function trackCompleteRegistration(): void {
  fbq('track', 'CompleteRegistration', {}, { eventID: newEventId() });
  gtag('event', 'sign_up', { method: 'email' });
  adsConversion('signup');
  funnelStep('signup_done');
}

// ── Checkout and purchase ────────────────────────────────────────────────────
type CheckoutItem = { id: string; type: string; title: string; value: number; currency: string };

const CHECKOUT_KEY = 'mahad-checkout-tracked';
const checkoutSeen = new Set<string>();

/** True the first time an item is asked for in this visit. The checkout page opens twice for a visitor who signs in on the way, and counts him once. */
function firstCheckoutOf(itemId: string): boolean {
  let seen: string[] = [];
  try { seen = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) || '[]'); } catch { seen = []; }
  if (checkoutSeen.has(itemId) || seen.includes(itemId)) return false;
  checkoutSeen.add(itemId);
  try { sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify([...seen, itemId].slice(-20))); } catch { /* storage unavailable */ }
  return true;
}

/**
 * The checkout page shows a payable item. Sent when it is SHOWN, before the sign-in wall, not after it: sent only after sign-in, begin_checkout and
 * InitiateCheckout left out everyone the wall stopped, which is where the ad's visitors went (22 Nov 2026).
 */
export function trackInitiateCheckout(item: CheckoutItem): void {
  if (!firstCheckoutOf(`${item.type}:${item.id}`)) return;
  fbq('track', 'InitiateCheckout', {
    value: item.value, currency: item.currency, content_ids: [item.id], content_type: 'product',
    content_name: item.title, content_category: item.type, num_items: 1,
  }, { eventID: newEventId() });
  gtag('event', 'begin_checkout', {
    value: item.value, currency: item.currency,
    items: [{ item_id: item.id, item_name: item.title, item_category: item.type, price: item.value, quantity: 1 }],
  });
}

/** The checkout asked a visitor who is not signed in to sign in first: GA's way to see how many the wall met. */
export function trackLoginWall(item: Pick<CheckoutItem, 'id' | 'type'>): void {
  if (!firstCheckoutOf(`wall:${item.type}:${item.id}`)) return;
  gtag('event', 'login_wall', { item_id: item.id, item_category: item.type });
  funnelStep('login_wall');
}

/** The visitor picked how to pay (a method, a receipt, the card button). */
export function trackPaymentMethodChosen(): void {
  funnelStep('method');
}

/** A receipt was sent, or the card payment was begun: the payment itself is told by Purchase. */
export function trackAddPaymentInfo(order: { value: number; currency: string; method: 'card' | 'transfer' }): void {
  fbq('track', 'AddPaymentInfo', { value: order.value, currency: order.currency }, { eventID: newEventId() });
  gtag('event', 'add_payment_info', { value: order.value, currency: order.currency, payment_type: order.method });
  if (order.method === 'transfer') {
    // «صفحة شكراً لشرائك» (30 Nov 2026): the receipt is in and the visitor sees the thank-you. Its own event, so a campaign can aim at it; Purchase follows the approval.
    fbq('track', 'SubmitApplication', { value: order.value, currency: order.currency, content_category: 'transfer_receipt' }, { eventID: newEventId() });
    gtag('event', 'receipt_sent', { value: order.value, currency: order.currency });
  }
  funnelStep('pay_start');
}

/** Must stay what api/lib/metaCapi.js purchaseEventId gives. */
export const purchaseEventId = (orderId: string): string => `purchase-${orderId}`;

type RememberedOrder = { orderId: string; value: number; currency: string; itemId: string; title: string };

/**
 * The order the checkout just priced, kept for the page Paymob sends the
 * customer back to: the redirect carries the EGP it charged, not the price in
 * the customer's own currency the server's Purchase reports.
 */
export function rememberCheckoutOrder(order: RememberedOrder): void {
  try { localStorage.setItem(ORDER_KEY, JSON.stringify(order)); } catch { /* storage unavailable */ }
}

/** What Paymob's redirect to /success says was paid, matched to the remembered order. */
export function purchaseFromReturn(params: URLSearchParams): RememberedOrder | null {
  // The merchant order id is «<order>~<attempt>» (api/lib/paymobGateway.js).
  const orderId = String(params.get('merchant_order_id') || '').split('~')[0].trim();
  if (!orderId) return null;
  let remembered: RememberedOrder | null = null;
  try { remembered = JSON.parse(localStorage.getItem(ORDER_KEY) || 'null'); } catch { remembered = null; }
  if (remembered?.orderId === orderId && remembered.value > 0) return remembered;
  const value = Number(params.get('amount_cents')) / 100;
  if (!Number.isFinite(value) || value <= 0) return null;
  return { orderId, value, currency: String(params.get('currency') || 'EGP').toUpperCase(), itemId: '', title: '' };
}

/** A card payment went through. Once per order, however often /success is reloaded. */
export function trackPurchase(order: RememberedOrder): void {
  try {
    const sent: string[] = JSON.parse(localStorage.getItem(SENT_KEY) || '[]');
    if (sent.includes(order.orderId)) return;
    localStorage.setItem(SENT_KEY, JSON.stringify([...sent, order.orderId].slice(-20)));
    localStorage.removeItem(ORDER_KEY);
  } catch { /* storage unavailable: Meta still drops the repeat by its id */ }
  funnelStep('paid');
  fbq('track', 'Purchase', {
    value: order.value, currency: order.currency, content_type: 'product',
    ...(order.itemId ? { content_ids: [order.itemId] } : {}),
    ...(order.title ? { content_name: order.title } : {}),
  }, { eventID: purchaseEventId(order.orderId) });
  adsConversion('purchase', { value: order.value, currency: order.currency, transaction_id: order.orderId });
  gtag('event', 'purchase', {
    transaction_id: order.orderId, value: order.value, currency: order.currency,
    ...(order.itemId ? { items: [{ item_id: order.itemId, item_name: order.title, price: order.value, quantity: 1 }] } : {}),
  });
}
