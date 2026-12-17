'use strict';
/**
 * «فك الربط» (23 Nov 2026, the owner): a payment tied to the wrong transfer is untied. Every transfer tied to it is free again
 * (a transfer that was cut to fit the payment gets its remainder back when the remainder is still free), and a payment the link
 * had confirmed goes back to «بانتظار المراجعة» the way tools/return-dokki-manager-payments-to-review.cjs takes one back:
 * its journal lines mirrored by a payment_unconfirm entry, its unpaid commission and instructor share dropped, its order
 * pending again, its certificate request re-read, and an audit row. A payment on an item with an instalment plan, or whose
 * commission or instructor share is already in a payroll, is refused: that one is undone by the accountant by hand (or by the owner).
 * A course or track payment gives back what it paid on the item's instalment plans by its amount (lib/planFollowsMoney.js), parts included.
 * Runs inside the caller's transaction.
 */
const { postJournalEntry, logPaymentAudit, logFinancialAudit } = require('./finance');
const { syncCertificateRequest } = require('./certificatePayments');
const { syncLeadDealValue } = require('./leadDealValue');
const { dateOnlyInTimeZone } = require('./dates');
const { netPaymentLines, mirrorOf } = require('./paymentJournalNet');
const { creditInvoicesOfPayment } = require('./financialDocuments');
const { reopenEntriesOfPayment } = require('./installmentMath');
const { syncPlanEntries } = require('./installmentEntries');
const { planFollowsMoney, itemRemaining } = require('./planFollowsMoney');
const { isItemPaymentType } = require('./agreedPrice');

const PAYROLL_COMMISSION = new Set(['INCLUDED_IN_PAYROLL', 'PAID']);
const PAYROLL_FEE = new Set(['included_in_payroll', 'paid']);

const refused = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });

async function blockerOf(conn, tenantId, paymentId) {
  const [plans] = await conn.query(
    `SELECT 1 FROM payments p JOIN installment_plans ip ON ip.tenant_id = p.tenant_id AND ip.subscriber_id = p.subscriber_id
        AND ip.course_id <=> p.course_id AND ip.bundle_id <=> p.bundle_id WHERE p.tenant_id=? AND p.id=? LIMIT 1`, [tenantId, paymentId]);
  if (plans.length) return 'الدفعة على بند ليه خطة أقساط — فك الربط بإيد المحاسب';
  const [commissions] = await conn.query('SELECT status FROM crm_commissions WHERE tenant_id=? AND payment_id=?', [tenantId, paymentId]);
  if (commissions.some(row => PAYROLL_COMMISSION.has(String(row.status).toUpperCase()))) return 'عمولة الدفعة داخلة في مسير مرتبات — فك الربط بإيد المحاسب';
  const [fees] = await conn.query('SELECT status FROM instructor_fees WHERE tenant_id=? AND source_payment_id=?', [tenantId, paymentId]);
  if (fees.some(row => PAYROLL_FEE.has(String(row.status).toLowerCase()))) return 'حصة المحاضر من الدفعة داخلة في مسير مرتبات — فك الربط بإيد المحاسب';
  return null;
}

/** A transfer cut to fit a payment gets back the remainders that are still free. */
async function restoreRemainders(conn, tenantId, transfer) {
  if (transfer.parent_transfer_id) return;
  const [rest] = await conn.query(
    'SELECT id, amount, payment_id FROM incoming_transfers WHERE tenant_id=? AND parent_transfer_id=? FOR UPDATE', [tenantId, transfer.id]);
  if (!rest.length || rest.some(row => row.payment_id)) return;
  const whole = Math.round((Number(transfer.amount) + rest.reduce((sum, row) => sum + Number(row.amount), 0)) * 100) / 100;
  if (transfer.original_amount && Math.abs(whole - Number(transfer.original_amount)) > 0.01) return;
  await conn.query('DELETE FROM incoming_transfers WHERE tenant_id=? AND id IN (?)', [tenantId, rest.map(row => row.id)]);
  await conn.query('UPDATE incoming_transfers SET amount=? WHERE tenant_id=? AND id=?', [whole, tenantId, transfer.id]);
}

// `ownerPowers` (the owner, an ADMIN — 10 Dec 2026: «الادمن مينفعش توقفه او ترفض طلبه نهائيا»): untied whatever holds the payment; the instalment it closed is open again,
// and a commission or a lecturer's share already in a payroll stays where it is.
// `changesConfirmed`: untying a CONFIRMED payment takes its invoice back — a recorded payment is changed by the management only (17 Dec 2026,
// lib/paymentCorrections.js canCorrectPayments). One still waiting for review is untied by whoever reviews it.
async function unlinkPaymentTransfers(conn, { tenantId, paymentId, actor = {}, reason = '', ownerPowers = false, changesConfirmed = ownerPowers }) {
  const [[payment]] = await conn.query(
    'SELECT * FROM payments WHERE tenant_id=? AND id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE', [tenantId, paymentId]);
  if (!payment) throw refused('الدفعة مش موجودة', 404, 'PAYMENT_NOT_FOUND');
  const [tied] = await conn.query(
    'SELECT * FROM incoming_transfers WHERE tenant_id=? AND payment_id=? ORDER BY id FOR UPDATE', [tenantId, paymentId]);
  if (!tied.length && !payment.linked_transfer_id) throw refused('الدفعة مش مربوطة بتحويل', 409, 'NOT_LINKED');
  const wasPaid = payment.status === 'paid';
  if (wasPaid && !changesConfirmed) throw refused('الدفعة دي اتأكدت وليها فاتورة — فك ربطها للإدارة بس (المالك والأدمن والمدير)', 403, 'MANAGEMENT_ONLY');
  if (wasPaid && !ownerPowers) {
    const blocked = await blockerOf(conn, tenantId, paymentId);
    if (blocked) throw refused(blocked, 409, 'UNLINK_BY_HAND');
  }
  const who = String(actor.name || actor.email || 'staff').slice(0, 191);
  const note = `فك ربط التحويل${reason ? ` — ${String(reason).slice(0, 200)}` : ''} (${who})`;

  for (const transfer of tied) {
    await conn.query('UPDATE incoming_transfers SET payment_id=NULL, linked_at=NULL, linked_by_name=NULL WHERE tenant_id=? AND id=?', [tenantId, transfer.id]);
    await restoreRemainders(conn, tenantId, transfer);
  }
  await conn.query('UPDATE payments SET linked_transfer_id=NULL WHERE tenant_id=? AND id=?', [tenantId, paymentId]);

  // The item's instalment plans give back what this payment paid on them, by its amount, the same way a deleted or refunded payment does
  // (lib/planFollowsMoney.js), once the payment is back to review below. Matching the payment's id alone missed a part of an instalment, which
  // records no id: the part stayed paid (QA 26). A plan with no course or track is still matched by the id.
  const planItem = wasPaid && isItemPaymentType(payment.payment_type) && (payment.course_id || payment.bundle_id)
    ? { tenantId, subscriberId: payment.subscriber_id, courseId: payment.bundle_id ? null : payment.course_id, bundleId: payment.bundle_id || null } : null;
  const planBefore = planItem ? await itemRemaining(conn, planItem) : null;
  if (wasPaid) {
    // What the payment still holds, taken back once (lib/paymentJournalNet.js): mirroring every confirmation it ever had reversed it twice.
    const held = await netPaymentLines(conn, tenantId, paymentId);
    if (held.lines.length) {
      const journalId = await postJournalEntry('payment_unconfirm', paymentId, dateOnlyInTimeZone(),
        `فك ربط تحويل ورجوع دفعة للمراجعة ${payment.amount} ${payment.currency || 'EGP'}`, mirrorOf(held.lines), who, conn, tenantId,
        { branch: held.branch || payment.branch || null, branchId: held.branchId || null });
      if (!journalId) throw refused('تعذر عكس قيد الدفعة — جرّب تاني', 500, 'REVERSAL_REFUSED');
    }
    if (!planItem) {
      const [plans] = await conn.query('SELECT * FROM installment_plans WHERE tenant_id=? AND subscriber_id=? AND JSON_CONTAINS(payment_ids, JSON_QUOTE(?)) FOR UPDATE', [tenantId, payment.subscriber_id, paymentId]);
      for (const plan of plans) {
        const back = reopenEntriesOfPayment(plan, { paymentId, amount: payment.amount });
        if (!back.changed) continue;
        await conn.query('UPDATE installment_plans SET paid_dates=?, payment_ids=?, paid_amounts=?, paid_count=?, status=? WHERE tenant_id=? AND id=?',
          [JSON.stringify(back.paidDates), JSON.stringify(back.paymentIds), JSON.stringify(back.paidAmounts), back.paidCount, back.status, tenantId, plan.id]);
        await syncPlanEntries(conn, tenantId, plan.id);
      }
    }
    await conn.query("DELETE FROM crm_commissions WHERE tenant_id=? AND payment_id=? AND status='PENDING'", [tenantId, paymentId]);
    await conn.query("DELETE FROM instructor_fees WHERE tenant_id=? AND source_payment_id=? AND status IN ('pending','approved')", [tenantId, paymentId]);
    await conn.query(
      "UPDATE orders SET status='pending', updated_at=NOW() WHERE tenant_id=? AND deleted_at IS NULL AND (id=? OR transaction_id=?)",
      [tenantId, paymentId, payment.transaction_id || paymentId]);
  }
  await conn.query(
    `UPDATE payments SET status=IF(status='paid','pending',status), note=CONCAT(COALESCE(note,''), IF(COALESCE(note,'')='', '', ' | '), ?) WHERE tenant_id=? AND id=?`,
    [note, tenantId, paymentId]);
  // Back in review, it is no longer money received: its invoice is cancelled by a credit note, and confirming it again invoices it again
  // (lib/financialDocuments.js ensureInvoiceForPayment). 17 Dec 2026: the invoice stood on 8 payments in review or rejected.
  if (wasPaid) await creditInvoicesOfPayment(conn, { tenantId, paymentId, reason: 'payment_unconfirm', actor: who });
  if (planItem) {
    await planFollowsMoney(conn, { ...planItem, before: planBefore, voided: { id: paymentId, amount: Number(payment.amount), currency: payment.currency || 'EGP' } });
  }
  if (payment.certificate_request_id) await syncCertificateRequest(conn, tenantId, payment.certificate_request_id, { takenBack: wasPaid ? payment.amount : 0 });
  if (wasPaid) await syncLeadDealValue(conn, payment.subscriber_id, tenantId);
  await logPaymentAudit(paymentId, 'update', payment.status, wasPaid ? 'pending' : payment.status, payment.amount, payment.subscriber_id, who, tenantId, conn, true);
  await logFinancialAudit({
    entityType: 'payment', entityId: paymentId, action: 'unlink_transfer',
    oldData: { status: payment.status, transfers: tied.map(row => row.id) }, newData: { status: wasPaid ? 'pending' : payment.status, reason: reason || null },
    amount: Number(payment.amount) || 0, actor: who, tenantId, db: conn, strict: true,
  });
  return { transfers: tied.map(row => row.id), returnedToReview: wasPaid };
}

module.exports = { unlinkPaymentTransfers };
