'use strict';
const { isCollectionJob } = require('../constants/permissions');
/**
 * Installment plans — creation and payment confirmation.
 *
 * Root cause this closes (PAY-16): the admin UI (useInstallmentPlans.ts)
 * only ever wrote installment plans into subscribers.crm_json via the
 * generic updateSubscriber() call. Real installment_plans/installment_
 * amounts/due_dates/paid_dates columns already existed and were already
 * read by the overdue-reminder cron (admin-utils.js) and the finance
 * cockpit (finance.js) — but nothing ever wrote to them, and confirming a
 * "paid" installment never created a payments row, never posted a journal
 * entry, and was invisible to every financial report. This is the real
 * write path.
 */
const logger = require('../lib/logger');
const { assertBranchCurrency } = require('../lib/branchCurrency');
const express = require('express');
const router = express.Router();
const { uuidv4 } = require('./../lib/id');
const { pool } = require('../lib/db');
const { syncPlanEntries, planScheduleProblem, createPlan } = require('../lib/installmentEntries');
const { dateOnlyInTimeZone } = require('../lib/dates');
const { mayConfirm } = require('../lib/paymentApprovalPolicy');
const { requireAuth, requireAdminOrStaff, requirePermission, holdsOwnerPowers } = require('../middleware/auth');
const { postPaymentJournal, logPaymentAudit, logFinancialAudit } = require('../lib/finance');
const { assertWritable } = require('../lib/periodLock');
const { branchIdForBranch } = require('../lib/branches');
const { applyInstallmentPayment, removeInstallmentEntry, editInstallmentEntry, tryJsonArr } = require('../lib/installmentMath');
const { financialRecordMatches, resolveFinancialScope } = require('../lib/financialScope');
const { nextReceiptNo, stampPaymentNumber } = require('../lib/receiptNumbers');
const { resolvePaymentAccess, accessModeOf, paidRatioOf } = require('../lib/paymentEntitlementAccess');
const { agreedPrice, itemBalances, balanceFor } = require('../lib/agreedPrice');
const { grantCourseEntitlement } = require('../lib/entitlements');
const { queuePaymentReceipt } = require('../lib/paymentReceipt');
const { isRealPhone } = require('../lib/phoneNumber');
const { recordPaymentCompensation } = require('../lib/paymentCompensation');
const { cleanReference, assertReferenceFree } = require('../lib/transactionReference');
const { assertRegisteredBox, listedName } = require('../lib/boxCatalog');

async function requireScopedSubscriber(req, subscriberId, db = pool) {
  const [[subscriber]] = await db.query(
    `SELECT id, branch, branch_id, assigned_cs_id, assigned_sales_id
       FROM subscribers
      WHERE id=? AND tenant_id=? AND deleted_at IS NULL
      LIMIT 1`,
    [subscriberId, req.tenantId]
  );
  const scope = resolveFinancialScope(req, { allowAssigned: true });
  return subscriber && financialRecordMatches(scope, subscriber) ? subscriber : null;
}

function planMatchesScope(req, plan) {
  return financialRecordMatches(resolveFinancialScope(req, { allowAssigned: true }), plan);
}

// On unless switched off. It was off unless switched on, and production never
// switched it on, so every plan anyone tried to make was refused with a 409 —
// «زرار الأقساط مش شغال» — and no plan was ever created. INSTALLMENT_WRITES_ENABLED=false
// still turns them off.
function requireInstallmentWritesEnabled(_req, res, next) {
  if (process.env.INSTALLMENT_WRITES_ENABLED !== 'false') return next();
  return res.status(409).json({
    error: 'Installment changes are temporarily disabled pending payment-model approval',
    code: 'INSTALLMENT_WRITES_DISABLED',
  });
}

// POST /api/admin/subscribers/:subscriberId/installment-plans — create a plan
router.post('/api/admin/subscribers/:subscriberId/installment-plans', requireAuth, requireAdminOrStaff, requirePermission('manage_installments'), requireInstallmentWritesEnabled, async (req, res) => {
  try {
    const { subscriberId } = req.params;
    const { courseId, bundleId, title, totalAmount, currency, entries, notes } = req.body || {};
    if (!Array.isArray(entries) || !entries.length) return res.status(400).json({ error: 'entries (schedule) is required' });
    const total = Number(totalAmount);
    if (!Number.isFinite(total) || total <= 0) return res.status(400).json({ error: 'totalAmount must be positive' });

    const sub = await requireScopedSubscriber(req, subscriberId);
    if (!sub) return res.status(404).json({ error: 'Subscriber not found' });
    try { assertBranchCurrency(sub.branch, currency); } catch (error) { return res.status(error.status).json({ error: error.message, code: error.code }); }
    // A collection officer schedules what is left of the price the client
    // agreed, in its currency; a plan of any other total is a price change,
    // and that is the accounts' or the administration's.
    if (!req.isSuperAdmin && isCollectionJob(req.staffRecord?.role)) {
      const item = bundleId ? `bundle:${bundleId}` : String(courseId || '');
      const balance = item ? balanceFor(await itemBalances(pool, { tenantId: req.tenantId, subscriberId }), item) : null;
      if (!balance || Math.abs(Number(balance.remaining) - total) > 0.01 || String(balance.currency) !== String(currency || 'EGP')) {
        return res.status(403).json({
          error: `الخطة لازم تكون على الباقي من السعر المتفق عليه (${balance ? `${balance.remaining} ${balance.currency}` : 'مش معروف'}) — تغيير السعر من الحسابات أو الإدارة بس`,
          code: 'COLLECTION_PRICE_LOCKED',
        });
      }
    }

    const scheduleProblem = planScheduleProblem(entries, total);
    if (scheduleProblem) return res.status(400).json({ error: scheduleProblem, code: 'PLAN_SCHEDULE_INVALID' });

    // One open plan per course: a second one would ask for the same money twice (the plan form kept offering the same course after a plan was saved).
    if (courseId || bundleId) {
      const [[open]] = await pool.query(
        "SELECT id FROM installment_plans WHERE tenant_id=? AND subscriber_id=? AND course_id <=> ? AND bundle_id <=> ? AND status='active' LIMIT 1",
        [req.tenantId, subscriberId, bundleId ? null : courseId, bundleId || null]);
      if (open) {
        return res.status(409).json({
          error: 'فيه خطة أقساط مفتوحة للكورس ده على العميل — عدّلها أو اقفلها بدل ما تعمل خطة تانية.',
          code: 'PLAN_ALREADY_OPEN', planId: open.id,
        });
      }
    }
    const id = await createPlan(pool, { tenantId: req.tenantId, subscriberId, courseId, bundleId, title, total, currency, entries, notes, createdBy: req.user?.email || req.staffRecord?.name || 'system' });
    res.json({ ok: true, id });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/subscribers/:subscriberId/installment-plans — list plans for one subscriber
router.get('/api/admin/subscribers/:subscriberId/installment-plans', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    if (!await requireScopedSubscriber(req, req.params.subscriberId)) {
      return res.status(404).json({ error: 'Subscriber not found' });
    }
    const [rows] = await pool.query(
      `SELECT id, course_id, bundle_id, title, total_amount, currency, installments_count, paid_count,
              installment_amounts, due_dates, paid_dates, payment_ids, paid_amounts, status, notes, created_at
         FROM installment_plans WHERE subscriber_id=? AND tenant_id=? ORDER BY created_at DESC`,
      [req.params.subscriberId, req.tenantId]
    );
    res.json(rows);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/installment-plans/:planId/entries/:index/pay — confirm one scheduled payment
router.post('/api/admin/installment-plans/:planId/entries/:index/pay', requireAuth, requireAdminOrStaff, requirePermission('manage_installments'), requireInstallmentWritesEnabled, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { planId } = req.params;
    const index = parseInt(req.params.index, 10);
    const { amount, paidDate, paymentMethod } = req.body || {};
    // The box the money went into, as every other payment records it. The row
    // used to say 'installment', which is no box, so the payment could not be
    // reconciled against the account it actually landed in.
    let method = String(paymentMethod || '').trim().slice(0, 100);
    if (!method) return res.status(400).json({ error: 'paymentMethod is required' });
    // Booking the instalment as paid on the spot is confirming it: the accountant's, customer service's and the owner's job (a branch or online manager confirms only counted
    // cash — lib/paymentApprovalPolicy.js). Anyone else, a collection officer first, records it as waiting for them, and it pays the plan when it is confirmed (16 Nov 2026 full test:
    // «تسديد» refused every method).
    const confirming = mayConfirm(req, method);
    const reference = cleanReference(String(req.body?.transactionId || req.body?.transaction_id || '').trim().slice(0, 191));
    const paidAmount = Number(amount);
    // Cairo, not UTC. toISOString() takes the server's clock, and the server
    // runs in UTC — so an instalment confirmed at 01:30 Cairo was dated to the
    // previous day, filing the payment and its journal entry in the wrong
    // month. lib/finance.js records 179 entries already filed a day early this
    // way; this is the same default in another route.
    if (paidDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(paidDate))) return res.status(400).json({ error: 'تاريخ الدفع غير صحيح', code: 'PAYMENT_DATE_INVALID' });
    const effectiveDate = paidDate || dateOnlyInTimeZone();
    // A payment may be backdated, never dated ahead (12 Nov 2026, the owner's rule for every booking and payment).
    // Nor years back (lib/paymentDateWindow.js, 2 Dec 2026), the rule of every booking and payment.
    const dateRefusal = require('../lib/paymentDateWindow').paymentDateRefusal(effectiveDate, { req, today: dateOnlyInTimeZone() });
    if (dateRefusal) return res.status(400).json(dateRefusal);

    await conn.beginTransaction();
    const [[plan]] = await conn.query(
      `SELECT ip.*, s.branch, s.branch_id, s.assigned_cs_id, s.assigned_sales_id, s.phone AS subscriber_phone
         FROM installment_plans ip JOIN subscribers s ON s.id = ip.subscriber_id AND s.tenant_id = ip.tenant_id
        WHERE ip.id=? AND ip.tenant_id=? LIMIT 1 FOR UPDATE`,
      [planId, req.tenantId]
    );
    if (!plan) { await conn.rollback(); return res.status(404).json({ error: 'Plan not found' }); }
    if (!planMatchesScope(req, plan)) {
      await conn.rollback();
      return res.status(404).json({ error: 'Plan not found' });
    }
    // No money against a client who cannot be reached (lib/phoneNumber isRealPhone).
    if (!isRealPhone(plan.subscriber_phone)) {
      await conn.rollback();
      return res.status(400).json({
        error: 'لازم يكون للعميل رقم تليفون حقيقي قبل تسجيل أي دفعة — عدّل رقم العميل الأول.',
        code: 'PHONE_REQUIRED',
      });
    }

    // 3 Dec 2026, the owner: «اي دفعه اكبر من المتبقي خصوصا في مدفوعات قبل السيستم لازم نقبلها لانها مدفوعات غير موكدة» — a payment above what is left on the item is
    // taken: no instalment is refused for being above it.
    // The operation number is written once, however it is typed (lib/transactionReference.js).
    await assertReferenceFree(conn, { tenantId: req.tenantId, reference });
    // A registered box in the plan's currency, as every other payment (7 Dec 2026 review, B6: «فودافون كاش » with a space was a box of its own,
    // and the real box read less than it held).
    await assertRegisteredBox(conn, req.tenantId, method, plan.currency || 'EGP');
    method = await listedName(conn, req.tenantId, method, plan.currency || 'EGP');

    const payId = `inst-${uuidv4()}`;
    let update;
    try {
      update = applyInstallmentPayment(plan, { index, paidAmount, paidDate: effectiveDate, paymentId: payId });
    } catch (e) {
      await conn.rollback();
      return res.status(e.statusCode || 400).json({ error: e.message });
    }

    await assertWritable(effectiveDate, conn, req.tenantId);

    if (!confirming) {
      const waitingReceipt = await nextReceiptNo(conn, { tenantId: req.tenantId, branch: plan.branch || 'ONLINE_EGYPT' });
      await conn.query(
        `INSERT INTO payments
           (id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method, transaction_id,
            is_installment, course_expected, note, date, status, source, item_title, branch, branch_id,
            tenant_id, staff_id, staff_name, created_at, receipt_no)
         VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?,'pending','installment',?,?,?,?,?,?,NOW(),?)`,
        [payId, plan.subscriber_id, plan.course_id || null, plan.bundle_id || null, paidAmount, plan.currency || 'EGP',
          plan.course_id ? 'COURSE' : (plan.bundle_id ? 'BUNDLE' : 'OTHER'), method, reference,
          Number(plan.total_amount), `قسط رقم ${index + 1} من ${update.installmentAmounts.length} — خطة ${plan.title || planId} (بانتظار تأكيد المحاسب)`,
          effectiveDate, plan.title || null, plan.branch || 'ONLINE_EGYPT', plan.branch_id || branchIdForBranch(plan.branch || 'ONLINE_EGYPT'),
          req.tenantId, req.staffRecord?.id || null, req.user?.email || req.staffRecord?.name || 'system', waitingReceipt]);
      await stampPaymentNumber(conn, { tenantId: req.tenantId, paymentId: payId, amount: paidAmount });
      await logPaymentAudit(payId, 'create', null, 'pending', paidAmount, plan.subscriber_id,
        req.user?.email || req.staffRecord?.name || 'system', req.tenantId, conn, true);
      await conn.commit();
      return res.json({ ok: true, paymentId: payId, status: 'pending', awaitingConfirmation: true, partial: update.partial, remaining: update.remaining });
    }

    // The price agreed for the course, when the booking recorded one: a plan is
    // often made for what is left, and its total then is not the course's
    // price. Recording the plan's total beside a booking's price made the next
    // payment on the course refuse with INSTALLMENT_EXPECTED_MISMATCH.
    // The price is the client's, by the one rule (lib/agreedPrice.js: their own price, else their booking's, else the catalogue) — not the highest
    // figure a payment row happened to keep.
    const agreed = plan.course_id || plan.bundle_id
      ? await agreedPrice(conn, { tenantId: req.tenantId, subscriberId: plan.subscriber_id, courseId: plan.course_id || null, bundleId: plan.bundle_id || null, currency: plan.currency || 'EGP' })
      : null;
    const courseExpected = Number(agreed) > 0 ? Number(agreed) : Number(plan.total_amount);

    const branch = plan.branch || 'ONLINE_EGYPT';
    const payType = plan.course_id ? 'COURSE' : (plan.bundle_id ? 'BUNDLE' : 'OTHER');
    // A Dokki or Tagamoa instalment is a receipt of the branch like any other (lib/receiptNumbers.js).
    const receiptNo = await nextReceiptNo(conn, { tenantId: req.tenantId, branch });
    await conn.query(
      `INSERT INTO payments
         (id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method,
          transaction_id, is_installment, course_expected, note, date, status, source, item_title, branch, branch_id,
          tenant_id, staff_id, staff_name, created_at, receipt_no)
       VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?,'paid','installment',?,?,?,?,?,?,NOW(),?)`,
      [payId, plan.subscriber_id, plan.course_id || null, plan.bundle_id || null, paidAmount, plan.currency || 'EGP',
       payType, method, reference,
       // The course's agreed price (the plan's total when none is on file),
       // not this instalment's amount.
       //
       // course_expected is what the customer owes for the course, and the
       // collections query reads MAX(course_expected) per course to decide who
       // still owes money. Writing 3,000 here for one instalment of a 9,000
       // plan made expected equal paid the moment that instalment cleared, so
       // a customer owing 6,000 dropped off /admin/payments/outstanding and
       // was never chased again. MAX over the plan total is stable across
       // every instalment row, which is why recording it on each is correct
       // rather than double-counting.
       courseExpected, `${update.partial ? `جزء من القسط (الباقي ${update.remaining}) — ` : ''}قسط رقم ${index + 1} من ${update.installmentAmounts.length} — خطة ${plan.title || planId}`,
       effectiveDate,
       plan.title || null, branch, plan.branch_id || branchIdForBranch(branch),
       // Whoever took it, as recordPayment and the waiting path write it (7 Dec 2026 review, B7: with no staff_id it counted in no target and no report).
       req.tenantId, req.staffRecord?.id || null, req.user?.email || req.staffRecord?.name || 'system', receiptNo]
    );
    await stampPaymentNumber(conn, { tenantId: req.tenantId, paymentId: payId, amount: paidAmount });
    const journalId = await postPaymentJournal({
      paymentId: payId, amount: paidAmount, currency: plan.currency || 'EGP',
      // The day the payment is dated, not the day it is recorded: with no date the entry was filed today, so an instalment
      // taken on 30 Oct and confirmed on 2 Nov sat in October's payments and November's ledger.
      payType, date: effectiveDate, actor: req.user?.email || 'system', tenantId: req.tenantId,
    }, conn);
    if (!journalId) throw new Error('Installment payment journal posting failed');
    // Every path that creates a paid payment writes the audit row. Six of the
    // nine did not, which is why 165 of 296 paid payments on production have no
    // provenance at all — including one taken today. strict + the transaction
    // connection, so the payment and its audit row live or die together.
    await logPaymentAudit(payId, 'create', null, 'paid', paidAmount, plan.subscriber_id,
      req.user?.email || req.staffRecord?.name || 'system', req.tenantId, conn, true);
    // The rep's commission and the instructor's share, as on every other paid
    // payment (desk, approval, transfer proof, Paymob). An instalment wrote
    // neither: the money of every payment plan reached no commission and no
    // instructor fee. On the same transaction, after the journal has written
    // the EGP snapshot the rule reads.
    await recordPaymentCompensation({
      paymentId: payId, tenantId: req.tenantId, actor: req.user?.email || req.staffRecord?.name || 'installment',
    }, conn);

    // What the instalment opens, as every other paid payment does: more
    // lectures in proportion to what is now paid, the whole course once it is
    // covered. Paying an instalment recorded the money and opened nothing.
    const courseIds = plan.course_id ? [plan.course_id] : [];
    if (plan.bundle_id) {
      const [bundleCourses] = await conn.query(
        'SELECT course_id FROM bundle_courses WHERE tenant_id=? AND bundle_id=?', [req.tenantId, plan.bundle_id]);
      courseIds.push(...bundleCourses.map(row => row.course_id));
    }
    if (courseIds.length) {
      let access = null;
      try {
        access = await resolvePaymentAccess({
          db: conn, tenantId: req.tenantId, subscriberId: plan.subscriber_id,
          courseId: plan.course_id || null, bundleId: plan.bundle_id || null,
          currentPaymentId: payId, currentAmount: paidAmount, currency: plan.currency || 'EGP',
          expectedAmount: courseExpected,
        });
      } catch (error) {
        // Mixed currencies or prices on the course: the money is recorded and
        // access is left for the desk to set, rather than refusing the payment.
        logger.warn('[installments] access left unchanged', { planId, code: error.code || error.message });
      }
      if (access) {
        for (const courseId of [...new Set(courseIds)]) {
          await grantCourseEntitlement({
            tenantId: req.tenantId, subscriberId: plan.subscriber_id, courseId,
            bundleId: plan.bundle_id || null, accessType: accessModeOf(access), lectureLimit: null,
            paidRatio: paidRatioOf(access), branchId: plan.branch_id || branchIdForBranch(branch),
            source: 'manual_payment', actor: req.user?.email || 'installment',
          }, conn);
        }
      }
    }

    await conn.query(
      `UPDATE installment_plans SET paid_dates=?, payment_ids=?, paid_amounts=?, paid_count=?, status=?
        WHERE id=? AND tenant_id=?`,
      [JSON.stringify(update.paidDates), JSON.stringify(update.paymentIds), JSON.stringify(update.paidAmounts),
       update.paidCount, update.status, planId, req.tenantId]
    );
    await syncPlanEntries(conn, req.tenantId, planId);

    await conn.commit();
    queuePaymentReceipt(req.tenantId, payId);
    res.json({ ok: true, paymentId: payId, status: update.status, paidCount: update.paidCount, partial: update.partial, remaining: update.remaining });
  } catch (e) {
    await conn.rollback().catch(() => {});
    // A closed period (lib/periodLock, 409) is the desk's to know, in words.
    const refused = e.status || e.statusCode;
    if (refused >= 400 && refused < 500) return res.status(refused).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// DELETE /api/admin/installment-plans/:planId — only if nothing has been paid yet
router.delete('/api/admin/installment-plans/:planId', requireAuth, requireAdminOrStaff, requirePermission('manage_installments'), requireInstallmentWritesEnabled, async (req, res) => {
  try {
    const [[plan]] = await pool.query(
      `SELECT ip.paid_count, s.branch_id, s.assigned_cs_id, s.assigned_sales_id
         FROM installment_plans ip
         JOIN subscribers s ON s.id=ip.subscriber_id AND s.tenant_id=ip.tenant_id
        WHERE ip.id=? AND ip.tenant_id=? AND s.deleted_at IS NULL LIMIT 1`,
      [req.params.planId, req.tenantId]
    );
    if (!plan || !planMatchesScope(req, plan)) return res.status(404).json({ error: 'Plan not found' });
    // The owner's powers delete a plan with payments on it too (10 Dec 2026, «مينفعش يكون في حاجه علي السيستم مقدرش اعدلها او امسحها»): the payments stay, only the schedule goes.
    const owner = holdsOwnerPowers(req);
    if (Number(plan.paid_count) > 0 && !owner) return res.status(409).json({ error: 'الخطة دي عليها أقساط مدفوعة — مسحها للأدمن بس', code: 'PLAN_HAS_PAYMENTS' });
    const [r] = await pool.query(`DELETE FROM installment_plans WHERE id=? AND tenant_id=?${owner ? '' : ' AND paid_count=0'}`, [req.params.planId, req.tenantId]);
    if (r.affectedRows) await logFinancialAudit({ entityType: 'installment_plan', entityId: req.params.planId, action: 'delete', oldData: { paidCount: Number(plan.paid_count) }, newData: null, amount: 0, actor: req.user?.email || 'staff', tenantId: req.tenantId }).catch(() => {});
    if (!r.affectedRows) return res.status(409).json({ error: 'Plan changed concurrently — refresh and retry' });
    await syncPlanEntries(pool, req.tenantId, req.params.planId); // the plan is gone: so are its rows
    res.json({ ok: true });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/installment-plans/:planId/entries/:index {amount?, dueDate?} — one entry's amount or date changed; a paid one by the owner's powers only (10 Dec 2026).
router.put('/api/admin/installment-plans/:planId/entries/:index', requireAuth, requireAdminOrStaff, requirePermission('manage_installments'), requireInstallmentWritesEnabled, async (req, res) => {
  const conn = await pool.getConnection();
  let open = false;
  try {
    const { planId } = req.params;
    const index = parseInt(req.params.index, 10);
    await conn.beginTransaction(); open = true;
    const [[plan]] = await conn.query(
      `SELECT ip.*, s.branch_id, s.assigned_cs_id, s.assigned_sales_id
         FROM installment_plans ip
         JOIN subscribers s ON s.id=ip.subscriber_id AND s.tenant_id=ip.tenant_id
        WHERE ip.id=? AND ip.tenant_id=? AND s.deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [planId, req.tenantId]
    );
    if (!plan || !planMatchesScope(req, plan)) { await conn.rollback(); open = false; return res.status(404).json({ error: 'Plan not found' }); }
    let update;
    try {
      update = editInstallmentEntry(plan, { index, amount: req.body?.amount ?? null, dueDate: req.body?.dueDate ?? null, force: holdsOwnerPowers(req) });
    } catch (e) {
      await conn.rollback(); open = false;
      return res.status(e.statusCode || 400).json({ error: e.message });
    }
    await conn.query('UPDATE installment_plans SET installment_amounts=?, due_dates=?, total_amount=? WHERE id=? AND tenant_id=?',
      [JSON.stringify(update.installmentAmounts), JSON.stringify(update.dueDates), update.totalAmount, planId, req.tenantId]);
    await syncPlanEntries(conn, req.tenantId, planId);
    await logFinancialAudit({ entityType: 'installment_plan', entityId: planId, action: 'edit_entry', oldData: { index, amount: tryJsonArr(plan.installment_amounts)[index] },
      newData: { index, amount: update.installmentAmounts[index], dueDate: update.dueDates[index] }, amount: 0, actor: req.user?.email || 'staff', tenantId: req.tenantId, db: conn }).catch(() => {});
    await conn.commit(); open = false;
    res.json({ ok: true, totalAmount: update.totalAmount });
  } catch (e) {
    if (open) await conn.rollback().catch(() => {});
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// DELETE /api/admin/installment-plans/:planId/entries/:index — remove one not-yet-paid entry
router.delete('/api/admin/installment-plans/:planId/entries/:index', requireAuth, requireAdminOrStaff, requirePermission('manage_installments'), requireInstallmentWritesEnabled, async (req, res) => {
  // Read, changed and written under the plan's lock, like a payment on it (above): a payment recorded on another entry at the same moment is not overwritten by this
  // copy of the plan read before it (code review, 6 Dec 2026).
  const conn = await pool.getConnection();
  let open = false;
  try {
    const { planId } = req.params;
    const index = parseInt(req.params.index, 10);
    await conn.beginTransaction(); open = true;
    const [[plan]] = await conn.query(
      `SELECT ip.*, s.branch_id, s.assigned_cs_id, s.assigned_sales_id
         FROM installment_plans ip
         JOIN subscribers s ON s.id=ip.subscriber_id AND s.tenant_id=ip.tenant_id
        WHERE ip.id=? AND ip.tenant_id=? AND s.deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [planId, req.tenantId]
    );
    if (!plan || !planMatchesScope(req, plan)) { await conn.rollback(); open = false; return res.status(404).json({ error: 'Plan not found' }); }

    let update;
    try {
      update = removeInstallmentEntry(plan, { index, force: holdsOwnerPowers(req) });
    } catch (e) {
      await conn.rollback(); open = false;
      return res.status(e.statusCode || 400).json({ error: e.message });
    }

    await conn.query(
      `UPDATE installment_plans SET installment_amounts=?, due_dates=?, paid_dates=?, payment_ids=?, paid_amounts=?,
         installments_count=?, total_amount=? WHERE id=? AND tenant_id=?`,
      [JSON.stringify(update.installmentAmounts), JSON.stringify(update.dueDates), JSON.stringify(update.paidDates),
       JSON.stringify(update.paymentIds), JSON.stringify(update.paidAmounts), update.installmentsCount, update.totalAmount,
       planId, req.tenantId]
    );
    await syncPlanEntries(conn, req.tenantId, planId);
    await conn.commit(); open = false;
    res.json({ ok: true });
  } catch (e) {
    if (open) await conn.rollback().catch(() => {});
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

module.exports = router;
