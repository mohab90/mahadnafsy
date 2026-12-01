'use strict';
/**
 * «فك الربط» (23 Nov 2026, the owner): a payment tied to the wrong transfer is untied. Every transfer tied to it is free again
 * (a transfer that was cut to fit the payment gets its remainder back when the remainder is still free), and a payment the link
 * had confirmed goes back to «بانتظار المراجعة» the way tools/return-dokki-manager-payments-to-review.cjs takes one back:
 * its journal lines mirrored by a payment_unconfirm entry, its unpaid commission and instructor share dropped, its order
 * pending again, its certificate request re-read, and an audit row. A payment on an item with an instalment plan, or whose
 * commission or instructor share is already in a payroll, is refused: that one is undone by the accountant by hand.
 * Runs inside the caller's transaction.
 */
const { postJournalEntry, logPaymentAudit, logFinancialAudit } = require('./finance');
const { syncCertificateRequest } = require('./certificatePayments');
const { syncLeadDealValue } = require('./leadDealValue');
const { dateOnlyInTimeZone } = require('./dates');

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

async function unlinkPaymentTransfers(conn, { tenantId, paymentId, actor = {}, reason = '' }) {
  const [[payment]] = await conn.query(
    'SELECT * FROM payments WHERE tenant_id=? AND id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE', [tenantId, paymentId]);
  if (!payment) throw refused('الدفعة مش موجودة', 404, 'PAYMENT_NOT_FOUND');
  const [tied] = await conn.query(
    'SELECT * FROM incoming_transfers WHERE tenant_id=? AND payment_id=? ORDER BY id FOR UPDATE', [tenantId, paymentId]);
  if (!tied.length && !payment.linked_transfer_id) throw refused('الدفعة مش مربوطة بتحويل', 409, 'NOT_LINKED');
  const wasPaid = payment.status === 'paid';
  if (wasPaid) {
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

  if (wasPaid) {
    const [journal] = await conn.query(
      `SELECT jel.account_code, jel.account_name, jel.debit, jel.credit, je.branch, je.branch_id
         FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
        WHERE je.tenant_id=? AND je.ref_type='payment' AND je.ref_id=?`, [tenantId, paymentId]);
    if (journal.length) {
      const mirror = journal.map(line => ({ account_code: line.account_code, account_name: line.account_name, debit: Number(line.credit), credit: Number(line.debit) }));
      const journalId = await postJournalEntry('payment_unconfirm', paymentId, dateOnlyInTimeZone(),
        `فك ربط تحويل ورجوع دفعة للمراجعة ${payment.amount} ${payment.currency || 'EGP'}`, mirror, who, conn, tenantId,
        { branch: journal[0].branch || payment.branch || null, branchId: journal[0].branch_id || null });
      if (!journalId) throw refused('تعذر عكس قيد الدفعة — جرّب تاني', 500, 'REVERSAL_REFUSED');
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
