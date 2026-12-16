'use strict';
const { optionalStep } = require('./optionalStep');
// A Paymob payment that went through becomes a paid order: the payment row,
// the entitlement, the journal, the receipt — once, however many times Paymob
// calls. Reached from the callback and the webhook in routes/public-orders.js.
const logger = require('./logger').child({ module: 'public-orders-route' });
const { stampPaymentNumber } = require('./receiptNumbers');
const crypto = require('crypto');
const { pool } = require('./db');
const { queuePaymentReceipt } = require('./paymentReceipt');
const { branchIdForBranch } = require('./branches');
const { grantCourseEntitlement } = require('./entitlements');
const { toDialable } = require('./phoneNumber');
const { awardPointsForPayment } = require('./loyalty');
const { DEFAULT_TENANT_ID } = require('./tenantScope');
const { postPaymentJournal, logPaymentAudit, toEgp } = require('./finance');
const { assertWritable } = require('./periodLock');
const { convertLeadOfPayment } = require('./leadState');
const { findLeadByContact } = require('./leadMatching');
const { syncLeadDealValue } = require('./leadDealValue');
const { enqueueFinanceEvent } = require('./financeOutbox');
const { ensureSubscriberForOrder } = require('./subscriberProvisioning');
const { createNotification } = require('./notification');
const { cairoToday } = require('./dates');
const { getTenantSetting } = require('./tenantSettings');
const { consultationSettings, settleConsultationForOrder } = require('./consultationRequests');
const { normalizePaymentBranch, normalizedOrderType } = require('./orderFields');
const { orderPlan, planAccess } = require('./orderPlan');
const { planEntryOf, settlePlanEntry, grantPlanEntryAccess, planEntryNote } = require('./planEntryPayment');
const { plansFollowPayment } = require('./planFollowsMoney');
const { paymobCharge, chargeStillMatches } = require('./paymobGateway');
const { isPoundsOnly } = require('./branchCurrency');
const { payCertificateOrder } = require('./certificatePayments');
const { trackPurchase } = require('./metaCapi');
const { holdCapturedMoney } = require('./paymobReview');

// ── Paymob: shared helper — finalises an order after verified payment ─────────
// In-flight guard, so two concurrent webhooks for one order cannot both enter
// the transaction below.
//
// The Set alone could not do this job. It lives in one Node process, and the API
// is deployed behind a process manager — a second worker (or a second instance)
// has its own empty Set and walks straight past it. The database is the only
// thing all workers share, so the real guard is a named lock there, exactly as
// the public lead routes already do it. The Set stays in front of it as a free
// same-process short-circuit that avoids taking a connection at all.
//
// Costs one extra pooled connection for the duration, because GET_LOCK is held
// by the session that took it and the work below opens its own. Paymob webhook
// volume is low; correctness here is worth one connection.
const _paymobProcessingOrders = new Set();

// What the payment row and its journal entry say was bought — the same
// vocabulary as a transfer the desk approves (routes/payment-proofs.js). Every
// card payment used to be booked as COURSE: a consultation paid online was
// course revenue (4100, not 4200), counted towards course balances, booking
// bonuses and commissions, and missing from the consultations' figures.
const PAYMOB_PAYMENT_TYPES = new Set(['COURSE', 'BUNDLE', 'CONSULTATION', 'CERTIFICATE']);
function paymobPaymentType(orderType) {
  const key = String(orderType || '').trim().toUpperCase();
  return PAYMOB_PAYMENT_TYPES.has(key) ? key : 'OTHER';
}

/**
 * @param {string} tenantId  the institute whose Paymob secret verified the
 *   callback. Only its own orders are credited: the order is looked up by id,
 *   and an institute with a Paymob account of its own could otherwise sign a
 *   «paid» callback for another institute's order and have it credited.
 */
async function finalisePaymobOrder(merchantOrderId, transactionId, capture = null, tenantId = DEFAULT_TENANT_ID) {
  // Race condition guard: if already being processed by another concurrent webhook, skip
  if (_paymobProcessingOrders.has(merchantOrderId)) {
    logger.warn(`[paymob] Order ${merchantOrderId} already in-flight — skipping duplicate webhook`);
    // Not «already processed»: the first call is still crediting it and may yet fail. Told as paid (F2, 25 Nov 2026), the caller showed a success for money not booked.
    return { found: true, inFlight: true };
  }
  _paymobProcessingOrders.add(merchantOrderId);
  // Hashed because a merchant order id is caller-shaped and GET_LOCK names are
  // capped at 64 characters.
  const lockName = `paymob:${crypto.createHash('sha256').update(String(merchantOrderId)).digest('hex').slice(0, 40)}`;
  let lockConn;
  try {
    lockConn = await pool.getConnection();
    const [[lock]] = await lockConn.query('SELECT GET_LOCK(?,10) AS acquired', [lockName]);
    if (Number(lock?.acquired) !== 1) {
      // Another worker holds it, which means another worker is finalising this
      // same order. Reporting it as already processed is what the caller does
      // with a genuine duplicate, and Paymob retries regardless.
      logger.warn(`[paymob] Order ${merchantOrderId} locked by another worker — skipping duplicate webhook`);
      return { found: true, inFlight: true };
    }
    try {
      return await _finalisePaymobOrderInner(merchantOrderId, transactionId, capture, tenantId);
    } finally {
      await lockConn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
    }
  } finally {
    if (lockConn) lockConn.release();
    _paymobProcessingOrders.delete(merchantOrderId);
  }
}

async function _finalisePaymobOrderInner(merchantOrderId, transactionId, capture = null, verifiedTenantId = DEFAULT_TENANT_ID) {
  const [[order]] = await pool.query(
    `SELECT id, type, item_id, item_title, amount, currency, charge_amount, charge_currency, charge_fx_rate, payment_method, customer_name,
     customer_email, customer_phone, status, transaction_id, coupon_code, subscriber_id,
     course_id, bundle_id, notes, staff_id, staff_name, tenant_id, branch_id, created_at, paid_at
     FROM orders WHERE id = ? AND COALESCE(tenant_id, ?) = ? LIMIT 1`,
    [merchantOrderId, DEFAULT_TENANT_ID, verifiedTenantId || DEFAULT_TENANT_ID]);
  if (!order) { logger.warn(`[paymob] Order not found for this tenant: ${merchantOrderId}`); return { found: false }; }
  const tenantId = order.tenant_id || DEFAULT_TENANT_ID;
  const orderType = normalizedOrderType(order.type);
  const status = String(order.status || '').toLowerCase();
  // Money the card took that cannot pay this order: held on the ledger for the accounts, never a log line only (QA 22).
  const hold = reason => holdCapturedMoney({ tenantId, order, transactionId, capture, reason });

  // Additional idempotency check: if transactionId already in payments table, skip
  if (transactionId) {
    const [[existingPay]] = await pool.query(
      `SELECT id FROM payments WHERE transaction_id=? AND tenant_id=? LIMIT 1`,
      [transactionId, tenantId]
    );
    if (existingPay) {
      logger.info(`[paymob] transactionId ${transactionId} already recorded — skipping`);
      return { found: true, alreadyProcessed: true };
    }
  }
  if (status === 'paid') {
    // The same payment told again is a duplicate; another transaction on a paid order is a second charge of the card.
    if (!transactionId || String(order.transaction_id || '') === String(transactionId)) return { found: true, alreadyProcessed: true };
    await hold('الطلب كان مدفوع قبل كده بمعاملة تانية — الكارت اتخصم مرتين');
    return { found: true, alreadyProcessed: true, heldForReview: true };
  }
  if (['cancelled', 'canceled', 'failed', 'refunded'].includes(status)) {
    await hold(`الطلب حالته «${order.status}» — مينفعش يتسجل مدفوع من غير مراجعة`);
    return { found: true, orderClosed: true, heldForReview: true };
  }

  // What Paymob says it captured has to be what the order asked for. The
  // gateway signs amount_cents, so this is not about a forged payload — it is
  // about the order and the intention drifting apart between reservation and
  // capture, and about a partial capture being booked as a full one.
  // A foreign-currency order was charged in EGP (paymobCharge); that is what
  // Paymob captured, so that is what the capture is checked against.
  // A fixed EGP charge that no longer matches the order (its amount changed
  // after the charge was fixed) is not proof of payment for the order as it
  // stands: what was captured paid the old figure.
  // A pounds order's figure is fixed at a rate of 1 (paymobCharge), so the same check holds for it.
  if (Number(order.charge_amount) > 0 && order.charge_currency && !chargeStillMatches(order)) {
    logger.error('[paymob] the order changed after its EGP charge was fixed — not crediting', {
      merchantOrderId, transactionId, orderAmount: order.amount, orderCurrency: order.currency,
      chargeAmount: order.charge_amount, chargeFxRate: order.charge_fx_rate,
    });
    await hold(`مبلغ الطلب اتغيّر بعد ما صفحة الدفع اتفتحت (الطلب ${order.amount} ${order.currency || 'EGP'})`);
    return { found: true, amountMismatch: true, heldForReview: true };
  }
  const charged = Number(order.charge_amount) > 0 && order.charge_currency
    ? { amount: order.charge_amount, currency: order.charge_currency }
    : { amount: order.amount, currency: order.currency };
  if (capture && Number.isFinite(capture.amountCents)) {
    const expectedCents = Math.round(Number(charged.amount || 0) * 100);
    if (expectedCents > 0 && capture.amountCents !== expectedCents) {
      logger.error('[paymob] captured amount does not match the order — not crediting', {
        merchantOrderId, transactionId,
        capturedCents: capture.amountCents, expectedCents,
        capturedCurrency: capture.currency || null, orderCurrency: charged.currency || null,
      });
      await hold(`المبلغ اللي اتخصم مش مبلغ الطلب (الطلب ${charged.amount} ${charged.currency || 'EGP'})`);
      return { found: true, amountMismatch: true, heldForReview: true };
    }
    if (capture.currency && charged.currency
        && String(capture.currency).toUpperCase() !== String(charged.currency).toUpperCase()) {
      logger.error('[paymob] captured currency does not match the order — not crediting', {
        merchantOrderId, transactionId,
        capturedCurrency: capture.currency, orderCurrency: charged.currency,
      });
      await hold(`عملة الدفع ${capture.currency} مش عملة الطلب ${charged.currency}`);
      return { found: true, currencyMismatch: true, heldForReview: true };
    }
  }

  const extra = (() => { try { return JSON.parse(order.notes || '{}'); } catch { return {}; } })();

  const payId = `paymob-${merchantOrderId}`;
  const paymentType = paymobPaymentType(order.type);
  let payCourseId = orderType === 'course' ? (order.item_id || null) : null;
  let payBundleId = orderType === 'bundle' ? (order.item_id || null) : null;
  // An instalment pays towards its plan, not its own amount (lib/orderPlan.js).
  const plan = orderPlan(extra, order.amount);
  // One scheduled entry of an installment plan, paid from the client's dashboard
  // (lib/planEntryPayment.js): it marks that entry paid and opens what the plan
  // now covers — never the whole course for a 2nd instalment.
  const planEntry = planEntryOf(extra);
  let settledEntry = null;
  // Money the card already took that a person has to look at: recorded all the same, and told to the accounts after the commit.
  let review = null;

  // ── Atomic transaction: ensure subscriber + mark order paid + enroll + record payment ──
  const conn = await pool.getConnection();
  let sub;
  try {
    await conn.beginTransaction();
    // The Cairo day it was paid, written as a day on the payment and its entry
    // (the desk's shape for payments.date). The row took NOW(), a UTC instant,
    // so a card paid at 01:30 on the 1st counted in the month before.
    const paidDay = cairoToday();
    await assertWritable(paidDay, conn, tenantId);

    // Registration alone never creates a subscribers row (only users + leads —
    // see auth.js), so a customer paying for the first time has no subscriber
    // yet. Without this, enrollment below was silently skipped whenever `sub`
    // was falsy — the payment succeeded but the customer never got the course
    // (LMS-01). ensureSubscriberForOrder creates one, linked to a matching
    // lead when found, exactly like the manual-transfer-proof path already did.
    // By the client the order names when it has no email: a customer who signs
    // in with a number has none, and the capture — the money already taken —
    // failed here with nothing enrolled.
    sub = await ensureSubscriberForOrder(conn, {
      tenantId,
      subscriberId: order.subscriber_id || null,
      email: order.customer_email,
      name: order.customer_name,
      phone: order.customer_phone,
      fallbackBranch: normalizePaymentBranch(extra?.branch) || 'ONLINE_EGYPT',
    });
    // The lead's branch is a hint; a failed read leaves it out — unless it ended the transaction (lib/optionalStep.js; 7 Dec 2026 review, B4).
    const [[leadBranchRow]] = await optionalStep(conn.query(
      'SELECT l.branch FROM leads l JOIN subscribers s ON s.lead_id = l.id WHERE s.id = ? AND (l.tenant_id = ? OR l.tenant_id IS NULL) LIMIT 1',
      [sub.id, tenantId]
    ), [[null]]);
    const paymentBranch = normalizePaymentBranch(sub?.branch)
      || normalizePaymentBranch(leadBranchRow?.branch)
      || normalizePaymentBranch(extra?.branch)
      || 'ONLINE_EGYPT';

    if (isPoundsOnly(sub?.branch) && String(order.currency || 'EGP').toUpperCase() !== 'EGP') review = `عميل الدقي دفع بالكارت بـ${order.currency} — الدقي بالجنيه بس`;
    // 1. Mark order paid
    await conn.query(
      "UPDATE orders SET status='paid', transaction_id=?, subscriber_id=COALESCE(subscriber_id,?), paid_at=COALESCE(paid_at,NOW()) WHERE id=? AND tenant_id=?",
      [transactionId, sub?.id || null, merchantOrderId, tenantId]);

    if (planEntry) {
      settledEntry = await settlePlanEntry(conn, {
        tenantId, planId: planEntry.planId, index: planEntry.index, subscriberId: sub.id,
        paymentId: payId, amount: order.amount, currency: order.currency || 'EGP', paidDay,
      });
      payCourseId = settledEntry.plan.course_id || null;
      payBundleId = settledEntry.plan.bundle_id || null;
      if (settledEntry.closed) review = 'قسط اتدفع بالكارت بعد ما الكورس اتشال أو اتنقل وخطته اتقفلت';
    }

    // 2. Auto-enroll subscriber for course or bundle payments
    if (!planEntry && (orderType === 'course' || orderType === 'bundle') && sub) {
      // SECURITY: always fetch bundle courses from DB — never trust client-supplied bundleCourseIds
      let courseIds;
      if (orderType === 'bundle') {
        const [bundleRows] = await conn.query(
          `SELECT bc.course_id FROM bundle_courses bc
           JOIN bundles b ON b.id=bc.bundle_id AND b.tenant_id=bc.tenant_id
           JOIN courses c ON c.id=bc.course_id AND c.tenant_id=bc.tenant_id AND c.deleted_at IS NULL
           WHERE bc.tenant_id=? AND bc.bundle_id=?`,
          [tenantId, order.item_id]
        );
        courseIds = bundleRows.map(row => row.course_id);
        if (!courseIds.length) throw new Error('Paid bundle has no tenant-owned courses');
      } else {
        const [[course]] = await conn.query('SELECT id FROM courses WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [order.item_id, tenantId]);
        if (!course) throw new Error('Paid course does not belong to tenant');
        courseIds = [order.item_id];
      }
      // Through the entitlement authority, like every other grant.
      //
      // This used to be its own INSERT. It wrote access_type='full' whatever
      // had been paid, recorded no entitlement_source, no granted_by, no
      // expiry and no entitlement_events row — and its ON DUPLICATE KEY UPDATE
      // set access_type='full' unconditionally, so it would raise a
      // deliberately limited grant to full, which is the one move
      // grantCourseEntitlement is written to refuse.
      //
      // 1,533 enrolments in the table record no reason for existing; this was
      // the last writer that could still add to them.
      const access = await planAccess(conn, {
        plan, tenantId, subscriberId: sub.id, paymentId: payId, amount: order.amount, currency: order.currency || 'EGP',
        courseId: payCourseId, bundleId: payBundleId,
      });
      for (const cid of courseIds) {
        await grantCourseEntitlement({
          tenantId: sub.tenant_id || tenantId,
          subscriberId: sub.id,
          courseId: cid,
          ...access,
          bundleId: orderType === 'bundle' ? order.item_id : null,
          branchId: sub.branch_id || branchIdForBranch(sub.branch),
          source: 'paymob_order',
          actor: order.customer_email || 'paymob',
        }, conn);
      }
      logger.info(`[paymob] Enrolled ${order.customer_email} in ${courseIds.join(',')} (order ${merchantOrderId})`);
    }

    // 3. The consultation this order pays for.
    //
    // It looked for extra.consultationData, which the checkout has never
    // written, so a consultation paid by card recorded nothing. The checkout
    // opens the consultation against the order now; this settles it, and opens
    // one from the order's details for an order placed before that.
    if (String(order.type || '').toUpperCase() === 'CONSULTATION') {
      const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
      await settleConsultationForOrder(conn, {
        tenantId, order, subscriberId: sub?.id || null,
        autoConfirm: consultationSettings(content).autoConfirm,
      });
    }

    // 4. Record in payments table.
    //
    // This INSERT is deliberately plain — do NOT add ON DUPLICATE KEY UPDATE.
    // It is the last line of defence against a double webhook, and it works by
    // failing: `payId` is derived from the order id, so a second run raises a
    // duplicate on the primary key (and on uq idx_payments_txn), the catch below
    // rolls the whole transaction back, and nothing is booked twice.
    //
    // The two checks above this transaction — order already 'paid', transaction
    // id already recorded — are reads outside it, so two webhooks arriving
    // together can both pass them. Only this constraint stops the pair, and it
    // has to stop the *journal* posting further down, not just this row:
    // swallowing the duplicate here would let postPaymentJournal run a second
    // time and book the same revenue twice.
    // The item's instalment plans follow the money, as for a payment taken at the desk (lib/planFollowsMoney.js, QA item 24).
    const plansFollow = await plansFollowPayment(conn, {
      tenantId, subscriberId: sub?.id || null, courseId: payCourseId, bundleId: payBundleId,
      paymentType: settledEntry ? settledEntry.payType : paymentType, settledEntry,
    });
    await conn.query(
      `INSERT INTO payments
         (id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method,
          transaction_id, is_installment, course_expected, branch, branch_id, tenant_id, note, source, date, status, item_title, created_at)
       VALUES (?,?,?,?,?,?,?,'online_paymob',?,?,?,?,?,?,?,'paymob',?,'paid',?,NOW())`,
      [
        payId,
        sub?.id || null,
        payCourseId,
        payBundleId,
        order.amount,
        order.currency || 'EGP',
        settledEntry ? settledEntry.payType : paymentType,
        transactionId || null,
        plan.installment || settledEntry ? 1 : 0,
        // course_expected: the agreed price for a plan entry, the plan's total for
        // a first instalment, else the order's amount
        settledEntry ? settledEntry.courseExpected : plan.expected,
        paymentBranch,
        branchIdForBranch(paymentBranch),
        tenantId,
        `${settledEntry ? planEntryNote(settledEntry, planEntry.index) + ' — ' : ''}دفع إلكتروني Paymob — طلب ${merchantOrderId}${transactionId ? ' | معاملة ' + transactionId : ''}`,
        paidDay,
        // What it paid for, as the desk records it: a consultation paid by card had no title, and the client's extras ran every one of them together (QA 30).
        String(order.item_title || '').trim().slice(0, 255) || null,
      ]
    );
    await stampPaymentNumber(conn, { tenantId, paymentId: payId, amount: order.amount });
    await plansFollow({ id: payId, amount: Number(order.amount) || 0, currency: order.currency || 'EGP', day: paidDay });
    if (paymentType === 'CERTIFICATE' && sub?.id) {
      const tied = await payCertificateOrder(conn, {
        tenantId, requestId: order.item_id, subscriberId: sub.id, paymentId: payId, amount: order.amount, currency: order.currency || 'EGP', date: paidDay, captured: true,
      });
      if (!tied) review = 'شهادة اتدفعت بالكارت والطلب بتاعها ماقبلش الفلوس (مدفوع بالكامل أو مش موجود أو بعملة تانية)';
    }
    if (settledEntry) {
      await grantPlanEntryAccess(conn, {
        tenantId, settled: settledEntry, subscriberId: sub.id, paymentId: payId,
        amount: order.amount, currency: order.currency || 'EGP',
        source: 'paymob_order', actor: order.customer_email || 'paymob',
      });
    }
    const journalId = await postPaymentJournal({
      paymentId: payId,
      amount: order.amount,
      currency: order.currency || 'EGP',
      payType: settledEntry ? settledEntry.payType : paymentType,
      date: paidDay,
      actor: 'paymob',
      tenantId,
      // Charged in pounds for a riyal or dollar price: the pounds taken are the money (and the Paymob box's, lib/boxBalances.js).
      chargedEgp: Number(order.charge_amount) > 0 && String(order.charge_currency || '').toUpperCase() === 'EGP' ? Number(order.charge_amount) : null,
    }, conn);
    if (!journalId) throw new Error('Paymob payment journal posting failed');
    // A card payment leaves the same trail as one entered by hand. This path
    // wrote none, so the only online payment the institute has ever taken had
    // no audit row against it — the actor is the provider rather than a person,
    // which is exactly the case an audit trail exists to record.
    await logPaymentAudit(payId, 'create', null, 'paid', order.amount, sub?.id || null,
      'paymob', tenantId, conn, true);

    // 5. Close the linked lead in the CRM pipeline — atomically with the payment,
    // through the central transition service so the timeline stays consistent.
    // force:true because a confirmed provider payment is ground truth: a tenant's
    // custom pipeline must not be able to veto it. This used to run after commit
    // in a fire-and-forget setImmediate whose 409 from validateTransition was
    // swallowed, leaving paying customers sitting in the pipeline as open leads —
    // sales kept chasing them, conversion rate read low, and staff KPIs
    // undercounted their own wins.
    if (sub?.lead_id) {
      await convertLeadOfPayment({
        tenantId,
        leadId: sub.lead_id,
        actor: 'paymob-callback',
        reason: 'تحوّل لمشترك بعد دفعة إلكترونية مؤكدة',
        metadata: { paymentId: payId, subscriberId: sub.id, orderId: merchantOrderId },
        db: conn,
        force: true,
      });
    }

    // Enqueued inside the transaction, so the job is as durable as the payment
    // that owes it: roll back and it disappears with the payment, commit and it
    // is guaranteed to run. This used to be a setImmediate after the commit
    // whose catch only logged — a deadlock or a restart there lost the sales
    // rep's commission with nothing to retry it and no record that it was owed.
    if (sub?.id && Number(order.amount) > 0) {
      await enqueueFinanceEvent({
        tenantId,
        eventType: 'record_commission',
        refType: 'payment',
        refId: payId,
        payload: {
          paymentId: payId,
          subscriberId: sub.id,
          amount: Number(order.amount),
          branchId: order.branch_id || null,
        },
      }, conn);
    }

    await conn.commit();
    awardPointsForPayment({
      id: payId,
      subscriberId: sub?.id || null,
      amount: order.amount,
      currency: order.currency || 'EGP',
      tenantId,
      createdBy: 'paymob',
    }).catch(error => logger.warn('[paymob] loyalty award failed', { paymentId: payId, error: error.message }));
    logger.info(`[paymob] Transaction committed: order ${merchantOrderId}, payment ${payId}`);
  } catch (e) {
    await conn.rollback();
    logger.error('[paymob] finalisePaymobOrder transaction rolled back:', e.message);
    throw e;
  } finally {
    conn.release();
  }

  // Post-commit side effects (non-critical, do not block the response).
  //
  // The ad's Purchase, under «purchase-<order>» — the id /success fires the
  // browser's copy with — and with the click the visitor came from, kept on the
  // order at checkout (lib/metaCapi.js). Not awaited: Paymob is answered either way.
  void trackPurchase({ tenantId, order, adContext: extra?.adContext });
  // Commission is NOT here any more: it is queued inside the transaction above
  // and run by the finance outbox worker, so a failure retries instead of being
  // lost to a warning line. See lib/commissionCalc.js.
  // In-app notification so the dashboard bell surfaces online revenue to the
  // accountant/admin. The WhatsApp ping below only reaches one env-configured
  // number and is silently skipped when ADMIN_WHATSAPP_PHONE is unset, so it was
  // possible for an online payment to land with nobody being told at all.
  createNotification(
    'payment',
    '💳 دفعة أونلاين جديدة',
    `${order.customer_name || order.customer_email || 'عميل'} — ${order.amount} ${order.currency || 'EGP'}`,
    {
      paymentId: payId,
      orderId: merchantOrderId,
      subscriberId: sub?.id || null,
      amount: order.amount,
      currency: order.currency || 'EGP',
      link: '/dashboard?tab=payments',
    },
    tenantId,
  ).catch(() => {});

  if (review) {
    createNotification('payment', '⚠️ دفعة كارت محتاجة مراجعة الحسابات', `${review} — ${order.customer_name || 'عميل'} — ${order.amount} ${order.currency || 'EGP'}`,
      { paymentId: payId, orderId: merchantOrderId, subscriberId: sub?.id || null, link: '/dashboard?tab=payments' }, tenantId)
      .catch(error => logger.warn('[paymob] review notification failed', { paymentId: payId, error: error.message }));
  }

  // Notify admin on new Paymob payment
  const adminPhone = process.env.ADMIN_WHATSAPP_PHONE;
  if (adminPhone) {
    const msg = `💳 دفعة أونلاين جديدة!\nالعميل: ${order.customer_name || order.customer_email || '—'}\nالمبلغ: ${order.amount} ${order.currency || 'EGP'}\nالطلب: ${merchantOrderId}`;
    // Queued under the order's key: Paymob calls back more than once for one
    // payment, and the alert is not something the callback should wait on.
    const recipient = toDialable(adminPhone);
    if (recipient) {
      require('./outbox').enqueue({
        channel: 'whatsapp', recipient, tenantId, refType: 'paymob_order', refId: String(merchantOrderId),
        dedupeKey: `paymob-admin-alert:${merchantOrderId}`, payload: { message: msg, category: 'staff_alert' },
      }).catch(error => logger.warn('admin WhatsApp alert not queued', error.message));
    }
  }
  // Auto-update lead deal_value and convert lead on successful payment
  if (sub?.id && order.amount > 0) {
    syncLeadDealValue(pool, sub.id, tenantId);
    // Fallback only: when the subscriber carries no lead_id, try to discover an
    // unlinked lead by phone/email. The linked case is already converted inside
    // the payment transaction above, so this no longer runs for it.
    if (!sub.lead_id) setImmediate(async () => {
      try {
        const [[subRow]] = await pool.query('SELECT lead_id, phone, email, tenant_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [sub.id, tenantId]);
        if (!subRow) return;
        const subTenantId = subRow.tenant_id || tenantId || DEFAULT_TENANT_ID;
        let leadId = subRow.lead_id;
        if (!leadId && (subRow.phone || subRow.email)) {
          // The lead this finds is marked converted below, so a loose match
          // closes a stranger's lead on someone else's payment. See
          // lib/leadMatching.js for what the previous tail match could return.
          const found = await findLeadByContact(pool, {
            tenantId: subTenantId, phone: subRow.phone, email: subRow.email,
          });
          leadId = found?.id || null;
        }
        if (leadId) {
          await convertLeadOfPayment({
            tenantId: subTenantId, leadId, actor: 'paymob-callback',
            reason: 'Lead converted after confirmed provider payment', metadata: { subscriberId: sub.id },
          });
          logger.info(`[paymob] Lead ${leadId} auto-converted after payment`);
        }
      } catch (e) { logger.warn('[paymob] lead auto-convert error:', e.message); }
    });
  }

  // The receipt, the same one every paid payment gets (lib/paymentReceipt.js).
  queuePaymentReceipt(tenantId, payId);

  return { found: true, alreadyProcessed: false };
}
/** Remember which Paymob order a checkout attempt opened for our order. */
async function linkPaymobOrder({ tenantId, orderId, paymobOrderId }, db = pool) {
  if (!paymobOrderId) return;
  await db.query(
    'INSERT IGNORE INTO paymob_order_links (tenant_id, paymob_order_id, order_id) VALUES (?,?,?)',
    [tenantId || DEFAULT_TENANT_ID, String(paymobOrderId).slice(0, 64), orderId]
  );
}

/**
 * The order a verified callback pays for. The signed Paymob order id decides
 * when a checkout recorded it; the unsigned merchant_order_id is believed only
 * for an order that never recorded one (opened before the links existed).
 * Returns null when the two disagree — a signed payment replayed with another
 * order's id.
 */
async function resolvePaymobMerchantOrder({ merchantOrderId, signedOrderId, tenantId }, db = pool) {
  const tenant = tenantId || DEFAULT_TENANT_ID;
  if (signedOrderId) {
    const [[link]] = await db.query(
      'SELECT order_id FROM paymob_order_links WHERE tenant_id=? AND paymob_order_id=? LIMIT 1',
      [tenant, String(signedOrderId).slice(0, 64)]
    );
    if (link) {
      if (merchantOrderId && String(merchantOrderId) !== String(link.order_id)) {
        logger.error('[paymob] callback names another order than the one its signed Paymob order was opened for', {
          merchantOrderId, signedOrderId, linkedOrderId: link.order_id,
        });
        return null;
      }
      return link.order_id;
    }
  }
  if (!merchantOrderId) return null;
  const [[linked]] = await db.query(
    'SELECT paymob_order_id FROM paymob_order_links WHERE tenant_id=? AND order_id=? LIMIT 1',
    [tenant, merchantOrderId]
  );
  if (linked) {
    logger.error('[paymob] signed Paymob order is not one opened for this order — not crediting', { merchantOrderId, signedOrderId });
    return null;
  }
  return merchantOrderId;
}

module.exports = { finalisePaymobOrder, linkPaymobOrder, paymobPaymentType, resolvePaymobMerchantOrder };
