'use strict';
/**
 * Delete or correct a payment — managers only (lib/paymentCorrections.js).
 *
 *   DELETE /api/admin/payments/:id   { reason }
 *   PATCH  /api/admin/payments/:id   { reason, amount?, currency?, courseId?, courseExpected?,
 *                                      paymentMethod?, date?, note?, transactionId?, branch? }
 *
 * A new amount, currency or course is recorded as the corrected payment
 * through the ordinary path, then the old one is voided; a changed currency
 * needs the amount entered again in it.
 */
const { signerName } = require('../lib/staffNames');
const express = require('express');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'payment-corrections' });
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { dateOnlyInTimeZone } = require('../lib/dates');
const { createNotification } = require('../lib/notification');
const { canCorrectPayments, correctedBranchOf, voidPayment, editPaymentDetails } = require('../lib/paymentCorrections');
const { removePayment } = require('../lib/paymentRemoval');
const { normalizeBranch } = require('../lib/branches');
const { assertTransfersCover, linkTransfer } = require('../lib/incomingTransfers');
const { requireMoneyDeleteRight } = require('../lib/deleteRights');
const { requireAuth, requireAdminOrStaff, requirePermission, requireAnyPermission, requireSelfScope } = require('../middleware/auth');
const { hasPermission } = require('../constants/permissions');

const actorOf = req => signerName(req);

// The managers correct any payment. 19 Nov 2026, «خدمة العملاء تشوف ربط ورفض وتعديل»: customer service corrects a payment still waiting for review (never a confirmed one, never deletes).
const supportsWaiting = req => !canCorrectPayments(req) && String(req.staffRecord?.role || '').toLowerCase() === 'support';
function correctors(req, res, next) {
  if (canCorrectPayments(req) || supportsWaiting(req) || correctedBranchOf(req)) return next();
  return res.status(403).json({ error: 'تعديل الدفعات محتاج صلاحية «تصحيح الدفعات»', code: 'MANAGER_ONLY' });
}

function fail(res, error, where) {
  const status = error?.statusCode || error?.status;
  if (status && status < 500) return res.status(status).json({ error: error.message, code: error.code });
  logger.error(where, error);
  return res.status(500).json({ error: 'Internal server error' });
}

// 9 Dec 2026, the owner: the delete answered «حصل خطأ في السيرفر» and nobody could tell why. A removal is only the administration's, so its failure says which step stopped and why.
const REMOVAL_CAUSES = [
  [/void journal posting failed/i, 'قيد عكس الدفعة في الدفاتر ما اتسجلش — راجع دليل الحسابات والفترة المحاسبية'],
  [/deadlock|lock wait/i, 'الدفعة مشغولة بعملية تانية دلوقتي — جرّب تاني بعد ثواني'],
];
function failRemoval(res, error, where) {
  const status = error?.statusCode || error?.status;
  if (status && status < 500) return fail(res, error, where);
  logger.error(where, error);
  const known = REMOVAL_CAUSES.find(([pattern]) => pattern.test(String(error?.message || '')));
  return res.status(500).json({ error: `تعذّر مسح الدفعة: ${known ? known[1] : 'خطأ غير متوقع في السيرفر'}`, code: 'REMOVAL_FAILED', detail: String(error?.message || '').slice(0, 200) });
}

async function inTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

// The payments page lists website orders by the order's id; a confirmed order's
// money is the payments row it produced, found the way PATCH /admin/orders finds it.
async function paymentIdFor(conn, tenantId, id) {
  const [[direct]] = await conn.query('SELECT id FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [id, tenantId]);
  if (direct) return direct.id;
  const [[order]] = await conn.query('SELECT transaction_id FROM orders WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [id, tenantId]);
  if (!order?.transaction_id) return id;
  const [[twin]] = await conn.query(
    `SELECT id FROM payments WHERE tenant_id=? AND deleted_at IS NULL AND (id=? OR transaction_id=?)
      ORDER BY created_at DESC LIMIT 1`, [tenantId, order.transaction_id, order.transaction_id]);
  return twin ? twin.id : id;
}

router.delete('/api/admin/payments/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_financial'), requireMoneyDeleteRight, async (req, res) => {
  try {
    const result = await inTransaction(async conn => {
      const paymentId = await paymentIdFor(conn, req.tenantId, req.params.id);
      const voided = await removePayment(conn, { tenantId: req.tenantId, paymentId, actor: actorOf(req), actorEmail: req.user?.email, reason: req.body?.reason });
      if (paymentId !== req.params.id) {
        await conn.query('UPDATE orders SET deleted_at=NOW() WHERE id=? AND tenant_id=? AND deleted_at IS NULL', [req.params.id, req.tenantId]);
      }
      return voided;
    });
    res.json({ ok: true, ...result });
  } catch (error) { failRemoval(res, error, '[payments void]'); }
});

// The employee the accountant asked to correct a payment corrects it while it waits (4 Dec 2026, the owner); confirmed, it is closed to them.
// Everyone else passes the permission gate it is given, then the correctors' rule. Whoever corrects payments anyway (a manager, the accounts, a branch's own)
// keeps their own way and is not narrowed to the asked one (Ops review of 4 Dec: a manager asked about their own paid payment was locked out of it).
const isCorrector = req => req.isSuperAdmin === true
  || (['manage_financial', 'confirm_transfers'].some(permission => hasPermission(req.staffRecord, permission)) && (canCorrectPayments(req) || supportsWaiting(req) || Boolean(correctedBranchOf(req))));
const askedOr = permissionGate => async (req, res, next) => {
  try {
    if (!isCorrector(req) && await askedToEdit(req, req.params.id)) { req.correctsAsRecorder = true; return next(); }
  } catch (error) { return fail(res, error, '[payments correct gate]'); }
  return permissionGate(req, res, () => correctors(req, res, next));
};
router.patch('/api/admin/payments/:id', requireAuth, requireAdminOrStaff, askedOr(requireAnyPermission('manage_financial', 'confirm_transfers')), async (req, res) => {
  try {
    const body = req.body || {};
    const reason = String(body.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'اكتب سبب التعديل', code: 'REASON_REQUIRED' });
    const [[pay]] = await pool.query(
      `SELECT id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method, date, note,
              transaction_id, status, staff_id, is_installment, course_expected, branch, source, cert_type, certificate_request_id, item_title
         FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1`, [req.params.id, req.tenantId]);
    if (!pay) return res.status(404).json({ error: 'الدفعة مش موجودة', code: 'NOT_FOUND' });
    if (req.correctsAsRecorder && String(pay.status || '').toLowerCase() !== 'pending') {
      return res.status(403).json({ error: 'الدفعة اتأكدت — التعديل عليها اتقفل', code: 'CONFIRMED_LOCKED' });
    }
    // The asked employee corrects the payment where it is: moving it to another branch is the accounts'.
    if (req.correctsAsRecorder && body.branch && normalizeBranch(body.branch) !== normalizeBranch(pay.branch)) {
      return res.status(403).json({ error: 'نقل الدفعة لفرع تاني مش من صلاحيتك — اطلبه من الحسابات', code: 'BRANCH_LOCKED' });
    }
    if (supportsWaiting(req) && String(pay.status || '').toLowerCase() !== 'pending') {
      return res.status(403).json({ error: 'خدمة العملاء بتعدّل الدفعة وهي لسه مستنية المراجعة بس', code: 'SUPPORT_EDITS_WAITING_ONLY' });
    }
    // The Dokki manager corrects its own box's receipts, and leaves them in its branch.
    const ownBranch = correctedBranchOf(req);
    if (ownBranch && (normalizeBranch(pay.branch) !== ownBranch || (body.branch && normalizeBranch(body.branch) !== ownBranch))) {
      return res.status(403).json({ error: 'مدير الفرع بيعدّل إيصالات خزنة فرعه بس', code: 'OWN_BRANCH_ONLY' });
    }

    const currency = body.currency ? String(body.currency).toUpperCase() : pay.currency;
    const currencyChanged = currency !== pay.currency;
    const amount = body.amount !== undefined && body.amount !== '' ? Number(body.amount) : Number(pay.amount);
    if (currencyChanged && (body.amount === undefined || body.amount === '')) {
      return res.status(400).json({ error: 'غيّرت العملة — اكتب المبلغ المدفوع بالعملة الجديدة', code: 'AMOUNT_REQUIRED' });
    }
    const target = body.courseId === undefined ? null : String(body.courseId || '');
    const bundleId = target && target.startsWith('bundle:') ? target.slice(7) : (target === null ? pay.bundle_id : null);
    const courseId = target && !target.startsWith('bundle:') ? target : (target === null ? pay.course_id : null);
    const moneyChanged = currencyChanged || Math.abs(amount - Number(pay.amount)) > 0.001
      || (courseId || null) !== (pay.course_id || null) || (bundleId || null) !== (pay.bundle_id || null);

    if (!moneyChanged) {
      const result = await inTransaction(conn => editPaymentDetails(conn, {
        tenantId: req.tenantId, paymentId: pay.id, actor: actorOf(req), reason,
        changes: { paymentMethod: body.paymentMethod, date: body.date, note: body.note, transactionId: body.transactionId, branch: body.branch },
      }));
      return res.json({ ok: true, mode: 'edited', ...result });
    }

    // A certificate's payment stays on its request (1 Dec 2026): corrected without it, it was taken for a new certificate and refused, or opened a second one.
    // The course a certificate is for is the certificate's own («تعديل الشهادة»), never moved by correcting one of its payments.
    const certificateId = String(pay.payment_type || '').toUpperCase() === 'CERTIFICATE' ? pay.certificate_request_id : null;
    if (certificateId && target !== null && ((courseId || null) !== (pay.course_id || null) || (bundleId || null) !== (pay.bundle_id || null))) {
      const [[request]] = await pool.query('SELECT course_id, bundle_id FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1', [certificateId, req.tenantId]);
      if (request && (request.bundle_id || request.course_id) !== (bundleId || courseId)) {
        return res.status(409).json({ error: 'كورس الشهادة بيتغيّر من «تعديل الشهادة» نفسها، مش من الدفعة', code: 'CERTIFICATE_COURSE_IS_ITS_OWN' });
      }
    }

    // The transfers that confirmed it must still cover the new figure (and be in its currency): refused here before anything is recorded, and again under the lock below.
    await assertTransfersCover(pool, { tenantId: req.tenantId, paymentId: pay.id, newAmount: amount, newCurrency: currency });

    // A different payment: recorded the way every payment is, then the old one voided.
    const keepsTxn = Boolean(pay.transaction_id) && (body.transactionId === undefined || body.transactionId === pay.transaction_id);
    const sameItemSamePrice = !currencyChanged && (courseId || null) === (pay.course_id || null) && (bundleId || null) === (pay.bundle_id || null);
    const expected = body.courseExpected !== undefined && body.courseExpected !== ''
      ? Number(body.courseExpected)
      : (!certificateId && sameItemSamePrice && pay.course_expected != null ? Number(pay.course_expected) : undefined);
    const payment = {
      amount, currency,
      paymentType: String(pay.payment_type || 'OTHER').toLowerCase(),
      courseId: courseId || undefined, bundleId: bundleId || undefined,
      paymentMethod: body.paymentMethod !== undefined ? body.paymentMethod : pay.payment_method,
      // A transaction number is unique: the old row holds it until it is voided, then it moves (below).
      transactionId: keepsTxn ? undefined : (body.transactionId || undefined),
      date: body.date || dateOnlyInTimeZone(new Date(pay.date)),
      note: [body.note !== undefined ? body.note : pay.note, `تصحيح لدفعة ${pay.id}: ${reason}`].filter(Boolean).join(' | ').slice(0, 2000),
      isInstallment: Boolean(pay.is_installment),
      ...(expected !== undefined ? { courseExpected: expected } : {}),
      staffId: pay.staff_id || undefined,
      status: String(pay.status || 'paid').toLowerCase() === 'pending' ? 'pending' : 'paid',
      branch: body.branch ? (normalizeBranch(body.branch) || pay.branch || undefined) : (pay.branch || undefined),
      certType: pay.cert_type || undefined,
      ...(certificateId ? { certId: certificateId } : {}),
      itemTitle: pay.item_title || undefined,
    };
    // Recorded the way every payment is (routes/subscriber-payments.js recordPayment answers { status, body }, A2).
    const { recordPayment } = require('./subscriber-payments');
    // Inherits the request (auth, tenant, staff, req.get) with the corrected payment as its body.
    const asRecording = Object.create(req);
    asRecording.body = { subscriber_id: pay.subscriber_id, payment };
    // A correction is not a new booking: nobody is told of it as one.
    asRecording.isPaymentCorrection = true;
    // Its original is voided in the same transaction, so it does not count against what is left on the item (routes/subscriber-payments.js).
    asRecording.replacing = { courseId: pay.course_id || null, bundleId: pay.bundle_id || null, currency: pay.currency, amount: pay.amount, status: pay.status,
      day: (pay.date ? dateOnlyInTimeZone(new Date(pay.date)) : null) };
    // One transaction: the original is locked (SELECT … FOR UPDATE) before anything is decided, the corrected payment is written, the original voided and the
    // transfers moved — all or nothing. A confirmation or a second correction at the same moment waits for the lock, then finds the payment changed.
    let confirmedBy = [];
    asRecording.beforeRecordInTransaction = async conn => {
      const [[locked]] = await conn.query(
        `SELECT status, amount, currency, course_id, bundle_id, transaction_id FROM payments
          WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE`, [pay.id, req.tenantId]);
      const same = locked && String(locked.status || '').toLowerCase() === String(pay.status || '').toLowerCase()
        && Math.abs(Number(locked.amount) - Number(pay.amount)) < 0.001 && locked.currency === pay.currency
        && (locked.course_id || null) === (pay.course_id || null) && (locked.bundle_id || null) === (pay.bundle_id || null)
        && (locked.transaction_id || null) === (pay.transaction_id || null);
      if (!same) {
        throw Object.assign(new Error('الدفعة دي اتغيرت أو اتأكدت من حد تاني — حدّث الصفحة وراجعها قبل ما تصححها'), { statusCode: 409, code: 'PAYMENT_CHANGED' });
      }
      confirmedBy = await assertTransfersCover(conn, { tenantId: req.tenantId, paymentId: pay.id, newAmount: amount, newCurrency: currency });
    };
    asRecording.afterRecordInTransaction = async (conn, newId) => {
      // The payment's inquiries and answers move to the corrected payment, so the thread (and an open edit request) stays on the row under review.
      if (newId) await conn.query('UPDATE staff_messages SET payment_id=? WHERE tenant_id=? AND payment_id=?', [newId, req.tenantId, pay.id]);
      await voidPayment(conn, { tenantId: req.tenantId, paymentId: pay.id, actor: actorOf(req), reason: `اتعدّلت: ${reason}` });
      // The corrected payment is confirmed by the same transfers the old one was (all of them, voiding freed them). Linked as any payment is: a smaller
      // corrected amount leaves the rest of the last transfer free, one it no longer needs is free whole, and a bigger one that they do not cover was refused above.
      if (newId && confirmedBy.length) {
        await linkTransfer(conn, {
          tenantId: req.tenantId, paymentId: newId, link: { transferIds: confirmedBy.map(row => row.id) }, actor: { id: req.staffRecord?.id, name: actorOf(req) } });
      }
      if (keepsTxn && newId) {
        await conn.query('UPDATE payments SET transaction_id=NULL WHERE id=? AND tenant_id=?', [pay.id, req.tenantId]);
        await conn.query('UPDATE payments SET transaction_id=? WHERE id=? AND tenant_id=?', [pay.transaction_id, newId, req.tenantId]);
      }
    };
    const recorded = await recordPayment(asRecording);
    if (recorded.status >= 400 || !recorded.body) {
      return res.status(recorded.status || 500).json(recorded.body || { error: 'تعذر تسجيل الدفعة المصححة' });
    }
    const newId = recorded.body.id || null;
    res.json({ ok: true, mode: 'replaced', oldId: pay.id, newId, result: recorded.body });
  } catch (error) { fail(res, error, '[payments correct]'); }
});

// «زر جمب الربط والرفض … يبعت استفسار او طلب تعديل ويظهر في الرسايل للموظف وبردو للمحاسب لما يرد عليه» (3 Dec 2026): a private message on the thread of the
// employee who recorded the payment (staff_messages, as «رسالة خاصة»), with the accountant as its author, so the employee's «رد» (scope reply:<id>) lands on the
// accountant's own thread.
const INQUIRY_KINDS = { question: 'استفسار عن دفعة', edit: 'طلب تعديل دفعة' };
router.post('/api/admin/payments/:id/inquiry', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), async (req, res) => {
  try {
    const text = String(req.body?.body || '').trim();
    const kind = INQUIRY_KINDS[req.body?.kind] ? req.body.kind : 'question';
    if (!text) return res.status(400).json({ error: 'اكتب الاستفسار', code: 'BODY_REQUIRED' });
    if (text.length > 2000) return res.status(400).json({ error: 'الرسالة طويلة', code: 'BODY_TOO_LONG' });
    const [[pay]] = await pool.query(
      `SELECT p.id, p.staff_id, p.amount, p.currency, p.receipt_no, p.date, s.name AS client_name, s.client_code
         FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.id=? AND p.tenant_id=? AND p.deleted_at IS NULL LIMIT 1`, [req.params.id, req.tenantId]);
    if (!pay) return res.status(404).json({ error: 'الدفعة مش موجودة', code: 'NOT_FOUND' });
    const [[employee]] = await pool.query('SELECT id, name FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [pay.staff_id || '', req.tenantId]);
    if (!employee) return res.status(409).json({ error: 'الدفعة دي مالهاش موظف متسجل عليها يتبعت له', code: 'NO_RECORDER' });
    const author = req.staffRecord || null;
    const label = `${INQUIRY_KINDS[kind]} — ${pay.client_name || 'عميل'}${pay.client_code ? ` (${pay.client_code})` : ''}`;
    const body = `${INQUIRY_KINDS[kind]}: ${Number(pay.amount)} ${pay.currency || 'EGP'}${pay.receipt_no ? ` — إيصال ${pay.receipt_no}` : ''} — ${pay.client_name || ''}${pay.client_code ? ` ${pay.client_code}` : ''}
${text}`;
    const broadcastId = uuidv4();
    const messageId = uuidv4();
    // Every row of it names the payment and the kind of ask (migration 468): the payment's history is read from them, and an «edit» ask lets the employee
    // correct it while it waits (askedToEdit below). An owner's account has no staff row: author_user says who asked, so the employee can answer.
    const authorUser = author?.id ? null : String(req.user?.email || req.user?.uid || '').slice(0, 191) || null;
    await pool.query(
      `INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, broadcast_id, broadcast_label, body, payment_id, inquiry_kind, author_user)
       VALUES (?,?,?,?,?, 'peer_broadcast', ?,?,?,?,?,?)`, [messageId, req.tenantId, employee.id, author?.id || null, actorOf(req), broadcastId, label, body, pay.id, kind, authorUser]);
    // The accountant's own copy: what was asked shows on its thread, and the answer comes under it.
    if (author?.id && author.id !== employee.id) {
      await pool.query(
        `INSERT INTO staff_messages (id, tenant_id, staff_id, author_staff_id, author_name, direction, broadcast_id, broadcast_label, body, payment_id, inquiry_kind)
         VALUES (?,?,?,?,?, 'from_staff', ?,?,?,?,?)`, [uuidv4(), req.tenantId, author.id, author.id, actorOf(req), broadcastId, `لـ ${employee.name} — ${label}`, body, pay.id, kind]);
    }
    await createNotification('info', `${INQUIRY_KINDS[kind]} من ${actorOf(req)}`, body.slice(0, 180), { broadcastId, paymentId: pay.id, tab: 'messages' }, req.tenantId, employee.id).catch(() => {});
    res.json({ ok: true, to: employee.name, messageId });
  } catch (error) { fail(res, error, '[payments inquiry]'); }
});

// The payment's own thread (4 Dec 2026, the owner): every inquiry and edit request sent about it and every answer, oldest first, one line each (the asker's own
// copy of a question is the same message, so a question is listed once).
// A staff record (or the owner) is needed; who of them may read it is the reviewer or the payment's recorder, decided below.
router.get('/api/admin/payments/:id/inquiries', requireAuth, requireAdminOrStaff, requireSelfScope, async (req, res) => {
  try {
    const [[pay]] = await pool.query('SELECT id, staff_id, status FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [req.params.id, req.tenantId]);
    if (!pay) return res.status(404).json({ error: 'الدفعة مش موجودة', code: 'NOT_FOUND' });
    const reviewer = req.isSuperAdmin === true || ['manage_financial', 'confirm_transfers'].some(permission => hasPermission(req.staffRecord, permission));
    if (!reviewer && !(req.staffRecord?.id && String(req.staffRecord.id) === String(pay.staff_id || ''))) {
      return res.status(403).json({ error: 'مش مسموح لك تشوف رسايل الدفعة دي', code: 'FORBIDDEN' });
    }
    const [rows] = await pool.query(
      `SELECT id, broadcast_id, author_name, author_staff_id, direction, inquiry_kind, reply_to_id, body, created_at
         FROM staff_messages WHERE tenant_id=? AND payment_id=? ORDER BY created_at, reply_to_id IS NOT NULL, id LIMIT 200`, [req.tenantId, pay.id]);
    const seen = new Set();
    const items = [];
    for (const row of rows) {
      // A question's copies share its broadcast; an answer's two copies (the writer's and the asker's) share who wrote it, when and what — so every answer is listed.
      const key = row.reply_to_id ? `r:${row.reply_to_id}:${row.author_staff_id || ''}:${new Date(row.created_at).getTime()}:${row.body}` : `q:${row.broadcast_id || row.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ id: row.id, kind: row.reply_to_id ? 'reply' : (row.inquiry_kind || 'question'), author: row.author_name || '', body: row.body, at: row.created_at });
    }
    res.set('Cache-Control', 'private, no-store');
    res.json({ items, status: pay.status, editOpen: String(pay.status || '').toLowerCase() === 'pending' && rows.some(row => row.inquiry_kind === 'edit') });
  } catch (error) { fail(res, error, '[payments inquiries]'); }
});

/** Did the accountant ask this employee to correct this payment (an «edit» inquiry on it, to them)? Only while it waits for review is it theirs to correct. */
async function askedToEdit(req, paymentId) {
  const me = String(req.staffRecord?.id || '');
  if (!me) return false;
  const [[row]] = await pool.query(
    `SELECT 1 AS yes FROM staff_messages m JOIN payments p ON p.id = m.payment_id AND p.tenant_id = m.tenant_id
      WHERE m.tenant_id=? AND m.payment_id=? AND m.staff_id=? AND m.inquiry_kind='edit' AND m.direction='peer_broadcast' AND COALESCE(m.author_staff_id, '') <> m.staff_id
        AND p.staff_id=? AND p.deleted_at IS NULL LIMIT 1`, [req.tenantId, paymentId, me, me]);
  return Boolean(row);
}

// The payment as its recorder corrects it after an edit request (GET for the correction dialog).
router.get('/api/staff/me/payments/:id', requireAuth, requireAdminOrStaff, requireSelfScope, async (req, res) => {
  try {
    if (!await askedToEdit(req, req.params.id)) return res.status(403).json({ error: 'مفيش طلب تعديل ليك على الدفعة دي', code: 'NOT_ASKED' });
    const [[pay]] = await pool.query(
      `SELECT p.id, p.subscriber_id, p.course_id, p.bundle_id, p.amount, p.currency, p.payment_method, p.date, p.note, p.transaction_id, p.status, p.branch,
              s.name AS client_name FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.id=? AND p.tenant_id=? AND p.deleted_at IS NULL LIMIT 1`, [req.params.id, req.tenantId]);
    if (!pay) return res.status(404).json({ error: 'الدفعة مش موجودة', code: 'NOT_FOUND' });
    res.json({ payment: pay });
  } catch (error) { fail(res, error, '[staff payment]'); }
});

module.exports = router;
module.exports.askedToEdit = askedToEdit;
