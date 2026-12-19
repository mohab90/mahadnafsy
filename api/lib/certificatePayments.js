'use strict';

const logger = require('./logger').child({ module: 'certificate-payments' });
const { PENDING_SQL, priorPaidOf, setItemDates } = require('./certificateData');
const { setClientEnglishName } = require('./clientEnglishName');
const { getTenantSetting } = require('./tenantSettings');
const { cairoDayOf, cairoToday } = require('./dates');
const { basePriceForCurrency, certificateDue, certificateTypeCodes, resolveCertificatePrice } = require('./certificatePricing');
const { certificateKey, certificatePrices, setItemMoney } = require('./itemMoney');
const { logClientEvent } = require('./clientHistory');
const { withFreshCode } = require('./certificateCodes');
const { certificateName, isEnglish } = require('./certificateEnglish');
const { assertCertificateRequestDetails } = require('./certificateRequestDetails');
const { isPoundsOnly } = require('./branchCurrency');
const { egpOf, tenantRates } = require('./paymentEgp');
const { trackOfCourse, trackRequestOf, ONE_PER_TRACK } = require('./trackCertificates');

// What a certificate costs: the figure the desk typed (the dialog fills in the
// price list's), else the price list's own — never the payment. A request
// opened by a payment took the amount paid as its price: «لما بندخل ان العميل
// دفع 500 من سعر الشهاده بيسجل ان الشهاده كلها ب500», so it read fully paid.
async function certificatePricing(db, tenantId) {
  const content = await getTenantSetting('content', { tenantId, fallback: {}, db }).catch(() => ({}));
  try { return JSON.parse(content?.extra_cert_pricing || '{}') || {}; } catch { return {}; }
}

async function certificatePrice(db, tenantId, { stated, type, currency, nationality }) {
  if (Number(stated) > 0) return Number(stated);
  return basePriceForCurrency(await certificatePricing(db, tenantId), type, currency, nationality) || null;
}

/**
 * The pound price of a Dokki client's certificate when their nationality prices it in riyals or dollars (1 Dec 2026, the owner): the list's figure at the tenant's rate, at
 * this moment. Whoever opens the request writes it as the client's own price (freezeDokkiPrice), so a later rate moves nothing. Null: not Dokki, or priced in pounds already.
 */
const pricedAbroad = nationality => ['SAUDI_RESIDENT', 'INTERNATIONAL'].includes(String(nationality || '').toUpperCase());
async function dokkiForeignPrice(db, { tenantId, branch, type, nationality }) {
  if (!isPoundsOnly(branch) || !pricedAbroad(nationality)) return null;
  const listed = resolveCertificatePrice({ type, nationality: String(nationality).toUpperCase(), pricingConfig: await certificatePricing(db, tenantId) });
  if (!listed.price) return null;
  const pounds = egpOf(listed.price, listed.currency, await tenantRates(tenantId, db));
  if (pounds === null) {
    throw Object.assign(new Error(`سعر صرف ${listed.currency === 'SAR' ? 'الريال' : 'الدولار'} مش متسجل في الإعدادات — سجّله الأول عشان سعر الشهادة يتحسب بالجنيه.`), { status: 409, statusCode: 409, code: 'CERTIFICATE_RATE_MISSING' });
  }
  return Math.round(pounds * 100) / 100;
}
const freezeDokkiPrice = (db, { tenantId, subscriberId, requestId, price }) => setItemMoney(db, { tenantId, subscriberId, itemKey: certificateKey(requestId), price });
const branchOf = async (db, tenantId, subscriberId) => (await db.query('SELECT branch FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, tenantId]))[0]?.[0]?.branch || null;

function conflict(message, code) {
  const error = new Error(message);
  error.statusCode = 409;
  error.status = 409;
  if (code) error.code = code;
  return error;
}

// «كل الشهادات مسعره … ازاي السيستم يقبل انه يدفع حاجه مجهوله ؟؟ لازم تترفض لازم اي رفع فلوس يكون واضح لإيه» (13 Dec 2026, the owner; QA 5):
// money is taken for a certificate only against its price — the client's agreed one, the price list's, or one stated on the payment by whoever may set it.
// A certificate with none used to take «whatever was paid» as its price: an instalment was booked «paid in full» and the next one refused.
/** Does the price list price this type in any currency («تسعير الشهادات»). A type it prices nowhere (an embassy attestation added with no price) cannot be asked for. */
const typeIsPriced = (pricingConfig, type) => ['EGP', 'SAR', 'USD'].some(currency => basePriceForCurrency(pricingConfig, type, currency, null) > 0
  || basePriceForCurrency(pricingConfig, type, currency, 'NON_EGYPTIAN_EGYPT') > 0);
const UNPRICED_TYPE_MESSAGE = 'الشهادة دي لسه ملهاش سعر — لازم تتسعّر في «تسعير الشهادات» الأول قبل ما تتطلب أو تتدفع.';
const unpriced = () => conflict('الشهادة دي ملهاش سعر في السيستم — حدد سعرها الأول (تسعير الشهادات أو سعر العميل) وبعدين سجّل الدفعة', 'CERTIFICATE_PRICE_MISSING');

function needed(message, code) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  return error;
}

async function applyCertificatePayment(payment, db, tenantId, options = {}) {
  const settle = options.settle !== false;
  const requestId = String(payment.certificate_request_id || '').trim();
  if (!requestId) return null;

  const [[request]] = await db.query(
    `SELECT id, subscriber_id, course_id, type, status, price, paid_amount, currency, nationality
     FROM certificate_requests
     WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
    [requestId, tenantId]
  );
  const amount = Number(payment.amount) || 0;
  const currency = String(payment.currency || 'EGP').toUpperCase();

  if (request) {
    if (String(request.subscriber_id || '') !== String(payment.subscriber_id || '')) {
      throw conflict('Certificate request belongs to another subscriber');
    }
    if (request.currency && String(request.currency).toUpperCase() !== currency) {
      throw conflict('Certificate request currency does not match payment currency');
    }
    // The price agreed for this client's certificate, else the price list's, else the request's own; a request still without one takes the
    // certificate's, not "whatever was paid is the price" — and with none at all, no money is taken.
    const agreed = await certificatePrices(db, { tenantId, subscriberIds: [request.subscriber_id] });
    const price = certificateDue(await certificatePricing(db, tenantId), { ...request, currency }, agreed.get(requestId))
      || await certificatePrice(db, tenantId, { stated: payment.price, type: request.type, currency, nationality: request.nationality });
    if (!(price > 0)) throw unpriced();
    if (!settle) return requestId;
    const previousPaid = Number(request.paid_amount) || 0;
    // A correction replaces a payment already counted here: the old one is voided in the same transaction, and what is paid is re-read from the rows left.
    if (!options.replacing && price > 0 && previousPaid >= price) throw conflict('Certificate request is already fully paid');
    const paidAmount = previousPaid + amount;
    // A certificate already on its way keeps its stage: the rest of a price that rose is money, not a step back.
    await db.query(
      `UPDATE certificate_requests
       SET paid_amount=?, currency=COALESCE(currency,?), price=?,
           status=CASE WHEN status NOT IN ('PENDING','PRICED','PAID') THEN status WHEN ? IS NULL OR ?<=? THEN 'PAID' ELSE 'PRICED' END
       WHERE id=? AND tenant_id=?`,
      [paidAmount, currency, price || null, price || null, price || 0, paidAmount, requestId, tenantId]
    );
  } else {
    // The eight built-in types and every one «تسعير الشهادات» lists (014, 015…):
    // only the eight were accepted, so a certificate of any newer type the desk
    // picked was refused — 17 times on 5–7 Oct.
    const requestedType = String(payment.cert_type || '').toUpperCase();
    if (!certificateTypeCodes(await certificatePricing(db, tenantId)).has(requestedType)) {
      throw conflict('اختار نوع الشهادة قبل تسجيل دفعها');
    }
    // Never «whatever was paid is the price» (8 Oct 2026 for an instalment; 13 Dec 2026 for any payment, the owner): with no stated price and none on the
    // price list, the payment is refused — not a request left without a price, nor a whole payment taken as its price.
    // The client's own nationality prices it and is kept on the request, so the price list is read the same way afterwards.
    const [[client]] = await db.query('SELECT name, name_ar, name_en, name_en_source, name_en_auto, nationality FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [payment.subscriber_id, tenantId]).catch(() => [[]]);
    const nationality = client?.nationality || null;
    // A request opened by an EMPLOYEE (17 Nov 2026, the owner): the certificate prints in English, so the client's English name is required — typed here, or already on the
    // client's file — and the request says which course (or track) it is for. A request opened by the system (an old payment, the client's own proof) is not held to it.
    // 19 Nov 2026: a course the client holds through a track is the track's certificate — one per track, whatever course it was asked for.
    const viaTrack = payment.course_id ? await trackOfCourse(db, { tenantId, subscriberId: payment.subscriber_id, courseId: payment.course_id }) : null;
    const courseId = viaTrack ? null : (payment.course_id || null);
    const bundleId = viaTrack || (courseId ? null : (payment.bundle_id || null));
    if (bundleId && await trackRequestOf(db, { tenantId, subscriberId: payment.subscriber_id, bundleId, type: requestedType })) {
      throw Object.assign(new Error(ONE_PER_TRACK.body.error), { statusCode: ONE_PER_TRACK.status, code: ONE_PER_TRACK.body.code });
    }
    const courseOrTrack = courseId || bundleId;
    // One open request per certificate, course and client (18 Dec 2026 live test: «شهادة البورد الأمريكي» twice on one client, 480 and 479 paid): a payment
    // the desk records for a certificate the client is already waiting on pays that request (pick it in the dialog), it does not open a second one.
    // (A payment confirmed later by the accounts, routes/core/financepay.js, re-opens only the request it was recorded with, and is not held here.)
    const [[open]] = !options.requireDetails ? [[null]] : await db.query(
      `SELECT id, certificate_code, currency FROM certificate_requests
        WHERE tenant_id=? AND subscriber_id=? AND type=? AND course_id <=> ? AND bundle_id <=> ? AND status IN ('PENDING','PRICED') LIMIT 1`,
      [tenantId, payment.subscriber_id, requestedType, courseId, bundleId]);
    if (open) {
      throw conflict(`العميل عنده طلب مفتوح لنفس الشهادة${open.certificate_code ? ` (${open.certificate_code})` : ''} بانتظار الدفع — سجّل الدفعة عليه بدل ما تفتح طلب تاني${open.currency && String(open.currency).toUpperCase() !== currency ? ` (الطلب ده بالـ${open.currency})` : ''}`, 'CERTIFICATE_REQUEST_OPEN');
    }
    let details = null;
    const nameEn = certificateName(payment.name_en) || certificateName(client?.name_en);
    if (options.requireDetails) {
      if (!courseOrTrack) throw needed('اختار الكورس (أو المسار) اللي الشهادة بتاعته', 'CERTIFICATE_COURSE_REQUIRED');
      // the English name (Latin, two words at least) and the course's two dates, checked as the desk's form says (lib/certificateRequestDetails.js)
      details = assertCertificateRequestDetails({ nameEn, startDate: payment.course_start_date, endDate: payment.course_end_date });
    }
    const converted = currency === 'EGP' && pricedAbroad(nationality) ? await dokkiForeignPrice(db, { tenantId, branch: await branchOf(db, tenantId, payment.subscriber_id), type: requestedType, nationality }) : null;
    const price = await certificatePrice(db, tenantId, { stated: Number(payment.price) > 0 ? payment.price : converted, type: requestedType, currency, nationality });
    if (!(price > 0)) throw unpriced();
    await withFreshCode(code => db.query(
      `INSERT INTO certificate_requests
         (id, certificate_code, subscriber_id, course_id, bundle_id, type, status, price, paid_amount, currency, note, tenant_id, requested_at, name_ar, name_en, nationality)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        // The course, or the track when it was paid on one (course_id is a foreign key to courses, so a track has its own column).
        requestId, code, payment.subscriber_id, courseId, bundleId, requestedType,
        settle && price > 0 && amount >= price ? 'PAID' : 'PRICED', price || null, settle ? amount : 0, currency,
        payment.note || null, tenantId,
        // payment.date is a DATETIME — a Date — when the payment comes from its
        // row, and String(Date).slice(0, 10) is «Mon Oct 12», not a date.
        cairoDayOf(payment.date) || cairoToday(),
        client?.name_ar || certificateNameOf(client?.name),
        details?.nameEn || nameEn,
        nationality,
      ]
    ));
    if (converted && price > 0) await freezeDokkiPrice(db, { tenantId, subscriberId: payment.subscriber_id, requestId, price });
    // The dates and the name typed in the payment are the client's (30 Nov 2026, lib/certificateData.js), kept in one place only (13 Dec 2026, the owner: «خليه مكان واحد فقط»).
    await setItemDates(db, { tenantId, subscriberId: payment.subscriber_id, itemId: bundleId || courseId || requestId, start: details?.startDate, end: details?.endDate });
    if (nameEn && (!isEnglish(client?.name_en) || certificateName(payment.name_en))) {
      if (nameEn !== String(client?.name_en || '').trim().toUpperCase() || client?.name_en_source === 'auto') await setClientEnglishName(db, { tenantId, subscriberId: payment.subscriber_id, nameEn });
    }
  }

  return requestId;
}

/**
 * What a certificate still asks of the client (1 Dec 2026): its price (certificateDue) less what is paid, less what waits for the accounts — a payment recorded and not
 * confirmed, or a receipt sent from the site for another order — so the site never asks for the same money twice. null: it has no price yet.
 */
async function certificateAsk(db, { tenantId, requestId, exceptOrderId = null }) {
  const [[request]] = await db.query(
    `SELECT cr.id, cr.subscriber_id, cr.type, cr.price, cr.paid_amount, cr.currency, cr.nationality, ${PENDING_SQL} AS pending,
            (SELECT COALESCE(SUM(pp.amount), 0) FROM payment_proofs pp JOIN orders o ON o.id = pp.order_id AND o.tenant_id = pp.tenant_id
              WHERE pp.tenant_id = cr.tenant_id AND pp.status = 'PENDING' AND o.type = 'CERTIFICATE' AND o.item_id = cr.id AND o.id <> ?) AS receipts
       FROM certificate_requests cr WHERE cr.id = ? AND cr.tenant_id = ? LIMIT 1`, [exceptOrderId || '', requestId, tenantId]);
  if (!request) return null;
  const agreed = request.subscriber_id ? await certificatePrices(db, { tenantId, subscriberIds: [request.subscriber_id] }) : new Map();
  const due = certificateDue(await certificatePricing(db, tenantId), request, agreed.get(String(request.id)));
  if (!(due > 0)) return null;
  return Math.max(0, Math.round((due - Number(request.paid_amount || 0) - Number(request.pending) - Number(request.receipts)) * 100) / 100);
}

/** An order for a certificate made before other money reached it asks for too much: refused before it is paid, by a receipt or a card. Any other order passes. */
async function assertCertificateOrderStillOwed(db, { tenantId, order }) {
  if (String(order.type || '').toUpperCase() !== 'CERTIFICATE') return;
  const ask = await certificateAsk(db, { tenantId, requestId: order.item_id, exceptOrderId: order.id });
  if (ask === null || Number(order.amount) <= ask + 0.005) return;
  throw Object.assign(new Error(ask > 0
    ? `المتبقي على الشهادة بقى ${ask.toLocaleString('en-US')} بس — افتح صفحة الشهادة وادفع من جديد.`
    : 'الشهادة دي مدفوعة بالكامل أو عليها دفعة بتتراجع.'), { status: 409, statusCode: 409, code: 'CERTIFICATE_AMOUNT_CHANGED' });
}

/**
 * A site order for a certificate, paid: by card, by a receipt, or confirmed on the orders screen. The payment carries the request it pays (with its type and its
 * course or track) and the request takes the money, in the caller's transaction. Each of the three paths did a part of this or none of it (1 Dec 2026, the owner:
 * «في دفعات بتتسجل مش بتظهر في حساب الشهاده»).
 * `captured`: the card was already charged, so a request that cannot take it (paid up meanwhile, gone, another currency) is logged, never a failed capture.
 */
async function payCertificateOrder(db, { tenantId, requestId, subscriberId, paymentId, amount, currency, date, captured = false }) {
  try {
    const [[request]] = await db.query('SELECT id, course_id, bundle_id, type FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1', [String(requestId || ''), tenantId]);
    if (!request) throw conflict('طلب الشهادة اللي الطلب ده بيدفعه مش موجود');
    await applyCertificatePayment({ certificate_request_id: request.id, subscriber_id: subscriberId, amount, currency, date }, db, tenantId);
    await db.query('UPDATE payments SET certificate_request_id=?, cert_type=?, course_id=?, bundle_id=? WHERE id=? AND tenant_id=?',
      [request.id, request.type, request.course_id, request.bundle_id, paymentId, tenantId]);
    return request.id;
  } catch (error) {
    if (!captured || error.statusCode !== 409) throw error;
    logger.error('[certificate order] a card payment its request cannot take', { requestId, paymentId, error: error.message });
    return null;
  }
}

/**
 * The ONE writer of a certificate's price (7 Nov 2026: «عدّلت سعر شهادة العميل وشباك الدفع ما أخدهاش»). `own` — the default — is a price agreed for this client's
 * certificate: it wins over the price list everywhere the certificate is priced (certificateDue) and is kept in client_item_money like a course's. `own: false` is the
 * price list's figure stored on the request, with any agreed price dropped. The request's own column and the expected price on its payments follow, and the change
 * — who, old price, new price — goes into the client's history. Run inside the caller's transaction.
 */
async function setCertificatePrice(db, { tenantId, requestId, price, own = true, actor = null }) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 0) throw Object.assign(new Error('السعر لازم يكون رقم أكبر من صفر'), { statusCode: 400 });
  const [[request]] = await db.query(
    'SELECT id, subscriber_id, type, price, currency, nationality FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [requestId, tenantId]);
  if (!request) throw Object.assign(new Error('طلب الشهادة مش موجود'), { statusCode: 404 });
  const agreed = request.subscriber_id ? await certificatePrices(db, { tenantId, subscriberIds: [request.subscriber_id] }) : new Map();
  const was = certificateDue(await certificatePricing(db, tenantId), request, agreed.get(String(request.id)));
  await db.query('UPDATE certificate_requests SET price=? WHERE id=? AND tenant_id=?', [value, request.id, tenantId]);
  await db.query('UPDATE payments SET course_expected=? WHERE certificate_request_id=? AND tenant_id=? AND deleted_at IS NULL', [value, request.id, tenantId]);
  if (request.subscriber_id) {
    await setItemMoney(db, { tenantId, subscriberId: request.subscriber_id, itemKey: certificateKey(request.id), price: own ? value : 0 });
    if (was !== value) {
      await logClientEvent(db, {
        tenantId, subscriberId: request.subscriber_id, action: 'price_changed', actor,
        label: `سعر الشهادة ${request.type}: ${was.toLocaleString('en-US')} ← ${value.toLocaleString('en-US')} ${request.currency || 'EGP'}${own ? '' : ' (سعر القائمة)'}`,
      });
    }
  }
  return { was, now: value };
}

/**
 * The price a certificate payment is recorded against. The server's: the one agreed for this client's certificate, else the price list's, else the request's own.
 * A figure the screen sent that differs from it is a price change: recorded only by an account that may set a client's price (`canSetPrice`), refused with 409 for
 * anyone else — never taken silently. Returns { price, own, existing } — `own` when the sent figure is a change the caller must write with setCertificatePrice.
 */
async function decideCertificatePrice(db, tenantId, { requestId = null, subscriberId = null, type, currency, nationality = null, stated = null, canSetPrice = false }) {
  const pricing = await certificatePricing(db, tenantId);
  let request = null;
  if (requestId) {
    [[request]] = await db.query(
      'SELECT id, subscriber_id, type, price, currency, nationality FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1', [requestId, tenantId]);
  }
  const agreed = request ? await certificatePrices(db, { tenantId, subscriberIds: [request.subscriber_id] }) : new Map();
  const shape = request ? { ...request, currency } : { type, currency, nationality, price: null };
  const converted = !request && currency === 'EGP' && subscriberId && pricedAbroad(nationality) ? await dokkiForeignPrice(db, { tenantId, branch: await branchOf(db, tenantId, subscriberId), type, nationality }) : null;
  const server = converted || certificateDue(pricing, shape, request ? agreed.get(String(request.id)) : 0);
  const sent = Number(stated) > 0 ? Number(stated) : 0;
  const existing = Boolean(request);
  if (!sent && !server) throw unpriced();
  if (!sent || Math.abs(sent - server) < 0.005) return { price: server || null, own: false, existing };
  // No price on the list nor agreed for the client (18 Dec 2026 live test: an embassy attestation with no price showed 600 SAR on a client, from nowhere): a figure
  // typed in the dialog is this client's price only when an account that may set a client's price typed it, and it is then written as one (setCertificatePrice),
  // with a line in the client's history. Anyone else is refused: every certificate has a price before it is paid.
  if (!server) {
    if (!canSetPrice) throw unpriced();
    return { price: sent, own: true, existing };
  }
  if (!canSetPrice) {
    throw Object.assign(new Error('سعر الشهادة اتغير، افتح من جديد'), { statusCode: 409, code: 'PRICE_CHANGED', price: server });
  }
  return { price: sent, own: true, existing };
}

/** «خلي اسم العميل مدام ثلاثي او اكثر يكون هو الاسم علي الشهاده» (8 Oct 2026). */
function certificateNameOf(clientName) {
  const name = String(clientName || '').trim().replace(/\s+/g, ' ');
  return name.split(' ').filter(Boolean).length >= 3 ? name : null;
}

/**
 * What a certificate request costs and what was paid on it, from the payments themselves.
 *
 * «بعض الشهادات مكتوب سعرها غلط في جدول عملاء الاونلاين … محتاجة مراجعة دقيقة جدا» (15 Oct 2026). The
 * request's paid_amount was only ever added to: voiding a certificate payment left it standing, and
 * correcting one (a new payment recorded, the old one voided) counted the money twice. So the paid and
 * the remaining on a client's row could be wrong in either direction. This reads the payments that are
 * still there. A request with no payment row at all — the ones imported «مدفوعة» from the Dokki sheet —
 * keeps what it was imported with.
 *
 * What was paid before the system (prior_paid, 1 Dec 2026) is added to the payments and never dropped; a request whose old money is not in the column yet gets it here,
 * so a void or a refund of a payment takes only that payment off. `priorPaid` sets it (setCertificatePriorPaid); `takenBack` is a payment returned to review.
 */
/**
 * A currency rounding leftover is not money owed (18 Dec 2026 live test: an online Saudi client's certificate stood at 579 of 580 SAR for good, and «الشهادة بتتحرك
 * بعد ما رسومها تتدفع كاملة» kept it from moving). Up to one unit of the currency short of the fee counts as the fee paid; anything more is still owed.
 */
const CERT_ROUNDING_TOLERANCE = 1;
/** Is a certificate's fee paid: `paid` covers `due`, a leftover of at most CERT_ROUNDING_TOLERANCE aside. */
const certificateFeeCovered = (paid, due) => Number(due) > 0 && Number(paid) + CERT_ROUNDING_TOLERANCE + 0.0001 >= Number(due);
/** What is left on a certificate's fee: nothing once it is covered (a rounding leftover is not shown as owed). */
const certificateFeeLeft = (paid, due) => (Number(due) > 0 ? (certificateFeeCovered(paid, due) ? 0 : Math.round((Number(due) - Number(paid)) * 100) / 100) : null);

async function syncCertificateRequest(db, tenantId, requestId, { takeBackUnpaid = false, priorPaid = null, takenBack = 0 } = {}) {
  const id = String(requestId || '').trim();
  if (!id) return null;
  const [[request]] = await db.query(
    `SELECT cr.id, cr.type, cr.status, cr.price, cr.paid_amount, cr.prior_paid, cr.currency, cr.nationality, ${priorPaidOf(takenBack)} AS prior
       FROM certificate_requests cr WHERE cr.id=? AND cr.tenant_id=? LIMIT 1 FOR UPDATE`, [id, tenantId]);
  if (!request) return null;
  const [[any]] = await db.query('SELECT COUNT(*) AS n FROM payments WHERE certificate_request_id=? AND tenant_id=?', [id, tenantId]);
  if (!Number(any.n) && priorPaid === null) return { id, changed: false, paid: Number(request.paid_amount) || 0 };
  const currency = String(request.currency || 'EGP').toUpperCase();
  const [[sum]] = await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments
      WHERE certificate_request_id=? AND tenant_id=? AND status='paid' AND deleted_at IS NULL AND UPPER(currency)=?`, [id, tenantId, currency]);
  const prior = priorPaid === null ? Number(request.prior) || 0 : Number(priorPaid);
  const paid = Math.round(((Number(sum.paid) || 0) + prior) * 100) / 100;
  const due = Number(request.price) > 0
    ? Number(request.price)
    : basePriceForCurrency(await certificatePricing(db, tenantId), request.type, currency, request.nationality);
  // Only the unpaid/paid pair is moved here: a certificate already on its way keeps its stage.
  // A payment taken back (voided) also takes back a certificate that is not yet printed and that the payments left no longer cover (15 Nov 2026): «تحت المراجعة»
  // or «في الجهة المسئولة» with nothing paid is a stage the desk cannot reach by hand. One already issued/printed («موجودة في الشركة»), shipped, at the branch or delivered keeps its stage
  // (the owner: «المسؤول يتحاسب»).
  const steppedBack = takeBackUnpaid && ['NOT_SENT', 'IN_PROGRESS'].includes(request.status) && due > 0 && paid < due;
  const movable = steppedBack || ['PENDING', 'PRICED', 'PAID'].includes(request.status);
  const status = !movable ? request.status : (certificateFeeCovered(paid, due) ? 'PAID' : (request.status === 'PENDING' && paid === 0 ? 'PENDING' : 'PRICED'));
  const changed = Math.abs(paid - (Number(request.paid_amount) || 0)) > 0.001 || Math.abs(prior - Number(request.prior_paid)) > 0.001 || status !== request.status;
  if (changed) await db.query('UPDATE certificate_requests SET paid_amount=?, prior_paid=?, status=? WHERE id=? AND tenant_id=?', [paid, prior, status, id, tenantId]);
  return { id, changed, paid, status };
}

/**
 * «مدفوع قبل السيستم» of one certificate, as setPriorPaid is a course's (lib/agreedPrice.js): not new money — no payment, no box, no journal. What is paid on the
 * certificate follows it, and the change is in the client's history. Run inside the caller's transaction.
 */
async function setCertificatePriorPaid(db, { tenantId, requestId, amount, actor = null }) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) throw Object.assign(new Error('المدفوع لازم يكون رقم'), { statusCode: 400 });
  const [[request]] = await db.query(
    `SELECT cr.id, cr.subscriber_id, cr.type, cr.currency, ${priorPaidOf(0)} AS prior FROM certificate_requests cr WHERE cr.id=? AND cr.tenant_id=? LIMIT 1 FOR UPDATE`, [requestId, tenantId]);
  if (!request) throw Object.assign(new Error('طلب الشهادة مش موجود'), { statusCode: 404 });
  const result = await syncCertificateRequest(db, tenantId, request.id, { takeBackUnpaid: true, priorPaid: value });
  if (request.subscriber_id && Number(request.prior) !== value) {
    await logClientEvent(db, {
      tenantId, subscriberId: request.subscriber_id, action: 'certificate_prior_paid', actor,
      label: `مدفوع قبل السيستم للشهادة ${request.type}: ${Number(request.prior).toLocaleString('en-US')} ← ${value.toLocaleString('en-US')} ${request.currency || 'EGP'}`,
    });
  }
  return result;
}

module.exports = { typeIsPriced, UNPRICED_TYPE_MESSAGE, CERT_ROUNDING_TOLERANCE, certificateFeeCovered, certificateFeeLeft, applyCertificatePayment, assertCertificateOrderStillOwed, certificateAsk, certificateNameOf, certificatePrice, certificatePricing, decideCertificatePrice, dokkiForeignPrice, freezeDokkiPrice, payCertificateOrder, setCertificatePriorPaid, setCertificatePrice, syncCertificateRequest };
