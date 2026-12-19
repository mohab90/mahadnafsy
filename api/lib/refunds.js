'use strict';
/**
 * Unified refund-reversal logic (PAY-04, PAY-05, PAY-14).
 *
 * Before this, the exact same ~60 lines of reversal logic were duplicated in
 * two places — api/routes/finance.js (PUT /api/admin/finance/refunds/:id,
 * the one actually called by CustomerInboxTab.tsx) and api/routes/
 * admin-utils.js (PATCH /api/admin/refund-requests/:id, confirmed unused by
 * any frontend caller and removed). Neither copy called assertWritable, so a
 * refund could mutate a financially closed accounting period with no
 * warning (PAY-04) — every other financial write path in the codebase does
 * check this. Neither copy updated orders.status, so a refunded Paymob/
 * manual-transfer order stayed marked "paid" forever, contradicting the
 * project's own "orders is the online twin of payments" invariant (PAY-05).
 * Also logs a lead_timeline entry when the subscriber has a linked lead
 * (FIN-02) — previously a refund left no trace there, so sales/CRM staff
 * would keep treating a refunded customer as a normal paying convert.
 */
const { addAdjustment } = require('./salaryAdjustments');
const { optionalStep } = require('./optionalStep');
const { logPaymentAudit, postPaymentJournal, toEgp } = require('./finance');
const { stampPaymentNumber } = require('./receiptNumbers');
const { uuidv4 } = require('./id');
const { ensureInvoiceForPayment, issueFinancialDocument } = require('./financialDocuments');
const { assertWritable } = require('./periodLock');
const { logLeadEvent } = require('./crm');
const { revokeCourseEntitlement } = require('./entitlements');
const { revokeCertificate } = require('./certificateLifecycle');
const { dateOnlyInTimeZone } = require('./dates');
const { isItemPaymentType } = require('./agreedPrice');
const { syncCertificateRequest } = require('./certificatePayments');
const { syncLeadDealValue } = require('./leadDealValue');
const { settleRefundedItem } = require('./refundSettlement');

// Money going back as a row of its own, negative, out of the box it leaves
// from. Every figure in the system sums this column — the customer's paid
// total, the vault, the branch P&L, the reports — so this one row makes all of
// them right, and whatever payment did happen keeps saying what was paid.
async function insertRefundRow(conn, {
  tenantId, subscriberId, courseId, bundleId, amount, currency, paymentType, method,
  branch, branchId, date, note, actor, sourcePaymentId = null, staffId = null,
}) {
  const refundId = uuidv4();
  // The rep who booked the money carries its refund (24 Nov 2026, the owner: «يتخصم من تارجت السيلز»): every rep figure sums payments by staff_id and date
  // (lib/staffTargetBoard.js, lib/monthlyBonuses.js, the HR reports), so the refund comes off their sales in the month it is paid out — and in pounds, like the sale.
  // Out of a payment in riyals or dollars, the refund is that payment's own pounds, in proportion — never today's rate: a full refund of 1,000 riyals
  // booked at 13,000 and refunded at 13,500 read as a 500 loss on money that all went back (7 Dec 2026 review, L2).
  const [[source]] = sourcePaymentId && String(currency || 'EGP').toUpperCase() !== 'EGP'
    ? await conn.query('SELECT amount, amount_egp, currency, fx_source FROM payments WHERE id=? AND tenant_id=? LIMIT 1', [sourcePaymentId, tenantId])
    : [[null]];
  const sameMoney = source && String(source.currency || 'EGP').toUpperCase() === String(currency || 'EGP').toUpperCase()
    && Number(source.amount) > 0 && Number(source.amount_egp) > 0;
  const egp = sameMoney
    ? Math.round((Number(amount) / Number(source.amount)) * Number(source.amount_egp) * 100) / 100
    : await toEgp(amount, currency || 'EGP', tenantId).catch(() => null);
  await conn.query(
    `INSERT INTO payments
       (id, tenant_id, subscriber_id, course_id, bundle_id, amount, amount_egp, currency, payment_type,
        payment_method, transaction_id, is_installment, date, note, status, staff_name, staff_id,
        source, branch, branch_id, refund_of_payment_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,'paid',?,?,'refund',?,?,?,NOW())`,
    [
      refundId, tenantId, subscriberId, courseId || null, bundleId || null,
      -amount, Number.isFinite(Number(egp)) && egp !== null ? -Math.abs(Number(egp)) : null, currency || 'EGP', paymentType || 'OTHER',
      method || null, null, date, note, actor || null, staffId || null,
      branch || null, branchId || null, sourcePaymentId || null,
    ],
  );
  await stampPaymentNumber(conn, { tenantId, paymentId: refundId, amount: -amount });
  await logPaymentAudit(refundId, 'create', null, 'paid', -amount, subscriberId, actor, tenantId, conn, true);
  // The refund's books in the same transaction, or no refund (17 Dec 2026 review): every other money writer stops when its journal does not post, and a
  // refund that did not left the money as revenue and cash in the trial balance (a stale riyal rate, a closed period, an inactive account).
  const journalId = await postPaymentJournal({
    paymentId: refundId, amount: -amount, currency: currency || 'EGP',
    payType: paymentType || 'OTHER', date, actor, tenantId,
    branch: branch || null, branchId: branchId || null,
    // The pounds worked out above stay the refund's: the journal used to set them again at today's rate. A card payment charged in pounds hands its
    // mark on, so the refund leaves the Paymob box in pounds as the payment came into it (lib/boxBalances.js).
    ...(sameMoney && Number.isFinite(Number(egp)) && egp !== null ? { knownEgp: -Math.abs(Number(egp)), knownEgpSource: source.fx_source === 'paymob_charge' ? 'paymob_charge' : 'source_payment' } : {}),
  }, conn);
  if (!journalId) throw Object.assign(new Error('تعذّر تسجيل قيد الاسترداد في الحسابات — راجع سعر العملة أو الفترة المقفولة'), { status: 409, code: 'REFUND_JOURNAL_FAILED' });
  await issueRefundCreditNote(conn, { tenantId, refundId, sourcePaymentId, amount, currency, date, actor });
  await optionalStep(conn.query(
    `INSERT INTO refunds (id, tenant_id, payment_id, subscriber_id, amount, currency, reason,
                          status, requested_by, approved_by, journal_posted, created_at, resolved_at)
     VALUES (?,?,?,?,?,?,?, 'done', ?, ?, 1, NOW(), NOW())`,
    [uuidv4(), tenantId, sourcePaymentId || refundId, subscriberId, amount, currency || 'EGP',
      sourcePaymentId ? 'استرداد جزئي' : 'استرداد بدون دفعة مسجّلة', actor || null, actor || null],
  )); // the ledger row is a record, not the refund itself — unless the database ended the transaction (lib/optionalStep.js)
  return refundId;
}

// Money that goes back out of a recorded payment gets a credit note, numbered, linked to that payment's invoice
// (17 Dec 2026). The old refund path issued one; when every refund became its own negative row (24 Nov 2026) the
// credit note went with the old path, so refunds since then left the invoice standing with nothing against it, and
// the reconcile check that should have said so looked for a status the new model never writes.
//   - one credit note per refund row (source_type 'payment_refund', source_id the refund row): a payment refunded
//     in parts has one note per part, each for what that part paid back;
//   - the payment's invoice is issued first if it never was, as the old path did: every settled payment owes one;
//   - a refund with no payment behind it (applyUnlinkedRefund) has no invoice to credit, and gets none.
async function issueRefundCreditNote(conn, { tenantId, refundId, sourcePaymentId, amount, currency, date, actor }) {
  if (!sourcePaymentId) return null;
  const [[source]] = await conn.query(
    'SELECT id, tenant_id, branch_id, amount, currency, date, created_at FROM payments WHERE id=? AND tenant_id=? LIMIT 1',
    [sourcePaymentId, tenantId]);
  if (!source || !(Number(source.amount) > 0)) return null;
  const invoice = await ensureInvoiceForPayment(conn, source, actor);
  return issueFinancialDocument(conn, {
    tenantId,
    branchId: source.branch_id || null,
    documentType: 'credit_note',
    sourceType: 'payment_refund',
    sourceId: refundId,
    relatedDocumentId: invoice.id,
    amount: Math.abs(Number(amount)),
    currency: currency || source.currency || 'EGP',
    issuedAt: date || new Date(),
    actor,
  });
}

// «عند الاسترداد لازم يتحدد دفعه العميل … مش لازم الخطوه دي ممكن نلغيها لان في
// عملاء مش متسجلها دفعات». A refund for a course with no payment recorded
// behind it — money a sheet said was paid, or paid before the system. It leaves
// from the box named on the request, against the course it was for, and the
// client keeps the course: taking it off is a separate decision
// (lib/clientCourseActions.js).
async function applyUnlinkedRefund({ subscriberId, item, refundAmount, refundCurrency, method, tenantId, actor, reason = null, staffId = null }, conn) {
  const amount = Math.round(Number(refundAmount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    const error = new Error('مبلغ الاسترداد لازم يكون أكبر من صفر');
    error.status = 400;
    throw error;
  }
  // The client's row is locked so two refunds decided at the same moment are checked one after the other.
  const [[subscriber]] = await conn.query(
    'SELECT branch, branch_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [subscriberId, tenantId]);
  if (!subscriber) {
    const error = new Error('العميل غير موجود');
    error.status = 404;
    throw error;
  }
  const refundDate = dateOnlyInTimeZone();
  await assertWritable(refundDate, conn, tenantId);
  const key = String(item || '');
  const bundleId = key.startsWith('bundle:') ? key.slice(7) : null;
  // No more goes back than the client's money still in: what they paid on the item (or at all, with no item), less every refund already
  // written, read when the refund is decided. Two requests with no payment named could both be approved and pay out twice (QA 27).
  const itemTerm = bundleId ? 'AND bundle_id=?' : (key ? "AND course_id=? AND (payment_type IS NULL OR payment_type IN ('COURSE','BUNDLE','OTHER'))" : '');
  const [[held]] = await conn.query(
    `SELECT COALESCE(SUM(amount), 0) AS net FROM payments
      WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status IN ('paid','confirmed') AND UPPER(COALESCE(currency,'EGP'))=? ${itemTerm}`,
    [tenantId, subscriberId, String(refundCurrency || 'EGP').toUpperCase(), ...(bundleId ? [bundleId] : (key ? [key] : []))]);
  const net = Math.round((Number(held?.net) || 0) * 100) / 100;
  if (amount - net > 0.01) {
    const error = new Error(`مبلغ الاسترداد أكبر من صافي المدفوع (${Math.max(0, net)})`);
    error.status = 409;
    error.code = 'REFUND_MORE_THAN_PAID';
    throw error;
  }
  const refundPaymentId = await insertRefundRow(conn, {
    tenantId, subscriberId, courseId: bundleId ? null : (key || null), bundleId,
    amount, currency: refundCurrency, paymentType: bundleId ? 'BUNDLE' : (key ? 'COURSE' : 'OTHER'), method,
    branch: subscriber.branch, branchId: subscriber.branch_id, date: refundDate, actor, staffId,
    note: `استرداد${reason ? ` — ${String(reason).slice(0, 180)}` : ''}`,
  });
  await syncLeadDealValue(conn, subscriberId, tenantId);
  // The course whose money is all back closes, the client leaves its rounds, and one left with nothing is «مسترد» (lib/refundSettlement.js).
  const settlement = key ? await settleRefundedItem(conn, { tenantId, subscriberId, courseId: bundleId ? null : key, bundleId, actor }) : null;
  return { refundPaymentId, refunded: amount, partial: true, settlement };
}


// What has already gone back against one payment.
//
// A partial refund leaves the payment itself saying what was paid and writes a
// negative row of its own, so "how much is left to refund" is not on the payment.
// It used to be computed from nothing: every partial refund was checked against
// the ORIGINAL amount, so two refunds of 700 on a payment of 1000 both passed
// and 1400 went back — each time with a journal line, and with the commission
// scaled again on top of the last scaling. Read from both places a refund is
// recorded (the `refunds` ledger row, and the negative payment row whose note
// names the payment) and take the larger, so one of them failing to write — the
// ledger insert is allowed to — cannot hide a refund from the next check.
async function refundedSoFar(conn, tenantId, pay) {
  let viaLedger = 0;
  let viaRows = 0;
  try {
    const [ledger] = await conn.query(
      "SELECT COALESCE(SUM(amount),0) AS total FROM refunds WHERE tenant_id=? AND payment_id=? AND status IN ('done','approved','refunded')",
      [tenantId, pay.id],
    );
    viaLedger = Number(ledger?.[0]?.total) || 0;
  } catch (_) { /* the ledger is only one of the two sources */ }
  try {
    const [rows] = await conn.query(
      // The refund rows name the payment they gave back (migration 475; it was the note's words, searched with LIKE — 7 Dec 2026 review, P5).
      "SELECT COALESCE(-SUM(amount),0) AS total FROM payments WHERE tenant_id=? AND refund_of_payment_id=? AND source='refund' AND amount<0 AND deleted_at IS NULL",
      [tenantId, pay.id],
    );
    viaRows = Number(rows?.[0]?.total) || 0;
  } catch (_) { /* as above */ }
  return Math.round(Math.max(viaLedger, viaRows) * 100) / 100;
}

/**
 * What may still go back on a payment, and the refusal for an amount above it — one rule for opening a request (routes/admin-utils.js) and for paying it out
 * (applyRefundReversal below). 2 Dec 2026 live test: 300 was asked on a 300 payment of which 60 had gone back, and only the approval refused it.
 * `pay` needs id, subscriber_id and amount.
 */
async function refundRoom(conn, tenantId, pay, requested) {
  const paid = Number(pay.amount) || 0;
  const already = await refundedSoFar(conn, tenantId, pay);
  const refundable = Math.round((paid - already) * 100) / 100;
  const refusal = Number(requested) - refundable > 0.01
    ? (already > 0.01
      ? `مبلغ الاسترداد أكبر من المتبقي القابل للاسترداد (${refundable}) — اتسترد ${already} من ${paid} قبل كده`
      : `مبلغ الاسترداد أكبر من المدفوع (${paid})`)
    : null;
  return { paid, already, refundable, refusal };
}


// A commission or an instructor's fee that has already been PAID cannot be
// cancelled or scaled — the money has left. It is taken back as an approved
// deduction in the month the refund happens, which the next payroll run
// subtracts (payroll.js reads employee_bonuses type 'deduction').
//
// `share` is the part of what was STILL REFUNDABLE that goes back now (1 for
// all of it). Each row is taken back from what is left of it after the earlier
// claw-backs (QA 41): measured against the original payment, a row that was
// scaled down by an earlier refund and paid afterwards gave back half of what
// it should (two refunds of 50% took back 25 of a 50 commission), and a paid
// instructor's fee was never taken back at all. Every claw-back row names the
// row it came from (source 'CLAWBACK', calc_json), so the next refund knows
// what is already back; the commission rows written before this carry only
// their reason, which is matched too.
async function clawedSoFar(conn, { tenantId, kind, row, paymentId }) {
  const [[got]] = await conn.query(
    `SELECT COALESCE(SUM(amount), 0) AS back FROM employee_bonuses
      WHERE tenant_id=? AND staff_id=? AND type='deduction'
        AND ((source='CLAWBACK' AND JSON_VALUE(calc_json, '$.kind')=? AND JSON_VALUE(calc_json, '$.rowId')=?)
          OR (? = 'commission' AND source IS NULL AND reason LIKE ?))`,
    [tenantId, row.staff_id, kind, row.id, kind, `استرجاع عمولة اتصرفت قبل كده — دفعة ${paymentId} %`],
  );
  return Number(got?.back) || 0;
}

async function clawBackPaidCommission(conn, { tenantId, paymentId, share, actor, refundDate, reason }) {
  const part = Math.min(1, Math.max(0, Number(share) || 0));
  let commissions = [];
  let fees = [];
  try {
    [commissions] = await conn.query(
      "SELECT id, staff_id, commission_amount AS amount FROM crm_commissions WHERE payment_id=? AND tenant_id=? AND status='PAID'",
      [paymentId, tenantId],
    );
    [fees] = await conn.query(
      "SELECT id, staff_id, total_amount AS amount, currency FROM instructor_fees WHERE source_payment_id=? AND tenant_id=? AND status='paid'",
      [paymentId, tenantId],
    );
  } catch (_) { return 0; }
  const month = Number(String(refundDate).slice(5, 7));
  const year = Number(String(refundDate).slice(0, 4));
  const why = reason ? ` (${String(reason).slice(0, 120)})` : '';
  let clawed = 0;
  const rows = [
    ...(commissions || []).map(row => ({ kind: 'commission', row, label: `استرجاع عمولة اتصرفت قبل كده — دفعة ${paymentId}` })),
    ...(fees || []).map(row => ({ kind: 'instructor_fee', row, label: `استرجاع أتعاب محاضر اتصرفت قبل كده — دفعة ${paymentId}` })),
  ];
  for (const { kind, row, label } of rows) {
    const left = Math.max(0, Number(row.amount) - await clawedSoFar(conn, { tenantId, kind, row, paymentId }));
    const amount = Math.round(left * part * 100) / 100;
    if (!(amount > 0)) continue;
    // Dated in the refund's month, or the first one still open after it: in a closed month no run would ever take it (19 Dec 2026).
    await addAdjustment(conn, {
      tenantId, staffId: row.staff_id, type: 'deduction', amount, currency: ['EGP', 'SAR', 'USD'].includes(row.currency) ? row.currency : 'EGP',
      reason: `${label} — اترجع ${Math.round(part * 100)}% من الباقي${why}`, month, year, createdBy: actor || null, approved: true, actor: actor || null,
      source: 'CLAWBACK', calc: { kind, rowId: row.id, paymentId },
    });
    clawed += amount;
  }
  return clawed;
}

// The retention bonus a payment earned its instructor (lib/instructorPay.js)
// goes when the payment does. A paid one is left, as the instructor's share is.
async function rejectRetentionBonus(conn, { tenantId, paymentId }) {
  await conn.query(
    `UPDATE instructor_fees SET status='rejected'
      WHERE trigger_payment_id=? AND tenant_id=? AND fee_type='retention'
        AND status IN ('pending','approved','included_in_payroll')`,
    [paymentId, tenantId]
  );
}

// A refunded payment's courses close unless another payment still covers them.
// Refund rows are negative 'paid' rows on the same course; they cover nothing
// (`p.amount > 0`) — counted as a grant they kept access open after partial
// refunds had returned the whole payment.
// The booking bonuses (lib/bookingBonuses.js) are keyed on the client and the
// item, not on a payment, so the refund paths — which cancel by payment_id —
// never reached them: a course refunded in full still paid its sales, service
// and instructor booking bonuses at the next payroll. When nothing is left paid
// for the item, the booking did not happen; as when a payment is voided
// (lib/paymentCorrections.js).
async function cancelBookingBonusesWithoutOtherPayment(conn, { tenantId, pay }) {
  const itemId = pay.course_id || pay.bundle_id;
  if (!itemId || !pay.subscriber_id || !isItemPaymentType(pay.payment_type)) return;
  const itemColumn = pay.course_id ? 'course_id' : 'bundle_id';
  const [[left]] = await conn.query(
    `SELECT COALESCE(SUM(amount), 0) AS net FROM payments
      WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status IN ('paid','confirmed')
        AND (payment_type IS NULL OR payment_type IN ('COURSE','BUNDLE','OTHER'))
        AND ${itemColumn}=?`,
    [tenantId, pay.subscriber_id, itemId]);
  if (Number(left?.net) > 0.01) return;
  await conn.query(
    `UPDATE crm_commissions SET status='CANCELLED', note=CONCAT(COALESCE(note,''),' | اتلغت مع استرداد الحجز')
      WHERE tenant_id=? AND payment_id IN (?, ?) AND status IN ('PENDING','INCLUDED_IN_PAYROLL')`,
    [tenantId, `booking:sales:${pay.subscriber_id}:${itemId}`.slice(0, 100), `booking:service:${pay.subscriber_id}:${itemId}`.slice(0, 100)]);
  await conn.query(
    `UPDATE instructor_fees SET status='rejected', note=CONCAT(COALESCE(note,''),' | اترفضت مع استرداد الحجز')
      WHERE tenant_id=? AND source_key=? AND status IN ('pending','approved')`,
    [tenantId, `booking:${pay.subscriber_id}:${itemId}`]);
}

// Only the money of the course or track itself holds it open or closes it. A certificate, carnet, book or consultation names the client's course
// as well («الكورس المرتبط») and is not its money: a certificate instalment taken back — voided, corrected, refunded — used to close the course
// and revoke the certificate already issued on it, and one still standing used to keep a refunded course open.
async function revokeAccessWithoutOtherGrant(conn, { tenantId, pay, actor }) {
  if ((!pay.course_id && !pay.bundle_id) || !isItemPaymentType(pay.payment_type)) return;
  let courseIds = pay.course_id ? [pay.course_id] : [];
  if (pay.bundle_id) {
    const [rows] = await conn.query(
      `SELECT bc.course_id FROM bundle_courses bc
       JOIN bundles b ON b.id=bc.bundle_id AND b.tenant_id=bc.tenant_id
       WHERE bc.tenant_id=? AND bc.bundle_id=?`,
      [tenantId, pay.bundle_id]
    );
    courseIds = rows.map(row => row.course_id);
  }
  for (const courseId of [...new Set(courseIds)]) {
    const [[otherGrant]] = await conn.query(
      `SELECT p.id FROM payments p
       WHERE p.tenant_id=? AND p.subscriber_id=? AND p.id<>?
         AND p.status IN ('paid','confirmed') AND p.deleted_at IS NULL AND p.amount > 0
         AND (p.payment_type IS NULL OR p.payment_type IN ('COURSE','BUNDLE','OTHER'))
         -- A payment whose money all went back grants nothing: refunding every payment of a course in turn left it open (QA 27).
         AND p.amount + COALESCE((SELECT SUM(r.amount) FROM payments r WHERE r.tenant_id=p.tenant_id AND r.refund_of_payment_id=p.id
                                    AND r.deleted_at IS NULL AND r.status IN ('paid','confirmed')), 0) > 0.01
         AND (p.course_id=? OR EXISTS (
           SELECT 1 FROM bundle_courses bc
            WHERE bc.tenant_id=p.tenant_id AND bc.bundle_id=p.bundle_id AND bc.course_id=?
         )) LIMIT 1`,
      [tenantId, pay.subscriber_id, pay.id, courseId, courseId]
    );
    if (!otherGrant) {
      await revokeCourseEntitlement({
        tenantId, subscriberId: pay.subscriber_id, courseId,
        source: 'refund', actor, reason: `Payment ${pay.id} refunded`,
      }, conn);
      const [[completion]] = await conn.query(
        `SELECT id FROM course_completions
         WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND status='active'
         LIMIT 1 FOR UPDATE`,
        [tenantId, pay.subscriber_id, courseId]
      );
      if (completion) {
        await revokeCertificate({
          tenantId, completionId: completion.id, actor,
          reason: `Payment ${pay.id} refunded and no other paid entitlement remains`,
        }, conn);
      }
    }
  }
}

// A certificate's money that goes back comes off the certificate (1 Dec 2026): the refund's row carries the request its payment paid, and what is paid is read again
// from the rows, as a voided payment's is (lib/certificatePayments.js). It stayed «مدفوعة» in full with its money returned.
async function refundOnCertificate(conn, { tenantId, pay, refundId = null }) {
  if (!pay.certificate_request_id) return;
  if (refundId) await conn.query('UPDATE payments SET certificate_request_id=? WHERE id=? AND tenant_id=?', [pay.certificate_request_id, refundId, tenantId]);
  await syncCertificateRequest(conn, tenantId, pay.certificate_request_id, { takeBackUnpaid: true });
}

// Must run inside an existing transaction on `conn`. Call after the caller
// has already row-locked and updated the refund_requests row itself — this
// only handles the payment-side reversal. Returns { journalId, orderUpdated }
// or null if there was no linked payment to reverse.
async function applyRefundReversal({ paymentId, subscriberId, refundAmount, refundCurrency, tenantId, actor, reason = null, box = null, gatewayConfirmed = false }, conn) {
  if (!paymentId) return null;

  const [[pay]] = await conn.query(
    `SELECT id, subscriber_id, course_id, bundle_id, amount, amount_egp, currency, payment_type,
            payment_method, source, status, transaction_id, branch, branch_id, date, created_at, staff_id, certificate_request_id
       FROM payments WHERE id = ? AND tenant_id = ? ${subscriberId ? 'AND subscriber_id = ?' : ''} AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
    subscriberId ? [paymentId, tenantId, subscriberId] : [paymentId, tenantId]
  );
  if (!pay) return null;
  if (!['paid', 'confirmed'].includes(String(pay.status || '').toLowerCase())) {
    const error = new Error('Payment is not eligible for refund or was already refunded');
    error.status = 409;
    throw error;
  }
  // A refund the desk opens on a card payment is not sent back through Paymob, so it stays refused. One Paymob itself reported
  // (lib/paymobReview.js, a request opened by the gateway) already went back to the card, and booking it is what the accounts need.
  if (/paymob/i.test(`${pay.payment_method || ''} ${pay.source || ''}`) && !gatewayConfirmed) {
    const error = new Error('Paymob refunds are suspended until the gateway review is complete');
    error.status = 409;
    throw error;
  }
  // How much is going back, and whether that is all of it.
  //
  // Anything short of the full amount used to be refused outright, because the
  // only refund this function could express was "the payment did not happen":
  // status 'refunded', enrolment revoked, commission cancelled. Part of the
  // money coming back is a different event, and it is recorded below as its
  // own row rather than by rewriting the payment that did happen.
  const requestedAmount = Number(refundAmount);
  const paidAmount = Number(pay.amount);
  if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
    const error = new Error('مبلغ الاسترداد لازم يكون أكبر من صفر');
    error.status = 400;
    throw error;
  }
  const { already: alreadyRefunded, refundable, refusal } = await refundRoom(conn, tenantId, pay, requestedAmount);
  if (refusal) {
    const error = new Error(refusal);
    error.status = 409;
    throw error;
  }
  // The item's instalment plans follow the money that went back (2 Dec 2026 live test: a plan of 1,000 on a course owing 1,010). Read before the refund is written, brought to
  // what is left after it — the instalments the money paid open again, and no plan asks for more than the item still owes (lib/planFollowsMoney.js).
  const plans = require('./planFollowsMoney');
  const planItem = pay.subscriber_id && (pay.course_id || pay.bundle_id) && require('./agreedPrice').isItemPaymentType(pay.payment_type)
    ? { tenantId, subscriberId: pay.subscriber_id, courseId: pay.course_id || null, bundleId: pay.bundle_id || null } : null;
  const planBefore = planItem ? await plans.itemRemaining(conn, planItem) : null;
  const followPlans = amount => (planItem
    ? plans.planFollowsMoney(conn, { ...planItem, before: planBefore, voided: { id: pay.id, amount, currency: pay.currency || 'EGP' } }) : null);
  // After any earlier refund this is a partial one whatever its size: the full
  // path rewrites the payment as 'refunded' and reverses all of it, which would
  // count the part that already went back a second time.
  const isPartial = alreadyRefunded > 0.01 || paidAmount - requestedAmount > 0.01;
  // A refund paid out of a named box (24 Nov 2026, the owner: «كل استرداد لازم يتحدد الخزنة اللي طالع منها») is always its own negative row in THAT box, the whole
  // payment too: the row carries the disbursement number, takes the money out of the box it left from on the day it left, and comes off the booking rep's sales in
  // that month. The payment itself stays what it was — money that came in on its day — the state partial refunds adding up to the whole already leave.
  // One refund model (7 Dec 2026 review, A8/A9): every refund is its own row out of a named box. The path that rewrote the payment as 'refunded' was
  // reached only without a box, and the decision route has required one since 24 Nov.
  if (!String(box || '').trim()) throw Object.assign(new Error('اختار الخزنة اللي فلوس الاسترداد هتطلع منها'), { status: 400, code: 'REFUND_BOX_REQUIRED' });
  if (String(refundCurrency || '').toUpperCase() !== String(pay.currency || 'EGP').toUpperCase()) {
    const error = new Error('Refund currency must match the payment currency');
    error.status = 409;
    throw error;
  }

  // Fail closed if this payment's date falls in a financially closed period —
  // every other write path that touches `payments` does this same check.
  const refundDate = dateOnlyInTimeZone();
  await assertWritable(refundDate, conn, tenantId);

  {
    // The money back, out of the box named on the decision (the box the money was taken into, for a caller that names none).
    const refundedAmount = Math.round(requestedAmount * 100) / 100;
    const refundId = await insertRefundRow(conn, {
      tenantId, subscriberId: pay.subscriber_id, courseId: pay.course_id, bundleId: pay.bundle_id,
      amount: refundedAmount, currency: pay.currency, paymentType: pay.payment_type,
      method: String(box).trim(), branch: pay.branch, branchId: pay.branch_id, date: refundDate, actor, staffId: pay.staff_id,
      note: `استرداد ${isPartial ? 'جزئي ' : ''}من دفعة ${pay.id}${reason ? ` — ${String(reason).slice(0, 180)}` : ''}`,
      sourcePaymentId: pay.id,
    });

    await refundOnCertificate(conn, { tenantId, pay, refundId });

    // The commission follows the money that stayed. The enrolment does not
    // move: the customer has paid for part of this course and keeps it.
    await clawBackPaidCommission(conn, {
      tenantId, paymentId: pay.id, share: refundedAmount / (refundable || 1), actor, refundDate, reason,
    });
    // Of what is left to refund, not of the original: the commission already
    // carries the earlier refunds.
    const keptRatio = Math.max(0, (refundable - refundedAmount) / (refundable || 1));
    await conn.query(
      `UPDATE crm_commissions
          SET payment_amount = ROUND(payment_amount * ?, 2),
              commission_amount = ROUND(commission_amount * ?, 2),
              note = CONCAT(COALESCE(note,''),' | خُفّضت بعد استرداد جزئي')
        WHERE payment_id=? AND tenant_id=? AND status IN ('PENDING','INCLUDED_IN_PAYROLL')`,
      [keptRatio, keptRatio, pay.id, tenantId],
    );
    // The instructor's share follows the same money. Only the commission was
    // scaled: the fee kept its full amount, and when partial refunds added up
    // to the whole payment it stayed approved at 30% of money the institute
    // had given back — payroll pays approved fees. A fee already 'paid' is
    // left alone, as on the full refund below.
    await conn.query(
      `UPDATE instructor_fees
          SET total_amount = ROUND(total_amount * ?, 2),
              fixed_amount = ROUND(COALESCE(fixed_amount, 0) * ?, 2),
              status = IF(? <= 0, 'rejected', status),
              note = CONCAT(COALESCE(note,''),' | خُفّضت بعد استرداد جزئي')
        WHERE source_payment_id=? AND tenant_id=? AND status IN ('pending','approved','included_in_payroll')`,
      [keptRatio, keptRatio, keptRatio, pay.id, tenantId],
    );

    // Partial refunds that add up to the whole payment are a full refund in
    // all but the bookkeeping: the customer keeps nothing they paid for, so
    // nothing they paid for stays open — as when it goes back in one go.
    if (refundable - refundedAmount <= 0.01) {
      await revokeAccessWithoutOtherGrant(conn, { tenantId, pay, actor });
      await rejectRetentionBonus(conn, { tenantId, paymentId: pay.id });
      await cancelBookingBonusesWithoutOtherPayment(conn, { tenantId, pay });
      await conn.query(
        `UPDATE crm_commissions SET status='CANCELLED', note=CONCAT(COALESCE(note,''),' | Cancelled because payment was refunded')
          WHERE payment_id=? AND tenant_id=? AND status IN ('PENDING','INCLUDED_IN_PAYROLL')`,
        [pay.id, tenantId]);
      // The order twin and the lead's trail follow, as on the refund that rewrote the payment (below).
      await conn.query(
        `UPDATE orders SET status='refunded'
          WHERE tenant_id=? AND status='paid' AND (id = ? OR (transaction_id IS NOT NULL AND transaction_id = ?))`,
        [tenantId, pay.id, pay.transaction_id || pay.id]);
      // A consultation whose money went back is not paid any more (1 Dec 2026); one already held stays as it is, its fee the desk's to decide.
      await conn.query(
        `UPDATE consultations c JOIN orders o ON o.id=c.order_id AND o.tenant_id=c.tenant_id SET c.paid_at=NULL
          WHERE c.tenant_id=? AND c.deleted_at IS NULL AND c.status<>'COMPLETED' AND (o.id=? OR (o.transaction_id IS NOT NULL AND o.transaction_id=?) OR ?=CONCAT('paymob-', o.id))`,
        [tenantId, pay.id, pay.transaction_id || pay.id, pay.id]);
      const [[client]] = await conn.query('SELECT lead_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [pay.subscriber_id, tenantId]);
      if (client?.lead_id) {
        await logLeadEvent(client.lead_id, 'payment_refunded', `تم استرداد دفعة بمبلغ ${paidAmount} ${pay.currency || 'EGP'} — بواسطة ${actor}`, { paymentId: pay.id }, tenantId, conn);
      }
    }

    await syncLeadDealValue(conn, pay.subscriber_id, tenantId);
    await followPlans(refundedAmount);
    const settlement = isItemPaymentType(pay.payment_type)
      ? await settleRefundedItem(conn, { tenantId, subscriberId: pay.subscriber_id, courseId: pay.course_id || null, bundleId: pay.course_id ? null : (pay.bundle_id || null), actor })
      : null;
    return {
      settlement,
      paymentId: pay.id, refundPaymentId: refundId, partial: true,
      refunded: refundedAmount, remaining: Math.round((refundable - refundedAmount) * 100) / 100,
      fullyRefunded: refundable - refundedAmount <= 0.01,
    };
  }

}

module.exports = {
  applyRefundReversal, applyUnlinkedRefund, refundRoom, issueRefundCreditNote,
  // Also undone when a payment entered by mistake is voided (lib/paymentCorrections.js).
  clawBackPaidCommission, rejectRetentionBonus, revokeAccessWithoutOtherGrant,
};
