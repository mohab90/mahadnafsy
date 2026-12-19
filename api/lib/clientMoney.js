'use strict';

// What one client owes and has paid, for every item they hold — the ONE answer the client's page, the booking/payment dialog, the receipt, the collections and
// instalment lists and the nightly check read (7 Nov 2026: «سعر الكورس أحيانًا رقم في صفحة العميل ورقم تاني عند زر دفع وحجز»).
//
// It is built on the rule and the writer that already exist — lib/agreedPrice.js (the client's own price in client_item_money, else what their booking recorded,
// never below what was paid, else the catalogue — now lib/clientItems.js, the same function every list row is built with) and lib/itemMoney.js — and adds what they did not cover: certificates (the price agreed for this client's
// certificate, else the price list's — lib/certificatePricing.js certificateDue) and the extras (carnets, books, consultations), each kept apart from the courses and tracks
// (a certificate is its own service; a track is paid once). Every figure carries where it came from, so a screen can say «سعر متفق عليه» or «سعر الكتالوج».
//
// Amounts are DECIMAL in the database and added here in piastres (integers), never as floats.

const { clientItems } = require('./clientItems');
const { loadMoneyCatalogue } = require('./clientMoneyItems');
const { clientCurrency } = require('./staffClientsView');
const { loadHoldings, loadPayments } = require('./clientView');
const { certificateDue, certificateSource } = require('./certificatePricing');
const { certificatePricing } = require('./certificatePayments');
const { ITEM_JOINS, ITEM_NAME_SQL, PENDING_SQL, PRIOR_PAID_SQL } = require('./certificateData');
const { certificatePrices, moneyOf } = require('./itemMoney');
const { getTenantSetting } = require('./tenantSettings');

/** Piastres: the integer a DECIMAL(14,2) amount is added in. */
const cents = value => Math.round((Number(value) || 0) * 100);
const fromCents = value => value / 100;
/** a − b − c … floored at zero, in piastres. */
const remainingOf = (agreed, ...paid) => fromCents(Math.max(0, cents(agreed) - paid.reduce((sum, amount) => sum + cents(amount), 0)));

/** The carnets and books «تسعير الشهادات» lists, by label: { label → { EGP, SAR, USD } }. */
async function extraCatalogue(db, tenantId) {
  const content = await getTenantSetting('content', { tenantId, fallback: {}, db }).catch(() => ({}));
  let parsed = {};
  try { parsed = JSON.parse(content?.extra_item_pricing || '{}') || {}; } catch { parsed = {}; }
  const byLabel = new Map();
  for (const item of [...(parsed.carnets || []), ...(parsed.books || [])]) {
    if (item?.label) byLabel.set(String(item.label).trim(), { EGP: Number(item.priceEGP) || 0, SAR: Number(item.priceSAR) || 0, USD: Number(item.priceUSD) || 0 });
  }
  return byLabel;
}

/**
 * @returns {Promise<{
 *   subscriberId: string,
 *   nationality: string|null,
 *   items: Array<{ item: string, kind: 'course'|'track', partOf: string|null, title: string, currency: string, catalogue: number, agreed: number, source: string,
 *                  paid: number, priorPaid: number, remaining: number }>,
 *   certificates: Array<{ id: string, type: string, courseId: string|null, status: string, currency: string, list: number, agreed: number, source: string,
 *                         paid: number, remaining: number|null }>,
 *   extras: Array<{ kind: string, title: string, currency: string, agreed: number, source: string, paid: number, remaining: number }>,
 *   totals: Record<string, { agreed: number, paid: number, remaining: number }>,
 * }|null>} null when the client does not exist in this institute.
 */
async function clientMoney(db, { tenantId, subscriberId }) {
  const [[subscriber]] = await db.query('SELECT id, nationality, branch, market, phone FROM subscribers WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [subscriberId, tenantId]);
  if (!subscriber) return null;

  // The client's own data, loaded fresh, through the one rule every list row is built with (lib/clientItems.js).
  const held = await moneyOf(db, { tenantId, subscriberId });
  const paymentHistory = (await loadPayments(tenantId, [subscriberId], { staffName: 'none' }, db))[subscriberId] || [];
  const holdings = (await loadHoldings(tenantId, [subscriberId], db))[subscriberId];
  const client = {
    branch: subscriber.branch, market: subscriber.market, phone: subscriber.phone, paymentHistory, customPrices: held.customPrices, priorPaid: held.priorPaid,
    enrolledCourseIds: holdings?.ids || [], enrolledBundleIds: holdings?.bundleIds || [],
  };
  const catalogue = await loadMoneyCatalogue(db, tenantId);
  const items = clientItems(client, catalogue, clientCurrency(client)).map(line => ({
    item: line.item, kind: line.isTrack ? 'track' : 'course', partOf: line.partOf || null, title: line.title, currency: line.currency, catalogue: line.catalogue,
    agreed: line.expected, source: line.source, paid: fromCents(cents(line.paid) - cents(line.priorPaid)), priorPaid: line.priorPaid, pending: line.pending, remaining: line.remaining, ...(line.credit > 0 ? { credit: line.credit } : {}),
  }));

  // The instalment due now on each item: the earliest open instalment of its active plans, what is still asked of it (null when there is no plan).
  const [plans] = await db.query(
    `SELECT course_id, bundle_id, currency, total_amount, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, id
       FROM installment_plans WHERE tenant_id=? AND subscriber_id=? AND status='active'`, [tenantId, subscriberId]);
  const { shapeOf } = require('./planFollowsMoney');
  for (const line of items) {
    let best = null;
    for (const plan of plans) {
      if ((plan.bundle_id ? `bundle:${plan.bundle_id}` : String(plan.course_id || '')) !== line.item) continue;
      if (String(plan.currency || 'EGP').toUpperCase() !== String(line.currency || 'EGP').toUpperCase()) continue;
      const shape = shapeOf(plan);
      shape.amounts.forEach((amount, i) => {
        if (shape.paidDates[i] || !shape.dueDates[i]) return;
        const open = amount - (shape.paidAmounts[i] || 0);
        if (open > 0 && (!best || String(shape.dueDates[i]) < best.due)) best = { due: String(shape.dueDates[i]), open };
      });
    }
    line.dueNow = best ? Math.min(fromCents(best.open), line.remaining) : null;
  }

  // Certificates: each request is its own line, at the price agreed for this client's certificate, else the price list's, else the request's own.
  const pricing = await certificatePricing(db, tenantId);
  const agreedCertificates = await certificatePrices(db, { tenantId, subscriberIds: [subscriberId] });
  const [requests] = await db.query(
    `SELECT cr.id, cr.course_id, cr.bundle_id, cr.type, cr.status, cr.price, cr.paid_amount, cr.currency, cr.nationality, ${ITEM_NAME_SQL} AS title, ${PENDING_SQL} AS pending, ${PRIOR_PAID_SQL} AS prior
       FROM certificate_requests cr ${ITEM_JOINS} WHERE cr.tenant_id=? AND cr.subscriber_id=? ORDER BY cr.requested_at DESC`, [tenantId, subscriberId]);
  const certificates = requests.map(request => {
    const currency = String(request.currency || 'EGP').toUpperCase();
    const shape = { ...request, currency };
    const own = agreedCertificates.get(String(request.id)) || 0;
    const agreed = certificateDue(pricing, shape, own);
    return {
      id: request.id,
      type: String(request.type || 'OTHER').toUpperCase(),
      courseId: request.course_id || null,
      status: String(request.status || 'PENDING').toLowerCase(),
      currency,
      list: certificateDue(pricing, { ...shape, price: 0 }),
      agreed,
      source: certificateSource(pricing, shape, own),
      bundleId: request.bundle_id || null,
      title: request.title || null,
      pending: Number(request.pending) || 0,
      priorPaid: Number(request.prior) || 0,
      paid: Number(request.paid_amount) || 0,
      remaining: agreed > 0 ? remainingOf(agreed, request.paid_amount) : null,
    };
  });

  // Extras: a carnet, a book, a consultation is its own service, priced from its list when it has one, else by what its booking recorded.
  // A consultation with no title (card payments before QA 30) is each its own service: grouped by an empty title, three consultations read as one
  // priced once and paid three times.
  const [extraRows] = await db.query(
    `SELECT payment_type, MAX(item_title) AS item_title, currency, SUM(CASE WHEN status='paid' THEN amount ELSE 0 END) AS paid, MAX(course_expected) AS expected
       FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status IN ('paid','pending')
        AND payment_type IN ('CARNEH','BOOK','CONSULTATION')
      GROUP BY payment_type, IF(payment_type='CONSULTATION' AND COALESCE(item_title,'')='', id, item_title), currency`, [tenantId, subscriberId]);
  const listed = extraRows.length ? await extraCatalogue(db, tenantId) : new Map();
  const extras = extraRows.map(row => {
    const currency = String(row.currency || 'EGP').toUpperCase();
    const fromList = Number(listed.get(String(row.item_title || '').trim())?.[currency]) || 0;
    const agreed = fromList > 0 ? fromList : Number(row.expected) || 0;
    return {
      kind: String(row.payment_type).toLowerCase(), title: row.item_title || String(row.payment_type).toLowerCase(), currency, agreed,
      source: fromList > 0 ? 'catalogue' : agreed > 0 ? 'booking' : 'none', paid: Number(row.paid) || 0, remaining: remainingOf(agreed, row.paid),
    };
  });

  // What is owed in each currency: courses and tracks, then certificates, then extras — added in piastres.
  const sums = new Map();
  const add = (currency, agreed, paid, remaining) => {
    const entry = sums.get(currency) || { agreed: 0, paid: 0, remaining: 0 };
    entry.agreed += cents(agreed); entry.paid += cents(paid); entry.remaining += cents(remaining);
    sums.set(currency, entry);
  };
  items.forEach(line => add(line.currency, line.agreed, cents(line.paid) / 100 + cents(line.priorPaid) / 100, line.remaining));
  certificates.forEach(line => add(line.currency, line.agreed, line.paid, line.remaining || 0));
  extras.forEach(line => add(line.currency, line.agreed, line.paid, line.remaining));
  const totals = Object.fromEntries([...sums].map(([currency, entry]) => [currency, { agreed: fromCents(entry.agreed), paid: fromCents(entry.paid), remaining: fromCents(entry.remaining) }]));

  return { subscriberId, nationality: subscriber.nationality || null, items, certificates, extras, totals };
}

module.exports = { clientMoney, remainingOf, cents };
