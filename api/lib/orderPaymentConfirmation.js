'use strict';
/**
 * Core logic for POST /api/admin/orders/:id/confirm-payment (PAY-02/PAY-06).
 *
 * Extracted out of api/routes/orders.js so it can be exercised with a mock
 * connection the same way applyRefundReversal() and ensureSubscriberForOrder()
 * already are — the route itself keeps the row-locking/404/409 checks (order
 * must be pending, a linked transfer must exist and not already be claimed)
 * since those decide the HTTP response shape; this function only does the
 * part that actually creates the payment.
 *
 * Must run inside an existing transaction on `conn`, after the caller has
 * already locked `order` (and `transfer`, if linking one) with FOR UPDATE and
 * called assertWritable(). Returns { paymentId }.
 */
const { uuidv4 } = require('./id');
const { stampPaymentNumber } = require('./receiptNumbers');
const { logPaymentAudit, postPaymentJournal } = require('./finance');
const { ensureSubscriberForOrder } = require('./subscriberProvisioning');
const { convertLeadOfPayment } = require('./leadState');
const { branchIdForBranch } = require('./branches');
const { grantCourseSelections } = require('./entitlements');
const { recordPaymentCompensation } = require('./paymentCompensation');
const { orderPlan, planAccess } = require('./orderPlan');
const { planEntryOf, settlePlanEntry, grantPlanEntryAccess, planEntryNote } = require('./planEntryPayment');
const { plansFollowPayment } = require('./planFollowsMoney');
const { payCertificateOrder } = require('./certificatePayments');
const { syncLeadDealValue } = require('./leadDealValue');
const { consultationSettings, settleConsultationForOrder } = require('./consultationRequests');
const { getTenantSetting } = require('./tenantSettings');
const { cairoToday } = require('./dates');
const { pickCollectionOfficer, subscriberMarket } = require('./collectionDistribution');
const { assertReferenceFree } = require('./transactionReference');
const { listedName } = require('./boxCatalog');

async function confirmOrderPayment({ order, transfer, linkedTransferId, tenantId, staffId, staffName, actorEmail }, conn) {
  const orderType = String(order.type || '').toLowerCase();
  const actor = actorEmail || 'admin';

  let sub = null;
  // The client the order names, first: the e-mail typed at checkout is contact detail, and money confirmed by it alone went to whoever held that address.
  if (order.customer_email) {
    sub = await ensureSubscriberForOrder(conn, {
      tenantId, subscriberId: order.subscriber_id || null, email: order.customer_email, name: order.customer_name, phone: order.customer_phone,
      fallbackBranch: 'ONLINE_EGYPT',
    });
  } else if (order.subscriber_id) {
    [[sub]] = await conn.query('SELECT id, tenant_id, lead_id, branch, branch_id, assigned_sales_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [order.subscriber_id, tenantId]);
  }
  if (['course', 'bundle'].includes(orderType) && !sub) {
    const error = new Error('Course and bundle orders require a tenant-owned subscriber');
    error.statusCode = 409;
    throw error;
  }

  // A client whose money is confirmed has somebody following them (9 Dec 2026 report, item 48): the collection desk's rule, as a payment recorded by
  // hand applies it. One who already has an officer keeps them; the desk's «hold new clients» setting is respected.
  if (sub?.id && ['course', 'bundle'].includes(orderType)) {
    const [[owner]] = await conn.query('SELECT assigned_cs_id, branch FROM subscribers WHERE id=? AND tenant_id=?', [sub.id, tenantId]);
    if (owner && !owner.assigned_cs_id) {
      const rep = await pickCollectionOfficer(conn, tenantId, {
        market: subscriberMarket({ latestCurrency: order.currency || 'EGP', branch: owner.branch }), branch: owner.branch, registeredBy: staffId || null,
      });
      if (rep?.id) await conn.query('UPDATE subscribers SET assigned_cs_id=?, assigned_cs_name=? WHERE id=? AND tenant_id=? AND assigned_cs_id IS NULL', [rep.id, rep.name, sub.id, tenantId]);
    }
  }

  // 3 Dec 2026, the owner: «اي دفعه اكبر من المتبقي خصوصا في مدفوعات قبل السيستم لازم نقبلها لانها مدفوعات غير موكدة» — a payment above what is left on the item is
  // confirmed: an order is not refused for being above it.
  // Saved under the list's own spelling of the box (lib/boxCatalog.js listedName).
  const paymentMethod = await listedName(conn, tenantId, transfer?.payment_method || order.payment_method || 'transfer', order.currency || 'EGP');
  const payId = `manual-${uuidv4()}`;
  // The payment and the order carry the same number: the desk lists a payment an order already covers once, by that number (routes/orders-page.js). The order
  // used to get the payment's id while the payment had the transfer's number, and «مدفوعات مؤكدة» showed the money twice (17 Nov 2026, staging).
  const paymentRef = transfer?.transaction_id || order.transaction_id || payId;
  await assertReferenceFree(conn, { tenantId, reference: transfer?.transaction_id || order.transaction_id });
  // An instalment pays towards its plan, not its own amount (lib/orderPlan.js).
  const plan = orderPlan(order.notes, order.amount);
  // The Cairo day it was confirmed, as a day (the desk's shape for payments.date): NOW()
  // is UTC, so a 01:30 confirmation on the 1st was filed in the month before.
  const paidDay = cairoToday();
  // One entry of the client's instalment plan: marked paid on the plan, as the receipt and the card do (lib/planEntryPayment.js).
  const planEntry = planEntryOf(order.notes);
  const settledEntry = planEntry && sub ? await settlePlanEntry(conn, {
    tenantId, planId: planEntry.planId, index: planEntry.index, subscriberId: sub.id,
    paymentId: payId, amount: order.amount, currency: order.currency || 'EGP', paidDay,
  }) : null;
  const payType = settledEntry?.payType || orderType.toUpperCase() || 'OTHER';
  // The item's instalment plans follow the money, as for a payment taken at the desk (lib/planFollowsMoney.js, QA item 24).
  const plansFollow = await plansFollowPayment(conn, {
    tenantId, subscriberId: sub?.id || null, paymentType: payType, settledEntry,
    courseId: orderType === 'course' ? order.item_id : null, bundleId: orderType === 'bundle' ? order.item_id : null,
  });
  await conn.query(
    `INSERT INTO payments
       (id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method,
        transaction_id, is_installment, course_expected, note, date, status, staff_id, staff_name,
        source, item_title, branch, branch_id, tenant_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'paid',?,?,?,?,?,?,?,NOW())`,
    [payId, sub?.id || null, orderType === 'course' ? order.item_id : null, orderType === 'bundle' ? order.item_id : null,
     order.amount, order.currency || 'EGP', payType, paymentMethod,
     paymentRef, plan.installment || settledEntry ? 1 : 0, settledEntry ? settledEntry.courseExpected : plan.expected,
     `${settledEntry ? `${planEntryNote(settledEntry, planEntry.index)} — ` : ''}تأكيد يدوي من لوحة الطلبات${transfer ? ' — مربوط بتحويل ' + transfer.id : ''}`,
     paidDay, staffId || null, staffName || actor,
     'manual_admin_confirm', order.item_title, sub?.branch || 'ONLINE_EGYPT', sub?.branch_id || branchIdForBranch(sub?.branch || 'ONLINE_EGYPT'),
     tenantId]
  );
  await stampPaymentNumber(conn, { tenantId, paymentId: payId, amount: order.amount });
  await plansFollow({ id: payId, amount: Number(order.amount) || 0, currency: order.currency || 'EGP', day: paidDay });
  const journalId = await postPaymentJournal({
    paymentId: payId, amount: order.amount, currency: order.currency || 'EGP',
    payType, date: paidDay, actor, tenantId,
    branch: sub?.branch || 'ONLINE_EGYPT',
    branchId: sub?.branch_id || branchIdForBranch(sub?.branch || 'ONLINE_EGYPT'),
  }, conn);
  if (!journalId) throw new Error('Manual payment journal posting failed');
  await logPaymentAudit(
    payId, 'create', null, 'paid', order.amount, sub?.id || null,
    actor, tenantId, conn, true,
  );
  await recordPaymentCompensation({
    paymentId: payId,
    tenantId,
    commissionStaffId: sub?.assigned_sales_id || staffId || null,
    actor: staffId || actor,
  }, conn);

  if (settledEntry) {
    await grantPlanEntryAccess(conn, {
      tenantId, settled: settledEntry, subscriberId: sub.id, paymentId: payId,
      amount: order.amount, currency: order.currency || 'EGP', source: 'manual_order_payment', actor,
    });
  } else if (sub?.id && (orderType === 'course' || orderType === 'bundle') && order.item_id) {
    const access = await planAccess(conn, {
      plan, tenantId, subscriberId: sub.id, paymentId: payId, amount: order.amount, currency: order.currency || 'EGP',
      courseId: orderType === 'course' ? order.item_id : null, bundleId: orderType === 'bundle' ? order.item_id : null,
    });
    await grantCourseSelections({
      tenantId,
      subscriberId: sub.id,
      selections: [{ courseId: orderType === 'bundle' ? `bundle:${order.item_id}` : order.item_id, ...access }],
      branchId: sub.branch_id || branchIdForBranch(sub.branch || 'ONLINE_EGYPT'),
      source: 'manual_order_payment',
      actor,
    }, conn);
  } else if (sub?.id && orderType === 'certificate') {
    await payCertificateOrder(conn, {
      tenantId, requestId: order.item_id, subscriberId: sub.id, paymentId: payId, amount: order.amount, currency: order.currency || 'EGP', date: paidDay,
    });
  } else if (orderType === 'consultation') {
    // Settled as the receipt and the card settle it: it stayed unpaid on its screen. A payment link's order carries the consultation's own id.
    const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
    if (order.item_id && order.item_id !== 'consultation') {
      await conn.query('UPDATE consultations SET order_id=COALESCE(order_id, ?) WHERE id=? AND tenant_id=?', [order.id, order.item_id, tenantId]);
    }
    await settleConsultationForOrder(conn, { tenantId, order, subscriberId: sub?.id || null, autoConfirm: consultationSettings(content).autoConfirm });
  }

  await conn.query(
    `UPDATE orders SET status='paid', subscriber_id=COALESCE(subscriber_id, ?),
        course_id=CASE WHEN ?='course' THEN COALESCE(course_id,item_id) ELSE course_id END,
        bundle_id=CASE WHEN ?='bundle' THEN COALESCE(bundle_id,item_id) ELSE bundle_id END,
        transaction_id=?, paid_at=NOW(), linked_transfer_id=?
      WHERE id=? AND tenant_id=?`,
    [sub?.id || null, orderType, orderType, paymentRef, linkedTransferId || null, order.id, tenantId]
  );

  if (sub?.lead_id) {
    await convertLeadOfPayment({
      tenantId, leadId: sub.lead_id, db: conn,
      actor: actorEmail || staffName || 'admin',
      reason: 'Lead converted after manual order confirmation', metadata: { orderId: order.id, subscriberId: sub.id },
    });
  }

  if (sub?.id) await syncLeadDealValue(conn, sub.id, tenantId);
  return { paymentId: payId };
}

module.exports = { confirmOrderPayment };
