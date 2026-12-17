'use strict';
const { isCollectionJob } = require('../constants/permissions');
const logger = require('../lib/logger');
const express = require('express');
const { mustLinkTransfer, mayConfirm, CONFIRM_ROLE_REQUIRED, TRANSFER_REQUIRED } = require('../lib/paymentApprovalPolicy');
const { refuseBranchManagers } = require('../lib/branchBooks');
const { UNFINISHED_CHECKOUT_SQL } = require('../lib/waitingReview');
const { closeWhatHangsOnOrders } = require('../lib/orderClosure');
const router = express.Router();
const { uuidv4 } = require('../lib/id');

const { pool } = require('../lib/db');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { parseLimit } = require('../lib/helpers');
const { logFinancialAudit, logPaymentAudit } = require('../lib/finance');
const { classifyPaymentProof, paymentProofReviewStep } = require('../lib/paymentProofReview');
const { getTenantSetting } = require('../lib/tenantSettings');
const { hasReason, notifyPaymentRejected, reasonOf, REASON_REQUIRED } = require('../lib/paymentRejection');
const { notifyPaymentOutcome } = require('../lib/paymentNotices');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission, holdsOwnerPowers } = require('../middleware/auth');
const { safeIsoString, cairoToday, dateOnlyInTimeZone } = require('../lib/dates');
const { resolvePaymentExecutors } = require('../lib/paymentExecutor');
const { assertWritable } = require('../lib/periodLock');
const { confirmOrderPayment } = require('../lib/orderPaymentConfirmation');
const { linkTransfer, planTransferCover } = require('../lib/incomingTransfers');
const { trackPaidOrder } = require('../lib/metaCapi');
const { queuePaymentReceipt } = require('../lib/paymentReceipt');
const { financialRecordMatches, financialScopeClause, resolveFinancialScope } = require('../lib/financialScope');
const { normalizeJourneyState } = require('../lib/journeyStates');
const { cleanReference } = require('../lib/transactionReference');

// The rule financialScopeClause holds, which this file had its own copy of.
//
// One behavioural difference, and it is the direction of failure: this returned
// the query unchanged for a scope it did not recognise, which opens the table.
// The shared clause answers ' AND 1=0' — no rows rather than every row, which
// is what a scope nobody has taught it about has to mean.
function appendScope(sql, params, scope, recordAlias, subscriberAlias = 's') {
  const { sql: clause, params: scopeParams } =
    financialScopeClause(scope, { branchColumn: `${recordAlias}.branch_id`, subscriberAlias });
  return [`${sql}${clause}`, [...params, ...scopeParams]];
}

// GET /api/admin/orders
router.get('/api/admin/orders', requireAuth, requireAdminOrStaff, requirePermission('view_orders'), async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit, 500, 2000);
    const scope = resolveFinancialScope(req, {
      requestedBranch: req.query.branch || null,
      allowAssigned: true,
    });
    // An order the client opened and paid nothing on (a declined card, a page closed) is not on the desk (lib/waitingReview.js, 17 Dec 2026).
    let orderWhere = `o.tenant_id=? AND o.deleted_at IS NULL AND NOT ${UNFINISHED_CHECKOUT_SQL('o')}`;
    let orderParams = [req.tenantId];
    [orderWhere, orderParams] = appendScope(orderWhere, orderParams, scope, 'o');
    const [rows] = await pool.query(
      // lead_source, resolved through the subscriber.
      //
      // The revenue-by-source chart did leads.find(l => l.id === order.leadId)
      // in the browser, which is why that screen downloaded all 26,878 leads.
      // It never matched: orders has no lead_id column and the order mapper
      // never set leadId, so the lookup returned undefined every time and every
      // order fell through to the 'مباشر' bucket. The chart has been showing one
      // bar for its whole life.
      //
      // The link that does exist is orders → subscribers.lead_id → leads, and it
      // resolves a real source for 4 of the 15 orders on production. The other 11
      // have no subscriber or no lead behind them and still read 'مباشر' — now
      // because that is true of them, not because the lookup was broken.
      `SELECT o.id, o.type, o.item_id, o.item_title, o.amount, o.currency, o.payment_method, o.customer_name,
       o.customer_email, o.customer_phone, o.status, o.transaction_id, o.coupon_code, o.subscriber_id,
       o.course_id, o.bundle_id, o.notes, o.staff_id, o.staff_name, o.branch_id, o.created_at, o.paid_at, o.linked_transfer_id,
       (SELECT pp.proof_url FROM payment_proofs pp WHERE pp.order_id=o.id AND pp.tenant_id=o.tenant_id AND pp.proof_url IS NOT NULL ORDER BY pp.submitted_at DESC LIMIT 1) AS proof_url,
       COALESCE(NULLIF(ol.source, ''), '') AS lead_source
       FROM orders o
       LEFT JOIN subscribers s ON s.id=o.subscriber_id AND s.tenant_id=o.tenant_id
       LEFT JOIN leads ol ON ol.id=s.lead_id AND ol.tenant_id=o.tenant_id
       WHERE ${orderWhere} ORDER BY o.created_at DESC LIMIT ?`, [...orderParams, limit]);
    // «ليه الدفعات السعودية بتظهر فوق ومش بتظهر تحت»: the list holds the newest `limit` rows, so a request still waiting
    // for review, older than the newest 500, was missing from the screen that confirms it. Every pending order and
    // payment is added, however old.
    const seenOrders = new Set(rows.map(row => row.id));
    const [pendingOrderRows] = await pool.query(
      `SELECT o.id, o.type, o.item_id, o.item_title, o.amount, o.currency, o.payment_method, o.customer_name,
       o.customer_email, o.customer_phone, o.status, o.transaction_id, o.coupon_code, o.subscriber_id,
       o.course_id, o.bundle_id, o.notes, o.staff_id, o.staff_name, o.branch_id, o.created_at, o.paid_at, o.linked_transfer_id,
       (SELECT pp.proof_url FROM payment_proofs pp WHERE pp.order_id=o.id AND pp.tenant_id=o.tenant_id AND pp.proof_url IS NOT NULL ORDER BY pp.submitted_at DESC LIMIT 1) AS proof_url,
       COALESCE(NULLIF(ol.source, ''), '') AS lead_source
       FROM orders o
       LEFT JOIN subscribers s ON s.id=o.subscriber_id AND s.tenant_id=o.tenant_id
       LEFT JOIN leads ol ON ol.id=s.lead_id AND ol.tenant_id=o.tenant_id
       WHERE ${orderWhere} AND o.status='PENDING' ORDER BY o.created_at DESC LIMIT 500`, orderParams);
    for (const row of pendingOrderRows) if (!seenOrders.has(row.id)) { rows.push(row); seenOrders.add(row.id); }

    let paymentWhere = 'p.tenant_id=? AND p.deleted_at IS NULL AND p.amount > 0';
    let paymentParams = [req.tenantId];
    [paymentWhere, paymentParams] = appendScope(paymentWhere, paymentParams, scope, 'p');
    const [payRows] = await pool.query(
      `SELECT p.id, p.subscriber_id, p.course_id, p.bundle_id, p.amount, p.currency,
               p.payment_type, p.payment_method, p.transaction_id, p.is_installment, p.date, p.created_at, p.note,
               p.staff_id, p.staff_name, p.status, p.branch_id, p.from_account, p.sender_name, p.proof_url,
               s.name AS customer_name, s.email AS customer_email, s.phone AS customer_phone
       FROM payments p
       LEFT JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
       WHERE p.deleted_at IS NULL AND ${paymentWhere}
       ORDER BY p.date DESC LIMIT ?`,
      [...paymentParams, limit]
    );
    const seenPayments = new Set(payRows.map(row => row.id));
    const [pendingPayRows] = await pool.query(
      `SELECT p.id, p.subscriber_id, p.course_id, p.bundle_id, p.amount, p.currency,
               p.payment_type, p.payment_method, p.transaction_id, p.is_installment, p.date, p.created_at, p.note,
               p.staff_id, p.staff_name, p.status, p.branch_id, p.from_account, p.sender_name, p.proof_url,
               s.name AS customer_name, s.email AS customer_email, s.phone AS customer_phone
       FROM payments p
       LEFT JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
       WHERE p.deleted_at IS NULL AND ${paymentWhere} AND p.status='pending'
       ORDER BY p.date DESC LIMIT 2000`,
      paymentParams
    );
    for (const row of pendingPayRows) if (!seenPayments.has(row.id)) { payRows.push(row); seenPayments.add(row.id); }

    const existingTxnIds = new Set(rows.map(r => r.transaction_id).filter(Boolean));
    const existingIds = new Set(rows.map(r => r.id));

    // Who recorded each one. This joined users on payments.staff_id, which
    // holds a staff id, not a login id: on production it matched none of the 23
    // payments that carry one. See lib/paymentExecutor.js for the rest.
    const executors = await resolvePaymentExecutors(pool, req.tenantId, payRows);
    const crmOrders = payRows
      .filter(p => !existingIds.has(p.id) && (p.status === 'pending' || !(cleanReference(p.transaction_id) && existingTxnIds.has(p.transaction_id))))
      .map(p => ({
        id: p.id,
        subscriber_id: p.subscriber_id,
        item_id: p.course_id || p.bundle_id || '',
        course_id: p.course_id || null,
        bundle_id: p.bundle_id || null,
        item_title: p.note ? `${(p.payment_type || '').toLowerCase()} — ${p.note}`.slice(0, 80) : (p.payment_type || 'دفعة يدوية'),
        type: (p.payment_type || 'course').toLowerCase(),
        status: p.status || 'paid',
        amount: Number(p.amount) || 0,
        currency: p.currency || 'EGP',
        payment_method: p.payment_method || 'MANUAL',
        customer_name: p.customer_name || '',
        customer_email: p.customer_email || '',
        customer_phone: p.customer_phone || '',
        transaction_id: p.transaction_id || null,
        // The transfer as the desk typed it, shown where the payment is confirmed.
        from_account: p.from_account || null,
        sender_name: p.sender_name || null,
        proof_url: p.proof_url || null,
        staff_id: p.staff_id || null,
        staff_name: executors.get(p.id) ?? null,
        branch_id: p.branch_id || null,
        notes: p.note || null,
        is_installment: Boolean(p.is_installment),
        // A payment's date names a day (midnight UTC), which a screen printed as «03:00 ص». Recorded on that same Cairo
        // day, the moment it was recorded is the honest time to show; a backdated one stays the day alone.
        created_at: (() => {
          const day = safeIsoString(p.date);
          const recorded = safeIsoString(p.created_at);
          // The date a payment carries (midnight, or the noon a correction writes) is sent as the day alone.
          const dayOnly = /T(00|12):00:00\.000Z$/.test(day) ? day.slice(0, 10) : day;
          return (recorded && day && dateOnlyInTimeZone(new Date(recorded)) === day.slice(0, 10) ? recorded : dayOnly) || new Date().toISOString();
        })(),
        linked_transfer_id: null,
        source: 'crm',
      }));

    // orders.status and orders.type are ENUMs whose members are UPPERCASE, and
    // every reader on the dashboard compares lowercase. Migration 096 tried to
    // fix this with UPDATE ... SET status='pending' WHERE status='PENDING', which
    // an ENUM coerces straight back — so on production all twenty orders still
    // read PENDING/PAID and COURSE/BUNDLE/CONSULTATION, and the Orders screen
    // could see none of them: the «قيد المراجعة» tab counted zero, the modal for
    // linking a bank transfer to a pending payment listed nothing, the revenue
    // tiles excluded every order, and filtering by type emptied the table. The
    // same fault in contact_messages was fixed exactly here, in the route.
    const normalized = rows.map(row => ({
      ...row,
      status: String(row.status || 'paid').toLowerCase(),
      type: String(row.type || 'course').toLowerCase(),
    }));
    res.json([...normalized, ...crmOrders]);
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/admin/orders
router.post('/api/admin/orders', requireAuth, requireAdminOrStaff, requirePermission('manage_orders'), async (req, res) => {
  try {
    const o = req.body;
    // Validate the NOT-NULL columns so bad input returns a clear 400 instead of a
    // DB 500 (orders.item_id is NOT NULL). Status/type keep the app's existing
    // lowercase convention (the PATCH flow compares status === 'paid').
    const itemId = o.item_id || o.itemId || null;
    const itemTitle = o.item_title || o.itemTitle || '';
    const amount = Number(o.amount);
    if (!itemId) return res.status(400).json({ error: 'item_id مطلوب' });
    if (!itemTitle) return res.status(400).json({ error: 'item_title مطلوب' });
    if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: 'amount غير صالح' });
    // Same protection as PATCH (PAY-07): financial statuses need a real
    // payments row + journal entry via confirm-payment/refund, not a bare
    // status value on insert — otherwise this bypasses that guard entirely
    // and creates a "paid" order with no corresponding payment/journal.
    const requestedStatus = String(o.status || 'pending').toLowerCase();
    if (['paid', 'refunded'].includes(requestedStatus)) {
      return res.status(409).json({ error: 'Use payment approval/refund workflow for financial statuses' });
    }
    const id = o.id || uuidv4();
    const requestedBranch = o.branch || null;
    const scope = resolveFinancialScope(req, { requestedBranch, allowAssigned: true });
    let holder = null;
    if (o.subscriber_id) {
      const [[subscriber]] = await pool.query(
        `SELECT id, name, email, phone, branch_id, assigned_sales_id, assigned_cs_id
         FROM subscribers WHERE tenant_id=? AND id=? LIMIT 1`,
        [req.tenantId, o.subscriber_id]
      );
      if (!subscriber || !financialRecordMatches(scope, subscriber)) {
        return res.status(403).json({ error: 'Subscriber is outside your financial scope' });
      }
      holder = subscriber;
    } else if (!['all', 'branch'].includes(scope.kind)) {
      return res.status(403).json({ error: 'Assigned staff must link the order to an assigned subscriber' });
    }
    // An order made here is the desk's: it carries who made it when no seller is named, so it is never read as a client's unfinished checkout (lib/waitingReview.js).
    let staffName = o.staff_name || null;
    if (!staffName && o.staff_id) {
      const [[u]] = await pool.query('SELECT name FROM staff WHERE id = ? AND tenant_id = ? LIMIT 1', [o.staff_id, req.tenantId]).catch(() => [[null]]);
      if (u) staffName = u.name || null;
    }
    if (!staffName) staffName = req.staffRecord?.name || (req.isSuperAdmin && !req.staffRecord ? 'المالك' : null);
    await pool.query(
      `INSERT INTO orders (id, subscriber_id, item_id, item_title, type, status, amount,
         currency, payment_method, notes, staff_id, staff_name, tenant_id, branch_id, customer_name, customer_email, customer_phone, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())`,
      [id, o.subscriber_id || null, itemId, itemTitle, o.type || 'course',
       requestedStatus, amount, o.currency || 'EGP', o.payment_method || 'CARD',
       o.notes || null, o.staff_id || null, staffName, req.tenantId,
       scope.branchId || o.branch_id || 'branch-other', holder?.name || o.customer_name || '', holder?.email || '', holder?.phone || null]
    );
    res.json({ ok: true, id });
  } catch (e) {
    // A new order is a new row: an id already there — another customer's, a paid one, another institute's — was written over.
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'رقم الطلب مستخدم — حدّث الصفحة وجرّب تاني', code: 'ORDER_ID_TAKEN' });
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/admin/orders/:id/confirm-payment — the real "confirm payment" /
// "link to transfer" workflow. PATCH deliberately rejects setting status to
// paid/refunded (financial statuses need a real payments row + journal
// entry, not a bare status flip) — but until this endpoint existed, the
// admin UI's "Confirm Payment" button and both transfer-linking modals still
// called the generic PATCH with status:'paid', so every one of them just
// received a 409 and silently did nothing (PAY-02). This creates the actual
// payment (ensuring a subscriber exists first, exactly like the Paymob/
// manual-transfer-proof paths — PAY-16/LMS-01's ensureSubscriberForOrder),
// posts the journal entry, grants enrollment for a course/bundle order, and
// — when linking to a recorded transfer — marks that transfer consumed so
// the same transfer can never confirm two different orders (closing PAY-06:
// a single transfer being reusable across multiple orders was never actually
// enforced despite migration 022's comment saying that was the intent).
// manage_financial, not manage_payments. manage_payments is every role's default
// (it is what lets a rep or the front desk RECORD money), and this route does
// the opposite job: it books the order as paid, posts the journal, opens the
// course and pays the commission. Approving money is what every other approval
// route asks manage_financial for — proof review, payment status, pending
// payments — and recording and approving stay separate duties.
router.post('/api/admin/orders/:id/confirm-payment', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), refuseBranchManagers, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    // One transfer (linkedTransferId) or several (linkedTransferIds): «التحويل ب 11600» paid for more than one thing, and one payment can need more than one transfer.
    const transferIds = [...new Set([...(Array.isArray(req.body?.linkedTransferIds) ? req.body.linkedTransferIds : []), req.body?.linkedTransferId]
      .map(id => String(id || '').trim()).filter(Boolean))].slice(0, 20);
    const linkedTransferId = transferIds[0] || null;
    // As on a payment's own approval (routes/core/financepay.js): a collection officer approves nobody's money, the manager does.
    if (!req.isSuperAdmin && isCollectionJob(req.staffRecord?.role)) {
      return res.status(403).json({ error: 'اعتماد المدفوعات شغل المسئول', code: 'COLLECTION_CANNOT_APPROVE' });
    }
    await conn.beginTransaction();

    const [[order]] = await conn.query(
      'SELECT * FROM orders WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!order) { await conn.rollback(); return res.status(404).json({ error: 'Order not found' }); }
    const [[subscriber]] = order.subscriber_id
      ? await conn.query(
        'SELECT id, branch_id, assigned_sales_id, assigned_cs_id FROM subscribers WHERE tenant_id=? AND id=? LIMIT 1',
        [req.tenantId, order.subscriber_id]
      )
      : [[null]];
    const scope = resolveFinancialScope(req, { allowAssigned: true });
    if (!financialRecordMatches(scope, subscriber || order)) {
      await conn.rollback();
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.staff_id && String(order.staff_id) === String(req.staffRecord?.id || '')) {
      await conn.rollback();
      return res.status(403).json({ error: 'The employee who recorded an order cannot approve its payment' });
    }
    // Only the accountant, customer service and the owner's accounts confirm money that is not counted cash (lib/paymentApprovalPolicy.js).
    if (!mayConfirm(req, order.payment_method)) {
      await conn.rollback();
      return res.status(CONFIRM_ROLE_REQUIRED.status).json(CONFIRM_ROLE_REQUIRED.body);
    }
    // Nor the rep who earns the commission on it: the payment's commission goes
    // to the client's assigned sales rep (lib/orderPaymentConfirmation.js), so
    // that rep confirming the order is confirming their own pay.
    if (subscriber?.assigned_sales_id && req.staffRecord?.id
      && String(subscriber.assigned_sales_id) === String(req.staffRecord.id) && !req.isSuperAdmin
      && !['admin', 'manager'].includes(String(req.staffRecord.role || '').toLowerCase())) {
      await conn.rollback();
      return res.status(403).json({ error: 'مندوب المبيعات المسئول عن العميل ما يقدرش يأكد دفع طلبه — لازم حد تاني من الحسابات' });
    }
    if (String(order.status).toLowerCase() !== 'pending') {
      await conn.rollback();
      return res.status(409).json({ error: 'Order is not pending — it may already be confirmed' });
    }
    // The manager accepts; anyone else ties the payment to the transfer that
    // brought it (cash excepted) — see lib/paymentApprovalPolicy.js.
    if (!linkedTransferId && mustLinkTransfer(req, order.payment_method)) {
      await conn.rollback();
      return res.status(TRANSFER_REQUIRED.status).json(TRANSFER_REQUIRED.body);
    }
    // The receipt waiting for this order carries the review rule it was uploaded under (routes/payment-proofs.js): from 50,000 EGP a second person must approve.
    // Approving here is approving that receipt, so it takes the same step — the first approval is recorded and nothing is booked until a different person confirms.
    const [[proof]] = await conn.query(
      `SELECT id, amount, second_review_required, first_reviewer_id FROM payment_proofs
        WHERE tenant_id=? AND order_id=? AND status='PENDING' ORDER BY submitted_at DESC LIMIT 1 FOR UPDATE`, [req.tenantId, order.id]);
    const actorId = req.staffRecord?.id || req.user?.uid || req.user?.email || 'system';
    if (proof) {
      const step = paymentProofReviewStep({
        action: 'approve', secondReviewRequired: Boolean(proof.second_review_required), firstReviewerId: proof.first_reviewer_id, actorId, alone: holdsOwnerPowers(req),
      });
      if (step === 'first_approve') {
        await conn.query(
          `UPDATE payment_proofs SET first_reviewer_id=?, first_reviewed_at=NOW() WHERE id=? AND tenant_id=? AND status='PENDING' AND first_reviewer_id IS NULL`,
          [actorId, proof.id, req.tenantId]);
        await logFinancialAudit({
          entityType: 'payment_proof', entityId: proof.id, action: 'first_approved',
          oldData: { status: 'PENDING', first_reviewer_id: null }, newData: { status: 'PENDING', first_reviewer_id: actorId, second_review_required: true },
          amount: proof.amount, actor: req.user?.email || actorId, tenantId: req.tenantId, db: conn, strict: true,
        });
        await conn.commit();
        return res.json({ ok: true, pendingSecondApproval: true });
      }
    } else if (Number(order.amount) > 0) {
      // No receipt was uploaded (a desk order, the old path): the same rule applies by the order's own amount, and the first approval is kept on the order.
      const policy = await getTenantSetting('payment_review_policy', { tenantId: req.tenantId, fallback: {}, db: conn });
      const review = classifyPaymentProof({ amount: order.amount, currency: order.currency || 'EGP', policy });
      const step = paymentProofReviewStep({
        action: 'approve', secondReviewRequired: review.secondReviewRequired, firstReviewerId: order.first_approver_id, actorId, alone: holdsOwnerPowers(req),
      });
      if (step === 'first_approve') {
        await conn.query(
          'UPDATE orders SET first_approver_id=?, first_approved_at=NOW() WHERE id=? AND tenant_id=? AND first_approver_id IS NULL', [actorId, order.id, req.tenantId]);
        await logFinancialAudit({
          entityType: 'order', entityId: order.id, action: 'first_approved',
          oldData: { first_approver_id: null }, newData: { first_approver_id: actorId, second_review_required: true },
          amount: order.amount, actor: req.user?.email || actorId, tenantId: req.tenantId, db: conn, strict: true,
        });
        await conn.commit();
        return res.json({ ok: true, pendingSecondApproval: true });
      }
    }

    // The transfer is one on the ledger (lib/incomingTransfers.js). It was an
    // order of type «transfer», which the orders ENUM cannot hold — so no
    // transfer was ever recorded and no link could succeed.
    // The payment is booked on the first transfer's box and number; linkTransfer checks the rest (free, same currency, together covering the order).
    let transfer = null;
    if (linkedTransferId) {
      const [[row]] = await conn.query(
        'SELECT id, method, reference, payment_id FROM incoming_transfers WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
        [linkedTransferId, req.tenantId]
      );
      if (!row) { await conn.rollback(); return res.status(404).json({ error: 'التحويل مش موجود' }); }
      if (row.payment_id) { await conn.rollback(); return res.status(409).json({ error: 'التحويل ده متربط بدفعة تانية بالفعل', code: 'TRANSFER_ALREADY_LINKED' }); }
      transfer = { id: row.id, payment_method: row.method, transaction_id: row.reference };
    }

    await assertWritable(cairoToday(), conn, req.tenantId);

    const { paymentId } = await confirmOrderPayment({
      order, transfer, linkedTransferId, tenantId: req.tenantId,
      staffId: req.staffRecord?.id, staffName: req.staffRecord?.name, actorEmail: req.user?.email,
    }, conn);
    if (transfer) await linkTransfer(conn, { tenantId: req.tenantId, paymentId, link: { transferIds }, actor: { id: req.staffRecord?.id, name: req.staffRecord?.name || req.user?.email } });
    // The receipts waiting for this order are settled with it, so none is left pending to show as overdue.
    await conn.query(
      `UPDATE payment_proofs SET status='APPROVED', reviewer_id=?, reviewer_note=?, reviewed_at=NOW() WHERE tenant_id=? AND order_id=? AND status='PENDING'`,
      [actorId, 'اتأكدت من شاشة الطلبات', req.tenantId, order.id]);

    await conn.commit();
    void trackPaidOrder(pool, { tenantId: req.tenantId, orderId: order.id });
    queuePaymentReceipt(req.tenantId, paymentId);
    void notifyPaymentOutcome({
      outcome: 'approved', tenantId: req.tenantId, subscriberId: order.subscriber_id, amount: order.amount, currency: order.currency,
      recordedBy: order.staff_id, actorId: req.staffRecord?.id, actorName: req.staffRecord?.name, kind: 'order',
    });
    res.json({ ok: true, paymentId });
  } catch (e) {
    await conn.rollback().catch(() => {});
    // statusCode from the refusals of the order path, status from a closed accounting period (lib/periodLock.js).
    const refused = Number(e.statusCode || e.status);
    if (refused >= 400 && refused < 500) return res.status(refused).json({ error: e.message, ...(/^(TRANSFER|SECOND_REVIEWER)/.test(e.code || '') ? { code: e.code } : {}) });
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
  }
});

// PATCH /api/admin/orders/:id
router.patch('/api/admin/orders/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_orders'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    let newStatus;
    try { newStatus = normalizeJourneyState('order', req.body.status || 'pending'); }
    catch (error) { return res.status(error.statusCode || 400).json({ error: error.message }); }
    if (['paid', 'refunded'].includes(newStatus)) {
      return res.status(409).json({ error: 'Use payment approval/refund workflow for financial statuses' });
    }
    // Rejecting an order's payment is explained and sent on (lib/paymentRejection.js).
    const rejectionReason = newStatus === 'failed' ? reasonOf(req.body.reason, req.body.reviewNote) : '';
    if (newStatus === 'failed' && !hasReason(rejectionReason)) return res.status(REASON_REQUIRED.status).json(REASON_REQUIRED.body);
    // order.status and payments.status must never diverge — one transaction, all or nothing.
    await conn.beginTransaction();
    const [[order]] = await conn.query(
      `SELECT o.id,o.status,o.branch_id,o.subscriber_id,o.amount,o.currency,s.assigned_sales_id,s.assigned_cs_id
       FROM orders o
       LEFT JOIN subscribers s ON s.id=o.subscriber_id AND s.tenant_id=o.tenant_id
       WHERE o.id=? AND o.tenant_id=? AND o.deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [req.params.id, req.tenantId]
    );
    if (!order) { await conn.rollback(); return res.status(404).json({ error: 'Order not found' }); }
    const scope = resolveFinancialScope(req, { allowAssigned: true });
    if (!financialRecordMatches(scope, order)) {
      await conn.rollback();
      return res.status(404).json({ error: 'Order not found' });
    }
    const [[linkedPayment]] = await conn.query(
      `SELECT id FROM payments
       WHERE tenant_id=? AND deleted_at IS NULL
         AND (id=? OR id=(SELECT transaction_id FROM orders WHERE tenant_id=? AND id=?)
           OR transaction_id=(SELECT transaction_id FROM orders WHERE tenant_id=? AND id=?))
       LIMIT 1 FOR UPDATE`,
      [req.tenantId, req.params.id, req.tenantId, req.params.id, req.tenantId, req.params.id]
    );
    if (linkedPayment || ['paid', 'refunded'].includes(String(order.status || '').toLowerCase())) {
      await conn.rollback();
      return res.status(409).json({ error: 'Financial order status must change through payment or refund workflow' });
    }
    // The reconciliation link is checked BEFORE anything is written: it must be a transfer of this tenant that
    // confirms no payment and no other order yet (the body used to be written as it came, so a made-up or
    // foreign id was stored and the unique key answered a clash with a 500).
    const hasLink = Object.prototype.hasOwnProperty.call(req.body, 'linked_transfer_id');
    // One transfer (linked_transfer_id) or several (linkedTransferIds, for an order that one transfer cannot pay): the order keeps the first, and the
    // marker is refused when the picked ones do not add up to the order, like the confirmation is.
    const pickedIds = [...new Set([...(Array.isArray(req.body.linkedTransferIds) ? req.body.linkedTransferIds : []), hasLink ? req.body.linked_transfer_id : null]
      .map(id => String(id || '').trim().slice(0, 36)).filter(Boolean))].slice(0, 20);
    const linkId = pickedIds[0] || null;
    const hasMarker = hasLink || pickedIds.length > 0;
    if (pickedIds.length) {
      const [picked] = await conn.query(
        'SELECT id, payment_id, amount, currency, reference FROM incoming_transfers WHERE tenant_id=? AND id IN (?) ORDER BY id FOR UPDATE', [req.tenantId, pickedIds]);
      if (picked.length !== pickedIds.length) { await conn.rollback(); return res.status(404).json({ error: 'التحويل مش موجود' }); }
      const [taken] = await conn.query(
        'SELECT id FROM orders WHERE linked_transfer_id IN (?) AND tenant_id=? AND id<>? LIMIT 1', [pickedIds, req.tenantId, req.params.id]);
      if (picked.some(transfer => transfer.payment_id) || taken.length) {
        await conn.rollback(); return res.status(409).json({ error: 'التحويل ده متربط بدفعة تانية بالفعل', code: 'TRANSFER_ALREADY_LINKED' });
      }
      if (pickedIds.length > 1) {
        const wrongCurrency = picked.find(transfer => String(transfer.currency).toUpperCase() !== String(order.currency || 'EGP').toUpperCase());
        if (wrongCurrency) { await conn.rollback(); return res.status(409).json({ error: `التحويل رقم ${wrongCurrency.reference || wrongCurrency.id} بعملة ${wrongCurrency.currency} والطلب بعملة ${order.currency}`, code: 'TRANSFER_CURRENCY' }); }
        const cover = planTransferCover({ paymentAmount: order.amount, free: pickedIds.map(id => picked.find(transfer => transfer.id === id)) });
        if (cover.short > 1) {
          await conn.rollback();
          return res.status(409).json({ error: `التحويلات المختارة ${cover.chosen.toLocaleString('ar-EG')} والطلب ${cover.price.toLocaleString('ar-EG')} — ناقص ${(cover.short / 100).toLocaleString('ar-EG')}، اختار تحويل كمان`, code: 'TRANSFERS_SHORT' });
        }
      }
    }
    await conn.query(
      'UPDATE orders SET status=? WHERE id=? AND tenant_id=? AND deleted_at IS NULL',
      [newStatus, req.params.id, req.tenantId]
    );
    // Record the transfer↔payment reconciliation link when the accountant matches them.
    if (hasMarker) {
      await conn.query('UPDATE orders SET linked_transfer_id=? WHERE id=? AND tenant_id=?', [linkId, req.params.id, req.tenantId]);
    }
    if (newStatus === 'failed') await closeWhatHangsOnOrders(conn, { tenantId: req.tenantId, orderIds: [req.params.id], reason: rejectionReason });
    await conn.commit();
    logPaymentAudit(req.params.id, 'order_status', order.status, newStatus, null, order.subscriber_id || null, req.user?.email || req.user?.uid, req.tenantId).catch(() => {});
    if (newStatus === 'failed' && String(order.status || '').toLowerCase() !== 'failed') {
      const [[client]] = order.subscriber_id
        ? await pool.query('SELECT name, client_code FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [order.subscriber_id, req.tenantId]).catch(() => [[null]])
        : [[null]];
      const [[detail]] = await pool.query('SELECT customer_name, amount, currency, staff_id FROM orders WHERE id=? AND tenant_id=? LIMIT 1', [req.params.id, req.tenantId]).catch(() => [[null]]);
      await notifyPaymentRejected({
        tenantId: req.tenantId, reason: rejectionReason, amount: detail?.amount, currency: detail?.currency, recordedBy: detail?.staff_id,
        clientName: client?.name || detail?.customer_name, clientCode: client?.client_code, subscriberId: order.subscriber_id,
        assignedSalesId: order.assigned_sales_id, assignedCsId: order.assigned_cs_id,
        rejectedBy: req.staffRecord?.id, rejectedByName: req.staffRecord?.name, kind: 'order',
      });
    }
    // P1 CLOSED: the crm_json.paymentHistory status-mirror was removed — the
    // payments table (updated in the transaction above) is the single source of
    // truth and every reader rebuilds paymentHistory from it, so mirroring the
    // status into the stale crm_json copy only re-created divergence risk.
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
  }
});

// DELETE /api/admin/orders/:id
router.delete('/api/admin/orders/:id', requireAuth, requireAdmin, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[order]] = await conn.query(
      'SELECT id, status FROM orders WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    const [[delPay]] = await conn.query(
      'SELECT id, status, amount, subscriber_id FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    ).catch(() => [[null]]);
    if (!order && !delPay) { await conn.rollback(); return res.status(404).json({ error: 'Not found' }); }
    const hasFinancialHistory = ['PAID', 'REFUNDED'].includes(String(order?.status || '').toUpperCase())
      || ['paid', 'refunded'].includes(String(delPay?.status || '').toLowerCase());
    if (hasFinancialHistory) {
      await conn.rollback();
      return res.status(409).json({ error: 'لا يمكن حذف عملية مالية. استخدم الاسترداد أو قيد عكسي للحفاظ على الأثر المحاسبي.' });
    }
    await conn.query('UPDATE orders SET deleted_at=NOW() WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (delPay) await conn.query('UPDATE payments SET deleted_at=NOW() WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    // What hung on the order goes with it (lib/orderClosure.js).
    if (order) await closeWhatHangsOnOrders(conn, { tenantId: req.tenantId, orderIds: [order.id], reason: 'الطلب اتمسح' });
    await conn.commit();
    logPaymentAudit(req.params.id, 'archive', delPay?.status || order?.status || null, null, delPay?.amount || null, delPay?.subscriber_id || null, req.user?.email || req.user?.uid, req.tenantId).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
  }
});

// ── Abandoned checkouts (marketing recovery) ─────────────────────────────────
// Orders that started checkout (status PENDING) older than N hours and were never paid —
// prime targets for a WhatsApp/email recovery nudge. Excludes carts later paid (same phone+item).
router.get('/api/admin/abandoned-checkouts', requireAuth, requireAdmin, async (req, res) => {
  try {
    const hours = Math.min(720, Math.max(1, parseInt(req.query.hours, 10) || 2));
    const [rows] = await pool.query(
      `SELECT o.id, o.type, o.item_id, o.item_title, o.amount, o.currency,
              o.customer_name, o.customer_email, o.customer_phone, o.subscriber_id, o.created_at
       FROM orders o
       WHERE o.status = 'pending' AND o.tenant_id=? AND o.deleted_at IS NULL
         AND o.created_at <= DATE_SUB(NOW(), INTERVAL ? HOUR)
         AND o.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
         AND NOT EXISTS (
           SELECT 1 FROM orders p
           WHERE p.status = 'paid' AND p.tenant_id=o.tenant_id AND p.deleted_at IS NULL AND p.item_id = o.item_id
             AND p.customer_phone = o.customer_phone
         )
         AND NOT EXISTS (
           SELECT 1 FROM orders p
           WHERE p.status = 'paid' AND p.tenant_id=o.tenant_id AND p.deleted_at IS NULL AND p.item_id = o.item_id
             AND p.customer_email = o.customer_email
         )
       ORDER BY o.created_at DESC LIMIT 300`, [req.tenantId, hours]);
    res.json(rows);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Customer-owned orders are the only valid source for manual payment proofs.
router.get('/api/me/orders', requireAuth, async (req, res) => {
  try {
    // A WhatsApp-only client has no email in the token; rejecting on that used to
    // hide their entire order history behind a 400.
    const subscriber = await resolveSubscriberRow(req, ['id', 'email']);
    const email = String(subscriber?.email || req.user?.email || '').toLowerCase().trim();
    if (!subscriber && !email) return res.json([]);
    // Two independent ownership proofs, either of which is sufficient. Both are
    // guarded so a null identity can never widen into "every unowned order".
    //
    // One select per proof, joined with UNION ALL (they cannot overlap: one has a subscriber, the other has
    // none), each on its own index. «subscriber OR lower-cased email» in one WHERE read every order of the
    // tenant for every client who opened their payments.
    const columns = 'o.id, o.item_id, o.item_title, o.type, o.status, o.amount, o.currency, o.payment_method, o.created_at, o.paid_at';
    const parts = [];
    const params = [];
    if (subscriber?.id) {
      parts.push(`(SELECT ${columns} FROM orders o WHERE o.tenant_id=? AND o.deleted_at IS NULL AND o.subscriber_id=?)`);
      params.push(req.tenantId, subscriber.id);
    }
    if (email) {
      parts.push(`(SELECT ${columns} FROM orders o WHERE o.tenant_id=? AND o.deleted_at IS NULL AND o.subscriber_id IS NULL AND o.customer_email=?)`);
      params.push(req.tenantId, email);
    }
    const [rows] = await pool.query(`${parts.join(' UNION ALL ')} ORDER BY created_at DESC LIMIT 100`, params);
    res.json(rows);
  } catch (error) {
    logger.error('[me/orders]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
