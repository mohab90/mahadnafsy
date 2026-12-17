'use strict';
const logger = require('../lib/logger');
const { stampPaymentNumber } = require('../lib/receiptNumbers');
const express = require('express');
const { refuseBranchManagers } = require('../lib/branchBooks');
const router  = express.Router();
const { mayConfirm, CONFIRM_ROLE_REQUIRED } = require('../lib/paymentApprovalPolicy');
const { uuidv4 } = require('../lib/id');
const { pool } = require('../lib/db');
const { trackPaidOrder } = require('../lib/metaCapi');
const { queuePaymentReceipt } = require('../lib/paymentReceipt');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { tryJson } = require('../lib/helpers');
const { ensureSubscriberForOrder } = require('../lib/subscriberProvisioning');
const { postPaymentJournal } = require('../lib/finance');
const { assertWritable } = require('../lib/periodLock');
const { enqueueFinanceEvent } = require('../lib/financeOutbox');
const { createNotification } = require('../lib/notification');
const { convertLeadOfPayment } = require('../lib/leadState');
const { publishRealtimeEvent } = require('../lib/realtime');
const { completeCourse } = require('../lib/courseCompletion');
const { recordLectureProgress } = require('../lib/learningProgress');
const { resolveLectureAccess } = require('../lib/learningAccess');
const { grantCourseSelections } = require('../lib/entitlements');
const { financialRecordMatches, financialScopeClause, resolveFinancialScope } = require('../lib/financialScope');
const { hasReason, notifyPaymentRejected, reasonOf, REASON_REQUIRED } = require('../lib/paymentRejection');
const { notifyPaymentOutcome } = require('../lib/paymentNotices');
const { requireAuth, requireAdminOrStaff, requirePermission, requireAnyPermission, holdsOwnerPowers } = require('../middleware/auth');
const { requireClientInScope } = require('../lib/clientFileScope');
const { inspectProofImageDataUrl } = require('../lib/uploadSafety');
const { discardObject, readProofImage, storeProofImage } = require('../lib/storedFiles');
const { isJourneyState } = require('../lib/journeyStates');
const { dateOnlyInTimeZone } = require('../lib/dates');
const { logFinancialAudit, logPaymentAudit } = require('../lib/finance');
const { recordPaymentCompensation } = require('../lib/paymentCompensation');
const {
  createPaymentAttempt,
  getOrCreatePaymentIntent,
  settlePaymentAttempt,
} = require('../lib/paymentIntents');
const { getTenantSetting } = require('../lib/tenantSettings');
const { consultationSettings, settleConsultationForOrder } = require('../lib/consultationRequests');
const { classifyPaymentProof, paymentProofReviewStep } = require('../lib/paymentProofReview');
const { orderPlan, planAccess } = require('../lib/orderPlan');
const { assertOrderCurrency } = require('../lib/branchCurrency');
const { assertPlanStillOpen, planEntryOf, settlePlanEntry, grantPlanEntryAccess, planEntryNote } = require('../lib/planEntryPayment');
const { plansFollowPayment } = require('../lib/planFollowsMoney');
const { storeTransferScreenshot } = require('../lib/transferScreenshot');
const { assertCertificateOrderStillOwed, payCertificateOrder } = require('../lib/certificatePayments');

function tenantIdFor(req) {
  return req.tenantId || req.user?.tenant_id || 'tenant-default';
}

function branchForId(branchId) {
  const map = {
    'branch-daqqi': 'DAQQI',
    'branch-tagamoa': 'TAGAMOA',
    'branch-online-saudi': 'ONLINE_SAUDI',
    'branch-online-abroad': 'ONLINE_ABROAD',
    'branch-online-egypt': 'ONLINE_EGYPT',
  };
  return map[branchId] || 'ONLINE_EGYPT';
}

const isPendingOrder = status => isJourneyState('order', status, 'pending');

// ── Payment Proofs — client submits & admin reviews ───────────────────────────

// Client: submit a payment proof (instapay / bank transfer receipt)
router.post('/api/me/payment-proof', requireAuth, async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  // The receipt's bucket object (STORAGE_DRIVER=s3), removed if the row is not saved.
  let unsavedObjectKey = null;
  try {
    const { uid, email } = req.user;
    const tenantId = tenantIdFor(req);
    const normalizedEmail = String(email || '').toLowerCase().trim();
    const { order_id, payment_intent_id, payment_method, proof_image, note } = req.body || {};
    if (!order_id) return res.status(400).json({ error: 'order_id required' });
    // Ownership of the order is proven by the subscriber link or by the email on
    // the order. Requiring the email outright locked out every WhatsApp-only
    // client: they could place an order and then never submit its receipt.
    const identity = await resolveSubscriberRow(req, ['id', 'email']);
    const ownerEmail = normalizedEmail || String(identity?.email || '').toLowerCase().trim();
    if (!identity && !ownerEmail) return res.status(400).json({ error: 'authenticated identity required' });
    // Validate proof_image: must be a base64 image (data:image/...) or null
    if (proof_image) {
      if (typeof proof_image !== 'string') return res.status(400).json({ error: 'Invalid proof image' });
      if (proof_image.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'Image too large (max 5MB base64)' });
      // Only allow image MIME types — reject SVG (XSS risk) and non-image data URIs
      try { inspectProofImageDataUrl(proof_image); }
      catch (error) { return res.status(400).json({ error: error.message }); }
    }
    const safeNote = note ? String(note).slice(0, 500) : null;
    await conn.beginTransaction();
    transactionStarted = true;
    const ownership = [];
    const ownershipParams = [];
    if (identity?.id) { ownership.push('subscriber_id=?'); ownershipParams.push(identity.id); }
    if (ownerEmail) { ownership.push('LOWER(TRIM(customer_email))=?'); ownershipParams.push(ownerEmail); }
    const [[order]] = await conn.query(
      `SELECT id, type, item_id, item_title, amount, currency, customer_name, customer_email,
              customer_phone, status, subscriber_id, course_id, bundle_id, notes, tenant_id, branch_id
         FROM orders
        WHERE id=? AND tenant_id=? AND (${ownership.join(' OR ')}) LIMIT 1 FOR UPDATE`,
      [order_id, tenantId, ...ownershipParams]
    );
    if (!order) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ error: 'Order not found' }); }
    if (!isPendingOrder(order.status)) { await conn.rollback(); transactionStarted = false; return res.status(409).json({ error: 'Order is not pending payment' }); }
    if (Number(order.amount) <= 0 || Number(order.amount) > 500000) {
      await conn.rollback(); transactionStarted = false; return res.status(409).json({ error: 'Order amount is invalid' });
    }
    const [[existingProof]] = await conn.query(
      `SELECT id
       FROM payment_proofs
       WHERE order_id=? AND tenant_id=? AND status IN ('PENDING','APPROVED')
       LIMIT 1 FOR UPDATE`,
      [order.id, tenantId]
    );
    await assertCertificateOrderStillOwed(conn, { tenantId, order });
    await assertOrderCurrency(conn, { tenantId, order });
    await assertPlanStillOpen(conn, { tenantId, notes: order.notes });
    if (existingProof) { await conn.rollback(); transactionStarted = false; return res.status(409).json({ error: 'A payment proof already exists for this order' }); }

    const sub = await ensureSubscriberForOrder(conn, {
      tenantId, uid, subscriberId: identity?.id || null, email: ownerEmail,
      name: order.customer_name, phone: order.customer_phone,
      fallbackBranch: branchForId(order.branch_id),
      fallbackBranchId: order.branch_id,
    });
    await conn.query('UPDATE orders SET subscriber_id=? WHERE id=? AND tenant_id=?', [sub.id, order.id, tenantId]);

    const id = `pp-${uuidv4()}`;
    // The screenshot goes to Google Drive and the proof keeps its link, which the accountant opens; the picture
    // stays in the row only when no link could be made, so a receipt is never lost for want of Drive.
    const proofUrl = proof_image ? await storeTransferScreenshot(proof_image, { who: order.customer_name, orderId: order.id }) : null;
    const intent = await getOrCreatePaymentIntent(conn, {
      tenantId, order, subscriberId: sub.id, actor: uid || ownerEmail,
      idempotencyKey: req.get('Idempotency-Key') || req.body?.idempotency_key,
      requestedIntentId: payment_intent_id || null,
    });
    const attemptId = await createPaymentAttempt(conn, {
      tenantId, intentId: intent.id, proofId: id, actor: uid || ownerEmail,
    });
    const reviewPolicy = await getTenantSetting('payment_review_policy', {
      tenantId, fallback: {}, db: conn,
    });
    const review = classifyPaymentProof({
      amount: order.amount, currency: order.currency || 'EGP', policy: reviewPolicy,
    });
    const reviewDueAt = new Date(Date.now() + review.slaHours * 60 * 60 * 1000);
    // Local driver: the data URL in the row, as before. s3: the picture in the
    // bucket and `storage:<key>` in the row (lib/storedFiles.js).
    // On Drive (proofUrl): nothing else is kept. Otherwise the picture itself, in the row or the bucket.
    const storedImage = proofUrl
      ? { value: null, key: null }
      : await storeProofImage({ tenantId, proofId: id, dataUrl: proof_image || null, db: conn });
    unsavedObjectKey = storedImage.key;
    await conn.query(
      `INSERT INTO payment_proofs
         (id, order_id, payment_intent_id, payment_attempt_id, subscriber_id, course_id, bundle_id, item_type, amount, currency,
          payment_method, proof_image, proof_url, note, review_due_at, risk_level, second_review_required, tenant_id, branch_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, order.id, intent.id, attemptId, sub.id, order.course_id || null, order.bundle_id || null,
       String(order.type || 'OTHER').toLowerCase(), order.amount, order.currency || 'EGP',
       String(payment_method || 'instapay').slice(0, 50), storedImage.value, proofUrl, safeNote, reviewDueAt,
       review.riskLevel, review.secondReviewRequired ? 1 : 0,
       tenantId, order.branch_id || sub.branch_id || 'branch-other']
    );
    await conn.commit();
    transactionStarted = false;
    unsavedObjectKey = null;
    // When the review is due, so the page can say «قيد المراجعة» with a time
    // rather than a bare «سيتم مراجعته».
    res.json({ ok: true, id, payment_intent_id: intent.id, payment_attempt_id: attemptId, status: 'PENDING', review_due_at: reviewDueAt.toISOString(), review_hours: review.slaHours });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    if (['CERTIFICATE_AMOUNT_CHANGED', 'DOKKI_POUNDS_ONLY', 'PLAN_CLOSED'].includes(e.code)) return res.status(e.statusCode).json({ error: e.message, code: e.code });
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
    if (unsavedObjectKey) await discardObject(unsavedObjectKey);
  }
});

// PATCH /api/me/progress — client saves their own lecture progress (no admin needed)
router.patch('/api/me/progress', requireAuth, async (req, res) => {
  try {
    const tenantId = tenantIdFor(req);
    const { lectureId, pct, watchSeconds, durationSeconds } = req.body || {};
    if (!lectureId || pct === undefined) return res.status(400).json({ error: 'lectureId and pct required' });
    const progress = Math.min(100, Math.max(0, Number(pct) || 0));
    const sub = await resolveSubscriberRow(req, ['id', 'name']);
    if (!sub) return res.status(404).json({ error: 'Subscriber not found' });
    const actor = req.user?.email || req.user?.uid || sub.id;
    const savedProgress = await recordLectureProgress({
      tenantId, subscriberId: sub.id, lectureId, progress, watchSeconds, durationSeconds,
    });
    // ── Auto-complete: delegate to the shared completeCourse() (LMS-07) instead
    // of reimplementing eligibility/cert-issuing here — this used to duplicate
    // (and drift from) lib/courseCompletion.js's own entitlement + progress
    // checks and email template, the same class of bug the refund logic had
    // before it was unified (PAY-04/05/14).
    let completionData = null;
    if (progress >= 100) {
      try {
        if (savedProgress.courseId) {
          const completion = await completeCourse({
            tenantId, subscriberId: sub.id, courseId: savedProgress.courseId, actor, requireFullProgress: true,
          });
          if (!completion.alreadyCompleted) {
            const [[course]] = await pool.query('SELECT title FROM courses WHERE id=? AND tenant_id=? LIMIT 1', [savedProgress.courseId, tenantId]);
            await createNotification('certificate', 'إتمام كورس', `${sub.name || actor} أتم كورس "${course?.title || ''}"`, { courseId: savedProgress.courseId, certCode: completion.certificate_code }, req.tenantId);
            completionData = { completed: true, certCode: completion.certificate_code };
          }
        }
      } catch (cerr) {
        // completeCourse() throws 409 whenever this lecture reached 100% but the
        // course as a whole isn't done yet (other lectures still pending) — an
        // expected, frequent outcome here, not a real error worth logging.
        if (cerr.statusCode !== 409) logger.warn('[progress] completion check error:', cerr.message);
      }
    }
    res.json({ ok: true, ...(completionData || {}) });
  } catch (e) {
    logger.error('[progress]', e.message);
    res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Internal server error' });
  }
});

router.get('/api/admin/subscribers/:id/progress', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), requireClientInScope, async (req, res) => {
  try {
    const tenantId = tenantIdFor(req);
    const [[subscriber]] = await pool.query(
      'SELECT id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1',
      [req.params.id, tenantId]
    );
    if (!subscriber) return res.status(404).json({ error: 'Subscriber not found' });
    const [courses] = await pool.query(
      `SELECT e.course_id, c.title
         FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.tenant_id=e.tenant_id
        WHERE e.subscriber_id=? AND e.tenant_id=? AND e.status='active'`,
      [subscriber.id, tenantId]
    );
    // Batched instead of one course_lectures query per enrolled course (PERF-01).
    const courseIds = courses.map(course => course.course_id);
    const lecturesByCourse = new Map();
    const progress = {};
    if (courseIds.length) {
      const [allLectures] = await pool.query(
        `SELECT cl.id,cl.title,cl.course_id,COALESCE(lc.progress_pct,0) AS progress_pct
         FROM course_lectures cl
         LEFT JOIN lecture_completions lc ON lc.lecture_id=cl.id AND lc.subscriber_id=? AND lc.tenant_id=?
         WHERE cl.course_id IN (${courseIds.map(() => '?').join(',')}) AND cl.is_published=1
         ORDER BY cl.sort_order`,
        [subscriber.id, tenantId, ...courseIds]
      );
      for (const lecture of allLectures) {
        progress[lecture.id] = Number(lecture.progress_pct || 0);
        if (!lecturesByCourse.has(lecture.course_id)) lecturesByCourse.set(lecture.course_id, []);
        lecturesByCourse.get(lecture.course_id).push(lecture);
      }
    }
    const courseStats = courses.map(course => {
      const lectures = lecturesByCourse.get(course.course_id) || [];
      const completed = lectures.filter(lecture => Number(progress[lecture.id] || 0) >= 100).length;
      return {
        courseId: course.course_id,
        courseTitle: course.title,
        total: lectures.length,
        completed,
        pct: lectures.length ? Math.round((completed / lectures.length) * 100) : 0,
      };
    });
    res.json({ lectureProgress: progress, courseStats });
  } catch (error) {
    logger.error('[admin-progress]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Client: get own payment proofs
router.get('/api/me/payment-proofs', requireAuth, async (req, res) => {
  try {
    const tenantId = tenantIdFor(req);
    const sub = await resolveSubscriberRow(req, ['id']);
    if (!sub) return res.json([]);
    const [rows] = await pool.query(
      'SELECT id, order_id, payment_intent_id, payment_attempt_id, item_type, amount, currency, course_id, bundle_id, payment_method, note, status, reviewer_note, submitted_at, reviewed_at FROM payment_proofs WHERE subscriber_id = ? AND tenant_id=? ORDER BY submitted_at DESC LIMIT 100',
      [sub.id, tenantId]
    );
    res.json(rows);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Admin: list payment proofs (default: pending only)
router.get('/api/admin/payment-proofs', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'confirm_transfers'), async (req, res) => {
  try {
    const tenantId = tenantIdFor(req);
    // A collection officer holds view_financial over their own clients: they
    // see those clients' receipts. The list refused them — 86 times on 7 Oct,
    // from the client profile and the dashboard badge (FINANCIAL_SCOPE_UNSUPPORTED).
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null, allowAssigned: true });
    const statusFilter = req.query.status; // 'PENDING' | 'APPROVED' | 'REJECTED' | undefined (all)
    const normalizedStatus = statusFilter ? String(statusFilter).toUpperCase() : null;
    if (normalizedStatus && !['PENDING', 'APPROVED', 'REJECTED'].includes(normalizedStatus)) {
      return res.status(400).json({ error: 'Invalid payment proof status' });
    }
    let sql = `SELECT pp.*, s.name AS subscriber_name, s.phone AS subscriber_phone, s.email AS subscriber_email,
               c.title AS course_title,
               CASE
                 WHEN pp.status<>'PENDING' THEN 'completed'
                 WHEN pp.review_due_at<NOW() THEN 'breached'
                 WHEN pp.review_due_at<DATE_ADD(NOW(),INTERVAL 60 MINUTE) THEN 'due_soon'
                 ELSE 'within_sla'
               END AS sla_state
               FROM payment_proofs pp
               LEFT JOIN subscribers s ON s.id = pp.subscriber_id AND s.tenant_id=pp.tenant_id
               LEFT JOIN courses c ON c.id = pp.course_id AND c.tenant_id=pp.tenant_id
               WHERE pp.tenant_id=?
                 -- A receipt of an order that was deleted is gone with it (lib/orderClosure.js, 17 Dec 2026): not on the client's file, not counted.
                 AND NOT EXISTS (SELECT 1 FROM orders od WHERE od.id = pp.order_id AND od.tenant_id = pp.tenant_id AND od.deleted_at IS NOT NULL)`;
    const params = [tenantId];
    const within = financialScopeClause(scope, { branchColumn: 'pp.branch_id', subscriberAlias: 's' });
    sql += within.sql; params.push(...within.params);
    // One client's receipts (their page looked for them in the newest 500 of everyone's — 18 Nov 2026).
    if (req.query.subscriber_id) { sql += ' AND pp.subscriber_id = ?'; params.push(String(req.query.subscriber_id)); }
    // ?countOnly=1: how many in each state, over every receipt in reach (the menu badge counted the rows of the 500-row list).
    if (req.query.countOnly === '1') {
      const from = sql.slice(sql.indexOf('FROM payment_proofs pp'));
      const [rows] = await pool.query(`SELECT pp.status, COUNT(*) AS n ${from} GROUP BY pp.status`, params);
      const byStatus = Object.fromEntries(rows.map(row => [String(row.status), Number(row.n) || 0]));
      return res.json({ count: rows.reduce((sum, row) => sum + (Number(row.n) || 0), 0), byStatus });
    }
    if (normalizedStatus) { sql += ' AND pp.status = ?'; params.push(normalizedStatus); }
    // Unresolved first, a page at a time (?limit=&offset=, «عرض أقدم» on the screen asks for the next).
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    sql += " ORDER BY (pp.status = 'PENDING') DESC, pp.submitted_at DESC, pp.id DESC LIMIT ? OFFSET ?";
    const [rows] = await pool.query(sql, [...params, limit, offset]);
    res.json(rows);
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

router.get('/api/me/lecture-notes/:lectureId', requireAuth, async (req, res) => {
  try {
    const tenantId = tenantIdFor(req);
    const sub = await resolveSubscriberRow(req, ['id']);
    if (!sub) return res.status(404).json({ error: 'Subscriber not found' });
    const access = await resolveLectureAccess({ tenantId, subscriberId: sub.id, lectureId: req.params.lectureId });
    if (!access.accessible) return res.status(403).json({ error: `Lecture access denied: ${access.reason}` });
    const [[row]] = await pool.query(
      'SELECT note_text FROM lecture_completions WHERE tenant_id=? AND subscriber_id=? AND lecture_id=? LIMIT 1',
      [tenantId, sub.id, req.params.lectureId]
    );
    res.json({ note: row?.note_text || '' });
  } catch (error) {
    logger.error('[lecture-notes:get]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/me/lecture-notes/:lectureId', requireAuth, async (req, res) => {
  try {
    const tenantId = tenantIdFor(req);
    const note = String(req.body?.note || '').slice(0, 10000);
    const sub = await resolveSubscriberRow(req, ['id']);
    if (!sub) return res.status(404).json({ error: 'Subscriber not found' });
    const access = await resolveLectureAccess({ tenantId, subscriberId: sub.id, lectureId: req.params.lectureId });
    if (!access.accessible) return res.status(403).json({ error: `Lecture access denied: ${access.reason}` });
    await pool.query(
      `INSERT INTO lecture_completions
         (id,tenant_id,subscriber_id,lecture_id,course_id,progress_pct,watch_seconds,note_text)
       VALUES (UUID(),?,?,?,?,0,0,?)
       ON DUPLICATE KEY UPDATE note_text=VALUES(note_text),tenant_id=VALUES(tenant_id)`,
      [tenantId, sub.id, req.params.lectureId, access.lecture.course_id, note]
    );
    res.json({ ok: true });
  } catch (error) {
    logger.error('[lecture-notes:put]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Admin: approve or reject a payment proof
router.patch('/api/admin/payment-proofs/:id', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), refuseBranchManagers, async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { id } = req.params;
    const { action, reviewer_note } = req.body; // action: 'approve' | 'reject'
    const scope = resolveFinancialScope(req, { requestedBranch: req.body.branch || null });
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'action must be approve or reject' });
    if (String(reviewer_note || '').length > 2000) return res.status(400).json({ error: 'ملاحظة المراجعة أطول من المسموح (2000 حرف).', code: 'REVIEW_NOTE_TOO_LONG' });
    // A rejected receipt is explained: the reason is asked for and sent on (lib/paymentRejection.js).
    const rejectionReason = action === 'reject' ? reasonOf(reviewer_note) : '';
    if (action === 'reject' && !hasReason(rejectionReason)) return res.status(REASON_REQUIRED.status).json(REASON_REQUIRED.body);
    const tenantId = tenantIdFor(req);
    await conn.beginTransaction();
    transactionStarted = true;
    const [[proof]] = await conn.query(
      `SELECT pp.id, pp.order_id, pp.subscriber_id, pp.course_id, pp.bundle_id, pp.item_type,
              pp.amount, pp.currency, pp.payment_method, pp.proof_image, pp.proof_url, pp.note, pp.status,
              pp.branch_id, pp.payment_intent_id, pp.payment_attempt_id, pp.second_review_required,
              pp.first_reviewer_id, pp.first_review_note, pp.first_reviewed_at, pp.review_due_at, pp.risk_level,
              o.item_id, o.item_title, o.notes AS order_notes, o.amount AS order_amount, o.currency AS order_currency,
              o.customer_name, o.customer_email, o.customer_phone, o.status AS order_status,
               s.lead_id, s.branch, s.assigned_sales_id
         FROM payment_proofs pp
         JOIN orders o ON o.id=pp.order_id AND o.tenant_id=pp.tenant_id
         JOIN subscribers s ON s.id=pp.subscriber_id AND s.tenant_id=pp.tenant_id
        WHERE pp.id=? AND pp.tenant_id=? LIMIT 1 FOR UPDATE`,
      [id, tenantId]
    );
    if (!proof) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ error: 'Proof not found' }); }
    if (!financialRecordMatches(scope, proof)) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(403).json({ error: 'Payment proof is outside your financial scope' });
    }
    // A client's receipt is a transfer (a wallet, Instapay, a bank): the accountant, customer service and the owner's accounts confirm it, not a branch or online manager.
    if (action === 'approve' && !mayConfirm(req, proof.payment_method)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(CONFIRM_ROLE_REQUIRED.status).json(CONFIRM_ROLE_REQUIRED.body);
    }
    if (proof.status !== 'PENDING') { await conn.rollback(); transactionStarted = false; return res.status(409).json({ error: 'Already reviewed' }); }
    if (!isPendingOrder(proof.order_status)) { await conn.rollback(); transactionStarted = false; return res.status(409).json({ error: 'Order is not pending' }); }
    // The receipt pays the order as it stood when it was uploaded. An order
    // whose amount or currency has changed since (the customer went back to
    // checkout and switched instalment → cash) is no longer what this receipt
    // paid: approving it booked the new terms — full access for a first
    // instalment. The accountant rejects it and the customer uploads against
    // the order they now hold.
    if (action === 'approve' && (Math.abs(Number(proof.order_amount) - Number(proof.amount)) > 0.009
      || String(proof.order_currency || 'EGP') !== String(proof.currency || 'EGP'))) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({
        error: `الطلب اتغيّر بعد رفع الإيصال (الإيصال ${proof.amount} ${proof.currency || 'EGP'} — الطلب دلوقتي ${proof.order_amount} ${proof.order_currency || 'EGP'}). ارفض الإيصال واطلب من العميل يرفعه على طلبه الحالي.`,
        code: 'ORDER_CHANGED_SINCE_PROOF',
      });
    }

    const actorId = req.staffRecord?.id || req.user?.uid || req.user?.email || 'system';
    const reviewStep = paymentProofReviewStep({
      action,
      secondReviewRequired: Boolean(proof.second_review_required),
      firstReviewerId: proof.first_reviewer_id,
      actorId,
      alone: holdsOwnerPowers(req),
    });
    const reviewed_at = new Date();
    if (reviewStep === 'first_approve') {
      await conn.query(
        `UPDATE payment_proofs
            SET first_reviewer_id=?,first_review_note=?,first_reviewed_at=?
          WHERE id=? AND tenant_id=? AND status='PENDING' AND first_reviewer_id IS NULL`,
        [actorId, reviewer_note || null, reviewed_at, id, tenantId]
      );
      await logFinancialAudit({
        entityType: 'payment_proof',
        entityId: proof.id,
        action: 'first_approved',
        oldData: { status: proof.status, first_reviewer_id: null },
        newData: { status: 'PENDING', first_reviewer_id: actorId, second_review_required: true },
        amount: proof.amount,
        actor: req.user?.email || actorId,
        tenantId,
        db: conn,
        strict: true,
      });
      await conn.commit();
      transactionStarted = false;
      return res.json({
        ok: true,
        status: 'PENDING',
        pendingSecondApproval: true,
        review_due_at: proof.review_due_at,
      });
    }
    const newStatus = action === 'approve' ? 'APPROVED' : 'REJECTED';
    await conn.query(
      `UPDATE payment_proofs SET status=?, reviewer_id=?, reviewer_note=?, reviewed_at=? WHERE id=? AND tenant_id=?`,
      [newStatus, actorId, reviewer_note || null, reviewed_at, id, tenantId]
    );

    if (action === 'approve') {
      const [[reviewer]] = await conn.query(
        'SELECT id, name FROM staff WHERE tenant_id=? AND LOWER(TRIM(email))=? LIMIT 1',
        [tenantId, String(req.user?.email || '').toLowerCase().trim()]
      );
      const reviewerName = reviewer?.name || req.user?.email?.split('@')[0] || null;
      const normalizedType = String(proof.item_type || 'other').toUpperCase();
      const paymentType = ['COURSE', 'BUNDLE', 'CONSULTATION', 'CERTIFICATE'].includes(normalizedType) ? normalizedType : 'OTHER';
      const payId = `proof-${proof.id}`;
      // An instalment pays towards its plan, not its own amount (lib/orderPlan.js).
      const plan = orderPlan(proof.order_notes, proof.amount);
      // The Cairo day the money is approved on, written as a day — the way the desk
      // writes payments.date. NOW() is a UTC instant: approved at 01:30 on 1 October
      // it read 30 September in every report, a month already closed.
      const paidDay = dateOnlyInTimeZone();
      await assertWritable(paidDay, conn, tenantId);
      // A receipt for one entry of the client's installment plan marks that entry
      // paid and opens what the plan now covers (lib/planEntryPayment.js).
      const planEntry = planEntryOf(proof.order_notes);
      const settledEntry = planEntry ? await settlePlanEntry(conn, {
        tenantId, planId: planEntry.planId, index: planEntry.index, subscriberId: proof.subscriber_id,
        paymentId: payId, amount: proof.amount, currency: proof.currency || 'EGP', paidDay,
      }) : null;
      // The item's instalment plans follow the money, as for a payment taken at the desk (lib/planFollowsMoney.js, QA item 24).
      const plansFollow = await plansFollowPayment(conn, {
        tenantId, subscriberId: proof.subscriber_id, courseId: proof.course_id || null, bundleId: proof.bundle_id || null, paymentType, settledEntry,
      });
      await conn.query(
        `INSERT INTO payments
           (id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method,
            transaction_id, is_installment, course_expected, note, date, status, staff_id, staff_name,
            source, item_title, branch, branch_id, tenant_id, proof_url, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'paid',?,?,?,?,?,?,?,?,NOW())`,
        [payId, proof.subscriber_id, proof.course_id || null, proof.bundle_id || null,
         proof.amount, proof.currency || 'EGP', paymentType, await require('../lib/boxCatalog').listedName(conn, tenantId, proof.payment_method || 'تحويل', proof.currency || 'EGP'), proof.id,
         plan.installment || settledEntry ? 1 : 0, settledEntry ? settledEntry.courseExpected : plan.expected,
         `${settledEntry ? planEntryNote(settledEntry, planEntry.index) + ' — ' : ''}تم اعتماد الإيصال${reviewer_note ? ' — ' + reviewer_note : ''}${proof.note ? ' | ملاحظة العميل: ' + proof.note : ''}`,
         paidDay, reviewer?.id || null, reviewerName, 'manual_transfer', proof.item_title,
         proof.branch || branchForId(proof.branch_id), proof.branch_id || 'branch-other', tenantId, proof.proof_url || null]
      );
      await stampPaymentNumber(conn, { tenantId, paymentId: payId, amount: proof.amount });
      await plansFollow({ id: payId, amount: Number(proof.amount) || 0, currency: proof.currency || 'EGP', day: paidDay });
      const journalId = await postPaymentJournal({
        paymentId: payId,
        amount: proof.amount,
        currency: proof.currency || 'EGP',
        payType: paymentType,
        date: paidDay,
        actor: req.user?.email || 'system',
        tenantId,
      }, conn);
      if (!journalId) throw new Error('Payment proof journal posting failed');
      await logPaymentAudit(
        payId, 'create', null, 'paid', proof.amount, proof.subscriber_id,
        req.user?.email || 'system', tenantId, conn, true,
      );
      await recordPaymentCompensation({
        paymentId: payId,
        tenantId,
        commissionStaffId: proof.assigned_sales_id || null,
        actor: reviewer?.id || req.user?.email || 'system',
      }, conn);

      if (settledEntry) {
        await grantPlanEntryAccess(conn, {
          tenantId, settled: settledEntry, subscriberId: proof.subscriber_id, paymentId: payId,
          amount: proof.amount, currency: proof.currency || 'EGP', source: 'payment_proof', actor: req.user?.email || 'system',
        });
      } else if ((paymentType === 'COURSE' && proof.course_id) || (paymentType === 'BUNDLE' && proof.bundle_id)) {
        const access = await planAccess(conn, {
          plan, tenantId, subscriberId: proof.subscriber_id, paymentId: payId, amount: proof.amount, currency: proof.currency || 'EGP',
          courseId: paymentType === 'COURSE' ? proof.course_id : null, bundleId: paymentType === 'BUNDLE' ? proof.bundle_id : null,
        });
        await grantCourseSelections({
          tenantId, subscriberId: proof.subscriber_id,
          selections: [{ courseId: paymentType === 'BUNDLE' ? `bundle:${proof.bundle_id}` : proof.course_id, ...access }],
          branchId: proof.branch_id || 'branch-other', source: 'payment_proof',
          actor: req.user?.email || 'system',
        }, conn);
      } else if (paymentType === 'CONSULTATION') {
        // The consultation opened at checkout (lib/consultationRequests.js) is
        // settled here — paid, and confirmed when «تأكيد الحجز تلقائياً» is on.
        // A payment link's order carries the consultation's own id; an order
        // from before checkout opened one gets one opened from its details.
        const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
        if (proof.item_id && proof.item_id !== 'consultation') {
          await conn.query('UPDATE consultations SET order_id=COALESCE(order_id, ?) WHERE id=? AND tenant_id=?',
            [proof.order_id, proof.item_id, tenantId]);
        }
        await settleConsultationForOrder(conn, {
          tenantId,
          order: {
            id: proof.order_id, notes: proof.order_notes, branch_id: proof.branch_id,
            customer_name: proof.customer_name, customer_email: proof.customer_email, customer_phone: proof.customer_phone,
            amount: proof.amount, currency: proof.currency || 'EGP',
          },
          subscriberId: proof.subscriber_id,
          autoConfirm: consultationSettings(content).autoConfirm,
        });
      } else if (paymentType === 'CERTIFICATE') {
        // The receipt is a payment towards the certificate like any other (lib/certificatePayments.js): what is paid adds up, and only the last part makes the request PAID.
        const [[eligible]] = await conn.query(
          `SELECT id FROM certificate_requests WHERE id=? AND subscriber_id=? AND tenant_id=? AND status IN ('PENDING','PRICED') LIMIT 1 FOR UPDATE`,
          [proof.item_id, proof.subscriber_id, tenantId]
        );
        if (!eligible) throw new Error('Certificate request is not eligible for payment');
        await payCertificateOrder(conn, {
          tenantId, requestId: proof.item_id, subscriberId: proof.subscriber_id, paymentId: payId, amount: proof.amount, currency: proof.currency || 'EGP', date: paidDay,
        });
      }

      await conn.query('UPDATE subscribers SET is_active=1 WHERE id=? AND tenant_id=?', [proof.subscriber_id, tenantId]);
      if (proof.lead_id) {
        await convertLeadOfPayment({
          tenantId, leadId: proof.lead_id, db: conn,
          actor: req.user?.email || req.staffRecord?.name || 'payment-proof',
          reason: 'Lead converted after payment proof approval',
          metadata: { paymentProofId: proof.id, subscriberId: proof.subscriber_id },
        });
      }
      await conn.query(
        "UPDATE orders SET status='paid', transaction_id=?, paid_at=NOW(), updated_at=NOW() WHERE id=? AND tenant_id=?",
        [proof.id, proof.order_id, tenantId]
      );
      await enqueueFinanceEvent({
        tenantId, eventType: 'sync_lead_deal_value', refType: 'payment-proof', refId: proof.id,
        payload: { subscriberId: proof.subscriber_id },
      }, conn);
    }

    if (proof.payment_intent_id && proof.payment_attempt_id) {
      await settlePaymentAttempt(conn, {
        tenantId,
        intentId: proof.payment_intent_id,
        attemptId: proof.payment_attempt_id,
        approved: action === 'approve',
        paymentId: action === 'approve' ? `proof-${proof.id}` : null,
        failureCode: action === 'reject' ? 'PROOF_REJECTED' : null,
      });
    }

    await logFinancialAudit({
      entityType: 'payment_proof',
      entityId: proof.id,
      action: action === 'approve' ? 'approved' : 'rejected',
      oldData: { status: proof.status },
      newData: { status: newStatus, reviewer_note: reviewer_note || null },
      amount: proof.amount,
      actor: req.user?.email || 'system',
      tenantId,
      db: conn,
      strict: true,
    });

    await conn.commit();
    transactionStarted = false;
    if (action === 'approve') void trackPaidOrder(pool, { tenantId, orderId: proof.order_id });

    // Send WhatsApp notification to subscriber (best-effort, after commit)
    try {
      const [[sub]] = await pool.query('SELECT name, phone, email, firebase_uid FROM subscribers WHERE id = ? AND tenant_id=?', [proof.subscriber_id, tenantId]);
      // Lifecycle: email receipt on approval (whatsapp handled just below to avoid dup).
      if (action === 'approve' && sub?.email) {
        queuePaymentReceipt(req.tenantId, `proof-${proof.id}`);
      }
      if (sub?.phone) {
        const statusAr = action === 'approve' ? 'تم اعتماد' : 'تم رفض';
        const msg = action === 'approve'
          ? `✅ مرحباً ${sub.name || ''}، ${statusAr} إيصال دفعتك بمبلغ ${proof.amount} ${proof.currency || 'EGP'}. شكراً لك! 🎓`
          : `❌ مرحباً ${sub.name || ''}، ${statusAr} إيصال دفعتك بمبلغ ${proof.amount} ${proof.currency || 'EGP'}.${reviewer_note ? '\nالسبب: ' + reviewer_note : ''} يرجى التواصل معنا للمساعدة.`;
        // Queued, one per decision on this proof: the reviewer is not kept
        // waiting on the provider, and a failed send is retried.
        const recipient = require('../lib/phoneNumber').toDialable(sub.phone);
        const plain = () => require('../lib/outbox').enqueue({
          channel: 'whatsapp', recipient, tenantId: req.tenantId, refType: 'payment_proof', refId: proof.id,
          dedupeKey: `payment-proof-${action}:${proof.id}`, payload: { message: msg, category: 'payment' },
        });
        // An approval is told from the branch's own number while the owner has that on (lib/paymentConfirmedWhatsApp.js).
        if (recipient && action === 'approve') await require('../lib/paymentConfirmedWhatsApp').confirmPaymentByWhatsApp(req.tenantId, `proof-${proof.id}`, plain);
        else if (recipient) await plain();
      }
      // To the client's own sign-in, never to a room named by an email: anyone could sign up with that email unconfirmed (QA 56).
      if (sub?.firebase_uid) {
        publishRealtimeEvent('client:payment-updated', {
          status: newStatus,
          amount: proof.amount,
          currency: proof.currency || 'EGP',
          message: action === 'approve' ? 'تم اعتماد إيصال الدفع وتحديث حسابك.' : 'تم رفض إيصال الدفع. برجاء مراجعة الملاحظة.',
        }, { room: `user:${sub.firebase_uid}` }).catch(() => {});
      }
    } catch (notifyErr) {
      logger.warn('[payment-proof] WhatsApp notify failed:', notifyErr.message);
    }

    if (action === 'approve') {
      void notifyPaymentOutcome({
        outcome: 'approved', tenantId, subscriberId: proof.subscriber_id, amount: proof.amount, currency: proof.currency,
        actorId: req.staffRecord?.id, actorName: req.staffRecord?.name, kind: 'payment_proof',
      });
    }
    if (action === 'reject') {
      const [[client]] = await pool.query('SELECT name, client_code, assigned_cs_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [proof.subscriber_id, tenantId]).catch(() => [[null]]);
      await notifyPaymentRejected({
        tenantId, reason: rejectionReason, amount: proof.amount, currency: proof.currency,
        clientName: client?.name || proof.customer_name, clientCode: client?.client_code, subscriberId: proof.subscriber_id,
        assignedSalesId: proof.assigned_sales_id, assignedCsId: client?.assigned_cs_id,
        rejectedBy: req.staffRecord?.id, rejectedByName: req.staffRecord?.name, kind: 'payment_proof',
      });
    }
    res.json({ ok: true, status: newStatus });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  } finally { conn.release(); }
});

// Admin: get single payment proof image (with auth check)
router.get('/api/admin/payment-proofs/:id/image', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'confirm_transfers'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const [[row]] = await pool.query(
      'SELECT proof_image, proof_url, branch_id FROM payment_proofs WHERE id = ? AND tenant_id=?',
      [req.params.id, tenantIdFor(req)]
    );
    if (!row || (!row.proof_image && !row.proof_url)) return res.status(404).json({ error: 'No image' });
    if (!financialRecordMatches(scope, row)) return res.status(403).json({ error: 'Payment proof is outside your financial scope' });
    // A receipt on Drive is answered by its link; one kept in the bucket is read
    // back here, after the same checks, in the same shape (lib/storedFiles.js).
    const image = row.proof_image ? await readProofImage(row.proof_image) : null;
    if (!image && !row.proof_url) return res.status(404).json({ error: 'No image' });
    res.json({ image: image || null, url: row.proof_url || null });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});


module.exports = router;
