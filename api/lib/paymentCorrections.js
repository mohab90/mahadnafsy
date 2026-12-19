'use strict';

const { syncCertificateRequest } = require('./certificatePayments');
const { syncLeadDealValue } = require('./leadDealValue');
const { assertBranchCurrency } = require('./branchCurrency');
/**
 * Correcting a payment entered by mistake: «مش بقدر امسح دفعه لعميل ولما حبيت
 * اغيرها ضاف التغيير كانه دفعه جديدة … تغيير او مسح دفعه او تغيير كورس لازم يكون
 * من المدير فقط».
 *
 * There was no way to do either. The only delete refused any paid payment (the
 * books must keep its trace), and «changing» one meant recording it again, so
 * the client owed nothing and had paid twice.
 *
 * Voiding keeps the trace and undoes the effects, the way a refund does but
 * without money going back — because none really came in:
 *   - a journal entry reversing exactly the lines the payment posted,
 *   - its commission and instructor share cancelled (clawed back if paid),
 *   - the course closed again when nothing else pays for it,
 *   - the booking bonuses cancelled when it was the item's only payment,
 *   - the row archived (deleted_at) with who and why, in the payment audit.
 *
 * Editing changes the method, date, note and transaction number in place. A
 * different amount, currency or course is a different payment: the corrected
 * one is recorded through the same path as any payment (commission, books and
 * access follow it), then the old one is voided.
 *
 * Who corrects (canCorrectPayments): the owner, ADMIN, MANAGER and — 3 Dec 2026, «افتح لحساب المحاسب انه يعمل تعديل علي الدفعه» — the ACCOUNTANT; the Dokki manager
 * corrects the receipts of its own box («الايصالات بتاعت الخزنة الدقى … لو فى كورس مرفوع مكان كورس او قيمة الفلوس هاتتعدل»), a Dokki payment only (canCorrectBranchPayment).
 */
const { pool } = require('./db');
const { insertNotification, settleWaitingNotifications } = require('./notification');
const { postJournalEntry, logPaymentAudit, logFinancialAudit } = require('./finance');
const { creditInvoicesOfPayment } = require('./financialDocuments');
const { netPaymentLines, mirrorOf } = require('./paymentJournalNet');
const { assertWritable, closedPeriodFor } = require('./periodLock');
const { optionalStep, ignoreUnlessFatal } = require('./optionalStep');
const { itemRemaining, planFollowsMoney } = require('./planFollowsMoney');
const { itemOffClient, certificatesText } = require('./itemOffClient');
const { logClientEvent } = require('./clientHistory');
const { normalizeBranch, branchIdForBranch } = require('./branches');
const { dateOnlyInTimeZone } = require('./dates');
const { clawBackPaidCommission, rejectRetentionBonus, revokeAccessWithoutOtherGrant } = require('./refunds');
const { resolvePaymentAccess, accessModeOf, paidRatioOf } = require('./paymentEntitlementAccess');
const { grantCourseEntitlement } = require('./entitlements');
const { agreedPrice, isItemPaymentType } = require('./agreedPrice');

// A payment once recorded is changed (its amount, method, date, course, branch) by the management only: the owner, an ADMIN and a MANAGER account (17 Dec 2026,
// the owner: «ازاي موظف يقدر يعدل الفواتير بعد رفعها؟ دي صلاحيه الادارة فقط»). The accounts, the Dokki manager, customer service and an employee asked to
// correct their own payment used to change it themselves; they now ask (POST /api/admin/payments/:id/inquiry) and the management corrects. Confirming or
// refusing a payment waiting for review is the review itself, not a correction, and stays with the accounts.
const CORRECTING_ROLES = new Set(['admin', 'manager']);

/** Any payment: the owner and the management. */
function canCorrectPayments(req) {
  return Boolean(req.isSuperAdmin || CORRECTING_ROLES.has(String(req.staffRecord?.role || '').toLowerCase()));
}

/** No branch corrects its own receipts any more (17 Dec 2026): null for everyone, kept for the callers that ask. */
function correctedBranchOf() {
  return null;
}

const refuse = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });

// Grants the payments made, so a correction may take them back down. An admin's own
// grant (any other source) is a decision, and is left as it is.
const RECOMPUTABLE_SOURCES = new Set([
  'manual_payment', 'payment_proof', 'manual_order_payment', 'payment_status_review', 'paymob', 'payment_correction',
]);

/**
 * The access the item's remaining paid payments open, once one is voided.
 *
 * A correction from 5,000 to 500 records the 500 first and then voids the
 * 5,000; the 500 was measured with the 5,000 still counted (5,500 of 5,000,
 * full), and voiding took nothing back while another payment remained —
 * entitlements never lower a payment-driven grant (lib/entitlements.js). The
 * same held for a voided instalment. Recomputed here, under its own source so
 * that guard does not hold the old access in place.
 */
async function recomputeItemAccess(conn, { tenantId, pay, actor }) {
  if (!pay.subscriber_id || (!pay.course_id && !pay.bundle_id) || !isItemPaymentType(pay.payment_type)) return;
  const courseId = pay.course_id || null;
  const bundleId = pay.bundle_id || null;
  const [[latest]] = await conn.query(
    `SELECT id, amount, currency, course_expected FROM payments
      WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status IN ('paid','confirmed') AND amount > 0
        AND (payment_type IS NULL OR payment_type IN ('COURSE','BUNDLE','OTHER'))
        AND course_id <=> ? AND bundle_id <=> ?
      ORDER BY date DESC, created_at DESC LIMIT 1`,
    [tenantId, pay.subscriber_id, courseId, bundleId]);
  if (!latest) return; // nothing left: revokeAccessWithoutOtherGrant has closed it
  const expected = Number(latest.course_expected) > 0
    ? Number(latest.course_expected)
    : await agreedPrice(conn, { tenantId, subscriberId: pay.subscriber_id, courseId, bundleId, currency: latest.currency });
  // No price to measure against: leave the access as it was granted.
  if (!(Number(expected) > 0)) return;
  const resolved = await resolvePaymentAccess({
    db: conn, tenantId, subscriberId: pay.subscriber_id, courseId, bundleId,
    currentPaymentId: latest.id, currentAmount: latest.amount, currency: latest.currency,
    expectedAmount: expected, lenient: true,
  });
  let courseIds = courseId && !bundleId ? [courseId] : [];
  if (bundleId) {
    const [rows] = await conn.query('SELECT course_id FROM bundle_courses WHERE tenant_id=? AND bundle_id=?', [tenantId, bundleId]);
    courseIds = rows.map(row => row.course_id);
  }
  for (const id of [...new Set(courseIds)]) {
    const [[enrolment]] = await conn.query(
      `SELECT status, entitlement_source, branch_id FROM enrollments
        WHERE tenant_id=? AND subscriber_id=? AND course_id=? LIMIT 1`, [tenantId, pay.subscriber_id, id]);
    if (!enrolment || enrolment.status !== 'active' || !RECOMPUTABLE_SOURCES.has(String(enrolment.entitlement_source || ''))) continue;
    await grantCourseEntitlement({
      tenantId, subscriberId: pay.subscriber_id, courseId: id, bundleId,
      accessType: accessModeOf(resolved), paidRatio: paidRatioOf(resolved), lectureLimit: null,
      branchId: enrolment.branch_id || null, source: 'payment_correction', actor,
    }, conn);
  }
}

/** Void one payment inside the caller's transaction. */
async function voidPayment(conn, { tenantId, paymentId, actor, reason }) {
  const why = String(reason || '').trim().slice(0, 300);
  if (!why) throw refuse(400, 'اكتب سبب المسح', 'REASON_REQUIRED');
  const [[pay]] = await conn.query(
    `SELECT id, subscriber_id, course_id, bundle_id, amount, amount_egp, currency, payment_type, status,
            branch, branch_id, date, DATE_FORMAT(date, '%Y-%m-%d') AS date_ymd, receipt_no, certificate_request_id, source
       FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE`, [paymentId, tenantId]);
  if (!pay) throw refuse(404, 'الدفعة مش موجودة أو اتمسحت قبل كده', 'NOT_FOUND');
  // Gone: its «waiting for review» notifications go with it, in the same transaction (lib/notification.js).
  // Never the reason a void fails: the bell is tidied, the money decision stands.
  await optionalStep(settleWaitingNotifications(conn, { tenantId, paymentId }), 0);
  // A refund's own row (lib/refunds.js insertRefundRow): voided alone, the refund record and its request stayed granted and the payment it came from could
  // never be voided again (HAS_REFUND) — 2 Dec 2026 live test. Money that left the box is not taken back by deleting its line.
  if (String(pay.source || '') === 'refund' || Number(pay.amount) < 0) {
    throw refuse(409, 'ده صف استرداد — الفلوس خرجت من الخزنة فعلاً ومينفعش يتمسح لوحده. لو العميل رجّع الفلوس، سجّلها دفعة جديدة.', 'REFUND_ROW');
  }
  const status = String(pay.status || '').toLowerCase();
  if (status === 'refunded') throw refuse(409, 'الدفعة دي اتعملها استرداد — مينفعش تتمسح', 'REFUNDED');
  const [[refunded]] = await conn.query(
    `SELECT COUNT(*) AS n FROM refunds WHERE tenant_id=? AND payment_id=? AND status IN ('approved','done')`, [tenantId, paymentId]);
  // Read, never assumed: a failed check read «no refund» and let a refunded payment be voided (7 Dec 2026 review, B4).
  if (Number(refunded.n) > 0) throw refuse(409, 'الدفعة دي عليها استرداد — اعمل الاسترداد بدل المسح', 'HAS_REFUND');

  const today = dateOnlyInTimeZone();
  const wasPaid = ['paid', 'confirmed'].includes(status);
  // A fee or commission this payment earned that a payroll run already holds stays on its payslip when the payment goes: cancel the run first (15 Nov 2026).
  if (wasPaid) {
    const [[held]] = await conn.query(
      `SELECT COUNT(*) AS n, MIN(r.month) AS month, MIN(r.year) AS year FROM payroll_runs r WHERE r.tenant_id=? AND r.status <> 'CANCELLED' AND r.id IN (
        SELECT payroll_run_id FROM instructor_fees WHERE source_payment_id=? AND tenant_id=? AND status='included_in_payroll'
        UNION SELECT payroll_run_id FROM crm_commissions WHERE payment_id=? AND tenant_id=? AND status='INCLUDED_IN_PAYROLL')`, [tenantId, paymentId, tenantId, paymentId, tenantId]);
    if (Number(held.n) > 0) throw refuse(409, `عمولة أو أتعاب الدفعة دي داخلة في مسير مرتبات ${held.month}/${held.year} — الغي المسير الأول وبعدين امسح الدفعة`, 'IN_PAYROLL_RUN');
  }
  // A closed month keeps its figures: every report reads the payments table, so deleting one of its payments rewrote a month already handed over
  // while its books stayed as they were (7 Dec 2026 review, L1). Money that has to go back from a closed month goes back as a refund, dated today.
  if (wasPaid && await closedPeriodFor(pay.date_ymd, conn, tenantId)) {
    throw refuse(409, `شهر ${String(pay.date_ymd).slice(0, 7)} مقفول — الدفعة مينفعش تتمسح منه. لو الفلوس رجعت للعميل اعمل استرداد (هيتسجل بتاريخ النهارده)، أو افتح الشهر الأول.`, 'PERIOD_CLOSED');
  }
  let journalId = null;
  if (wasPaid) {
    await assertWritable(today, conn, tenantId);
    // What the payment still holds in the books, the other way round — once, however many times it was confirmed (lib/paymentJournalNet.js).
    const held = await netPaymentLines(conn, tenantId, paymentId);
    const [[alreadyVoided]] = await conn.query(
      "SELECT id FROM journal_entries WHERE tenant_id=? AND ref_type='payment_void' AND ref_id=? LIMIT 1", [tenantId, paymentId]);
    if (held.lines.length && !alreadyVoided) {
      // A payment that should never have been recorded comes out of the day it was booked on, so that day's, month's and the cockpit's revenue are what they would
      // have been without it: dated today, a back-dated payment's reversal put December at −500,000 (2 Dec 2026 live test). A closed period keeps its books, so
      // the reversal of a payment booked in one falls today.
      const booked = held.entryDate;
      const voidDate = booked && booked <= today && !(await closedPeriodFor(booked, conn, tenantId)) ? booked : today;
      journalId = await postJournalEntry('payment_void', paymentId, voidDate,
        `إلغاء دفعة اتسجلت بالغلط ${pay.amount} ${pay.currency || 'EGP'} — ${why}`,
        mirrorOf(held.lines),
        actor, conn, tenantId, { branch: pay.branch || null, branchId: pay.branch_id || null });
      if (!journalId) throw new Error('void journal posting failed');
    }
    await conn.query(
      `UPDATE crm_commissions SET status='CANCELLED', note=CONCAT(COALESCE(note,''),' | اتلغت مع مسح الدفعة')
        WHERE payment_id=? AND tenant_id=? AND status IN ('PENDING','INCLUDED_IN_PAYROLL')`, [paymentId, tenantId]);
    await clawBackPaidCommission(conn, { tenantId, paymentId, share: 1, actor, refundDate: today, reason: why });
    await conn.query(
      `UPDATE instructor_fees SET status='rejected', note=CONCAT(COALESCE(note,''),' | اتلغت مع مسح الدفعة')
        WHERE source_payment_id=? AND tenant_id=? AND status IN ('pending','approved','included_in_payroll')`, [paymentId, tenantId]);
    await rejectRetentionBonus(conn, { tenantId, paymentId });
  }

  // The item's instalment plans give back what this payment paid on them (lib/planFollowsMoney.js), read before and after it goes.
  const planItem = wasPaid && isItemPaymentType(pay.payment_type) && (pay.course_id || pay.bundle_id)
    ? { tenantId, subscriberId: pay.subscriber_id, courseId: pay.bundle_id ? null : pay.course_id, bundleId: pay.bundle_id || null } : null;
  const planBefore = planItem ? await itemRemaining(conn, planItem) : null;

  await conn.query(
    `UPDATE payments SET deleted_at=NOW(),
        note=CONCAT(COALESCE(note,''), IF(note IS NULL OR note='', '', ' | '), ?)
      WHERE id=? AND tenant_id=?`, [`اتمسحت بواسطة ${actor}: ${why}`.slice(0, 400), paymentId, tenantId]);
  if (planItem) {
    await planFollowsMoney(conn, { ...planItem, before: planBefore, voided: { id: paymentId, amount: Number(pay.amount), currency: pay.currency || 'EGP' }, today });
  }
  await conn.query('UPDATE orders SET deleted_at=NOW() WHERE id=? AND tenant_id=? AND deleted_at IS NULL', [paymentId, tenantId]);
  // Its invoice is cancelled by a credit note, in the same transaction: the money is no longer the client's payment, so the invoice no longer stands
  // (lib/financialDocuments.js creditInvoicesOfPayment). A correction voids the payment it replaces here too, so the money keeps one invoice.
  const creditNotes = await creditInvoicesOfPayment(conn, { tenantId, paymentId, reason: 'payment_void', actor });
  // The transfer it was confirmed against is free again — it stayed «linked» to
  // a payment that no longer exists, and nothing else could use the money.
  await require('./incomingTransfers').releaseTransfer(conn, { tenantId, paymentId });

  // A certificate, carnet, book or consultation names a course without being its money: taking it back leaves the course as it is.
  if (wasPaid && isItemPaymentType(pay.payment_type)) {
    // After the row is archived, so it no longer counts as the course's grant.
    await revokeAccessWithoutOtherGrant(conn, { tenantId, pay, actor });
    // And when other payments are left, the access is what they pay for.
    await recomputeItemAccess(conn, { tenantId, pay, actor });
    const itemId = pay.bundle_id || pay.course_id;
    if (itemId) {
      const [[other]] = await conn.query(
        `SELECT id FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status IN ('paid','confirmed')
            AND (payment_type IS NULL OR payment_type IN ('COURSE','BUNDLE','OTHER'))
            AND (course_id=? OR bundle_id=?) LIMIT 1`, [tenantId, pay.subscriber_id, itemId, itemId]);
      if (!other) {
        // The booking bonuses were for booking this item; with no payment left, there is no booking.
        await conn.query(
          `UPDATE crm_commissions SET status='CANCELLED', note=CONCAT(COALESCE(note,''),' | اتلغت مع مسح الدفعة')
            WHERE tenant_id=? AND payment_id IN (?, ?) AND status IN ('PENDING','INCLUDED_IN_PAYROLL')`,
          [tenantId, `booking:sales:${pay.subscriber_id}:${itemId}`.slice(0, 100), `booking:service:${pay.subscriber_id}:${itemId}`.slice(0, 100)]);
        await conn.query(
          `UPDATE instructor_fees SET status='rejected' WHERE tenant_id=? AND source_key=? AND status IN ('pending','approved')`,
          [tenantId, `booking:${pay.subscriber_id}:${itemId}`]);
        // The item is off the client: its plan asks for nothing more, and a certificate request for it nothing was paid on goes (lib/itemOffClient.js, 18 Dec 2026 live test).
        const off = await itemOffClient(conn, { tenantId, subscriberId: pay.subscriber_id, courseId: pay.bundle_id ? null : pay.course_id, bundleId: pay.bundle_id || null, today });
        if (off.closed.length || off.removedCertificates.length || off.flaggedCertificates.length) {
          await logClientEvent(conn, {
            tenantId, subscriberId: pay.subscriber_id, action: 'item_off_by_payment_delete', actor,
            label: `الكورس اتشال مع مسح آخر دفعة ليه${off.closed.length ? ` · اتقفلت خطة الأقساط (${off.closed.length} قسط مفتوح)` : ''}${certificatesText(off)}`,
          }).catch(ignoreUnlessFatal);
        }
      }
    }
  }

  // A certificate's paid amount follows the payments that are left, not the ones ever recorded.
  if (pay.certificate_request_id) await syncCertificateRequest(conn, tenantId, pay.certificate_request_id, { takeBackUnpaid: true });
  if (wasPaid) await syncLeadDealValue(conn, pay.subscriber_id, tenantId);

  await logPaymentAudit(paymentId, 'void', pay.status, null, pay.amount, pay.subscriber_id, actor, tenantId, conn, true);
  await logFinancialAudit({
    entityType: 'payment', entityId: paymentId, action: 'void',
    oldData: { amount: Number(pay.amount), currency: pay.currency, status: pay.status, date: pay.date }, newData: { reason: why },
    amount: Number(pay.amount_egp) || Number(pay.amount) || 0, actor, tenantId, db: conn,
  }).catch(ignoreUnlessFatal);
  // A numbered receipt that is voided leaves a hole in the branch's sequence: the managers are
  // told which one, in the same transaction (lib/receiptNumbers.js, GET /api/admin/receipts/gaps).
  if (pay.receipt_no) {
    await insertNotification(conn, 'payment', '⚠️ إيصال اتمسح من التسلسل',
      `إيصال رقم ${pay.receipt_no} (${pay.branch === 'TAGAMOA' ? 'التجمع' : 'الدقي'}) — ${Number(pay.amount)} ${pay.currency || 'EGP'} اتمسح بواسطة ${actor}: ${why}`,
      { receiptNo: pay.receipt_no, branch: pay.branch, paymentId, reason: why, tab: 'orders' }, tenantId, null).catch(ignoreUnlessFatal);
  }
  return { voided: true, journalId, subscriberId: pay.subscriber_id, creditNote: creditNotes.length ? creditNotes[creditNotes.length - 1].document_number : null };
}

/** Method, date, note, transaction number — the parts of a payment that are not its money. */
async function editPaymentDetails(conn, { tenantId, paymentId, actor, reason, changes }) {
  const [[pay]] = await conn.query(
    `SELECT id, subscriber_id, payment_method, date, note, transaction_id, status, amount, currency, branch, branch_id, receipt_no
       FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE`, [paymentId, tenantId]);
  if (!pay) throw refuse(404, 'الدفعة مش موجودة', 'NOT_FOUND');
  const sets = []; const params = []; const before = {}; const after = {};
  const put = (column, value) => { sets.push(`${column}=?`); params.push(value); before[column] = pay[column]; after[column] = value; };
  if (changes.paymentMethod !== undefined) put('payment_method', String(changes.paymentMethod || '').slice(0, 100) || null);
  if (changes.transactionId !== undefined) {
    const reference = require('./transactionReference').cleanReference(changes.transactionId);
    // A number the payment already holds is left alone; a different one must not be on another payment.
    if (reference !== pay.transaction_id) await require('./transactionReference').assertReferenceFree(conn, { tenantId, reference, excludePaymentId: paymentId });
    put('transaction_id', reference);
  }
  if (changes.note !== undefined) put('note', String(changes.note || '').slice(0, 2000) || null);
  // «محتاجين نعدل الفرع لانه بيحصل غلط»: the branch the money was taken at. The vault, the branch P&L and the
  // branch's accounts read this column, and so does the journal entry the payment posted.
  let newBranch = null;
  if (changes.branch !== undefined) {
    const wanted = normalizeBranch(changes.branch);
    if (!wanted) throw refuse(400, 'الفرع مش معروف', 'BAD_BRANCH');
    if (wanted !== normalizeBranch(pay.branch)) {
      // A numbered receipt belongs to its branch's sequence: moving it would leave a hole in one and a clash in the other.
      if (pay.receipt_no) throw refuse(400, 'الدفعة دي ليها إيصال مرقّم من فرعها — امسحها وسجّلها تاني في الفرع الصح', 'RECEIPT_BRANCH');
      assertBranchCurrency(wanted, pay.currency);
      newBranch = { branch: wanted, branchId: branchIdForBranch(wanted) };
      put('branch', newBranch.branch);
      put('branch_id', newBranch.branchId);
    }
  }
  let newDate = null;
  if (changes.date !== undefined) {
    newDate = String(changes.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) throw refuse(400, 'التاريخ مش صحيح', 'BAD_DATE');
    const oldDate = dateOnlyInTimeZone(new Date(pay.date));
    if (newDate !== oldDate) {
      // Both periods have to be open: the money leaves one and lands in the other.
      await assertWritable(oldDate, conn, tenantId);
      await assertWritable(newDate, conn, tenantId);
      put('date', `${newDate} 12:00:00`);
    } else newDate = null;
  }
  if (!sets.length) return { changed: false };
  // The method is the box the money sits in and the branch is whose books it is in: either one rewrites a closed month's boxes and branch P&L, so the payment's own
  // month has to be open (code review, 6 Dec 2026). The note and the transaction number change no figure and stay editable.
  const movesMoney = newBranch || (changes.paymentMethod !== undefined && String(after.payment_method || '') !== String(pay.payment_method || ''));
  if (movesMoney && !newDate) await assertWritable(dateOnlyInTimeZone(new Date(pay.date)), conn, tenantId);
  await conn.query(`UPDATE payments SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, [...params, paymentId, tenantId]);
  if (newDate) {
    await conn.query("UPDATE journal_entries SET entry_date=? WHERE tenant_id=? AND ref_type='payment' AND ref_id=?", [newDate, tenantId, paymentId]);
  }
  if (newBranch) {
    await conn.query("UPDATE journal_entries SET branch=?, branch_id=? WHERE tenant_id=? AND ref_type='payment' AND ref_id=?",
      [newBranch.branch, newBranch.branchId, tenantId, paymentId]);
  }
  await logFinancialAudit({
    entityType: 'payment', entityId: paymentId, action: 'edit', oldData: before, newData: { ...after, reason: String(reason || '').slice(0, 300) },
    amount: Number(pay.amount) || 0, actor, tenantId, db: conn,
  }).catch(ignoreUnlessFatal);
  return { changed: true };
}

module.exports = { canCorrectPayments, correctedBranchOf, voidPayment, editPaymentDetails };
