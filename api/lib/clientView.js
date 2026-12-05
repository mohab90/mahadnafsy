'use strict';

/**
 * One reading of what a client holds, shared by every route that shows it (clientView, slice 1 — 5 Nov 2026).
 *
 * "What a client holds" is the active enrollments: the courses opened for them (with the kind of access), and the tracks (bundles) they were opened through.
 * The staff lists and the single-client profile each carried their own copy of this mapping; they now read it here, so a change to it is made once.
 * Slice 1: what a client holds (loadHoldings). Slice 2: the client's certificate requests (loadCertificateRequests), which three admin routes each mapped by hand.
 * The rest of the client's picture (payments, completions, instalment plans, balances) is still assembled by each route, and moves in later slices one at a
 * time, each compared with the old route's answer before the next.
 */

const { pool } = require('./db');
const { certificateDue, certificateSource } = require('./certificatePricing');
const { certificatePrices } = require('./itemMoney');
const { certificatePricing } = require('./certificatePayments');
const { DATES_JOIN, ITEM_JOINS, ITEM_NAME_SQL, PENDING_SQL, PRIOR_PAID_SQL } = require('./certificateData');
const { safeIsoString, safeDateOnly } = require('./dates');
const { resolvePaymentExecutors } = require('./paymentExecutor');

/**
 * For each subscriber id: { ids, bundleIds, access, withBundles }.
 *   ids         course ids, each once, in row order
 *   bundleIds   track ids, each once, in row order
 *   access      { [courseId]: 'full' | { mode: 'limited', lectureLimit } }
 *   withBundles course ids plus `bundle:<id>` for an enrollment that has a track and no course — what the single-client profile lists as enrolledCourseIds
 * A subscriber with no active enrollment has no entry.
 */
async function loadHoldings(tenantId, subscriberIds, db = pool) {
  if (!subscriberIds.length) return {};
  const [rows] = await db.query(
    `SELECT subscriber_id,course_id,bundle_id,access_type,lecture_limit FROM enrollments
     WHERE tenant_id=? AND status='active' AND subscriber_id IN (${subscriberIds.map(() => '?').join(',')})`,
    [tenantId, ...subscriberIds]
  );
  return rows.reduce((holdings, row) => {
    const entry = holdings[row.subscriber_id] ||= { ids: [], bundleIds: [], access: {}, withBundles: [] };
    // The track a course was opened through: the online screen shows a track booking as the track, not as the courses inside it.
    if (row.bundle_id && !entry.bundleIds.includes(String(row.bundle_id))) entry.bundleIds.push(String(row.bundle_id));
    const held = row.course_id ? String(row.course_id) : row.bundle_id ? `bundle:${row.bundle_id}` : null;
    if (held && !entry.withBundles.includes(held)) entry.withBundles.push(held);
    if (!row.course_id) return holdings;
    const courseId = String(row.course_id);
    if (!entry.ids.includes(courseId)) entry.ids.push(courseId);
    entry.access[courseId] = row.access_type === 'limited'
      ? { mode: 'limited', lectureLimit: Number(row.lecture_limit) || 1 } : 'full';
    return holdings;
  }, {});
}

/**
 * For each subscriber id: their certificate requests, newest first, as the staff screens show them (the shape of `extraCertificateRequests`).
 * The price is the one agreed for this client's certificate, else the price list's for the request's type and currency (certificateDue), not the stored column.
 * A subscriber with none has no entry.
 */
async function loadCertificateRequests(tenantId, subscriberIds, db = pool) {
  if (!subscriberIds.length) return {};
  const [rows] = await db.query(
    `SELECT cr.id, cr.subscriber_id, cr.course_id, cr.bundle_id, cr.type, cr.custom_name, cr.name_ar, COALESCE(s.name_en, cr.name_en) AS name_en,
            cr.nationality, COALESCE(s.national_id, cr.id_number) AS id_number, cr.status, cr.price, cr.paid_amount, cr.currency, cr.note,
            cr.admin_note, cr.requested_at, cr.issued_at, ${ITEM_NAME_SQL} AS course_title, ${PENDING_SQL} AS pending_amount, ${PRIOR_PAID_SQL} AS prior_amount,
            DATE_FORMAT(ccd.start_date, '%Y-%m-%d') AS course_start, DATE_FORMAT(ccd.end_date, '%Y-%m-%d') AS course_end
     FROM certificate_requests cr
     LEFT JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id = cr.tenant_id
     ${ITEM_JOINS}
     ${DATES_JOIN}
     WHERE cr.tenant_id=? AND cr.subscriber_id IN (${subscriberIds.map(() => '?').join(',')})
     ORDER BY cr.requested_at DESC`,
    [tenantId, ...subscriberIds]
  );
  const pricing = await certificatePricing(db, tenantId);
  const agreed = await certificatePrices(db, { tenantId, subscriberIds });
  return rows.reduce((bySubscriber, request) => {
    (bySubscriber[request.subscriber_id] ||= []).push({
      id: request.id,
      courseId: request.course_id || undefined,
      type: String(request.type || 'OTHER').toLowerCase(),
      customName: request.custom_name || undefined,
      nameAr: request.name_ar || undefined,
      nameEn: request.name_en || undefined,
      nationality: request.nationality ? String(request.nationality).toLowerCase() : undefined,
      idNumber: request.id_number || undefined,
      status: String(request.status || 'PENDING').toLowerCase(),
      price: certificateDue(pricing, request, agreed.get(String(request.id))) || undefined,
      priceSource: certificateSource(pricing, request, agreed.get(String(request.id))),
      paidAmount: request.paid_amount != null ? Number(request.paid_amount) : 0,
      currency: request.currency || undefined,
      requestedAt: safeIsoString(request.requested_at) || null,
      issuedAt: safeIsoString(request.issued_at) || undefined,
      note: request.note || undefined,
      adminNote: request.admin_note || undefined,
      // What it is for (a track has no courseId), its dates, and the money recorded on it that the accounts have not confirmed yet.
      ...(request.bundle_id ? { bundleId: String(request.bundle_id) } : {}),
      ...(request.course_title ? { courseTitle: request.course_title } : {}),
      ...(request.course_start ? { courseStartDate: request.course_start } : {}),
      ...(request.course_end ? { courseEndDate: request.course_end } : {}),
      ...(Number(request.pending_amount) > 0 ? { pendingAmount: Number(request.pending_amount) } : {}),
      ...(Number(request.prior_amount) > 0 ? { priorPaid: Number(request.prior_amount) } : {}),
    });
    return bySubscriber;
  }, {});
}

const PAYMENT_COLUMNS = {
  full: 'id, subscriber_id, course_id, bundle_id, amount, amount_egp, currency, payment_type, payment_method, transaction_id, is_installment, course_expected, `date`, note, '
    + 'status, staff_id, staff_name, from_account, sender_name, source, item_title, cert_type, certificate_request_id, branch, income_no, disbursement_no',
  slim: 'id, subscriber_id, course_id, bundle_id, amount, amount_egp, currency, payment_type, payment_method, transaction_id, is_installment, course_expected, `date`, note, '
    + 'status, staff_id, staff_name, from_account, sender_name, source, item_title, certificate_request_id',
};

/**
 * For each subscriber id: their payments (not deleted), oldest first, as the staff screens show them (the shape of `paymentHistory`).
 *   shape      'full' — what the profile and the main lists send; 'slim' — the two lighter lists, without certType, certId and branch
 *   staffName  'executor' — who really took the money, resolved by lib/paymentExecutor.js so one person reads as one name; the same on the lists and on the profile
 *              (the profile used the name stored on the row until 5 Nov 2026, which spelled one person two ways); 'none' — null (the lite list does not resolve it)
 * A subscriber with no payment has no entry.
 */
async function loadPayments(tenantId, subscriberIds, { shape = 'full', staffName = 'executor' } = {}, db = pool) {
  if (!subscriberIds.length) return {};
  const [rows] = await db.query(
    `SELECT ${PAYMENT_COLUMNS[shape]}
     FROM payments
     WHERE tenant_id=? AND subscriber_id IN (${subscriberIds.map(() => '?').join(',')}) AND deleted_at IS NULL
     ORDER BY \`date\` ASC`,
    [tenantId, ...subscriberIds]
  );
  // A payment made on a certificate request by the request alone names no course: it is the certificate's (lib/certificateData.js).
  const unnamed = rows.filter(row => row.certificate_request_id && !row.course_id && !row.bundle_id && !row.item_title).map(row => row.certificate_request_id);
  const [named] = unnamed.length
    ? await db.query(`SELECT cr.id, ${ITEM_NAME_SQL} AS title FROM certificate_requests cr ${ITEM_JOINS} WHERE cr.tenant_id=? AND cr.id IN (?)`, [tenantId, unnamed]) : [[]];
  const titleOfRequest = new Map(named.map(row => [String(row.id), row.title]));
  const executors = staffName === 'executor' ? await resolvePaymentExecutors(db, tenantId, rows) : new Map();
  return rows.reduce((bySubscriber, p) => {
    const payment = {
      id: p.id,
      amount: Number(p.amount) || 0,
      currency: p.currency || 'EGP',
      // The pounds frozen on a foreign payment: what it is worth in every total (lib/paymentEgp.js).
      ...(p.currency && p.currency !== 'EGP' && p.amount_egp != null ? { amountEgp: Number(p.amount_egp) } : {}),
      paymentType: (p.payment_type || 'other').toLowerCase(),
      paymentMethod: p.payment_method || null,
      transactionId: p.transaction_id || null,
      isInstallment: !!p.is_installment,
      courseId: p.course_id || null,
      bundleId: p.bundle_id || null,
      courseExpected: p.course_expected != null ? Number(p.course_expected) : undefined,
      note: p.note || null,
      at: safeDateOnly(p.date),
      status: p.status || 'paid',
      staffId: p.staff_id || null,
      staffName: executors.get(String(p.id)) ?? null,
      fromAccountNumber: p.from_account || null,
      senderName: p.sender_name || null,
      source: p.source || null,
      itemTitle: p.item_title || titleOfRequest.get(String(p.certificate_request_id)) || null,
      certType: p.cert_type || null,
      certId: p.certificate_request_id || null,
      branch: p.branch || null,
      // Its number in the institute's series: «إيصال إيراد» for money in, «إيصال صرف» for money out; a payment waiting for approval is numbered when approved.
      ...(p.income_no ? { incomeNo: Number(p.income_no) } : {}),
      ...(p.disbursement_no ? { disbursementNo: Number(p.disbursement_no) } : {}),
    };
    // courseExpected stays on the slim rows: the price a booking recorded is one of the three figures the agreed price is read from (lib/clientItems.js).
    if (shape === 'slim') { delete payment.certType; delete payment.certId; delete payment.branch; delete payment.incomeNo; delete payment.disbursementNo; }
    (bySubscriber[p.subscriber_id] ||= []).push(payment);
    return bySubscriber;
  }, {});
}

/**
 * For each subscriber id: the certificates they earned (course_completions, not deleted), newest first, as the staff screens show them (the shape of `certificates`).
 *   printedBy  true — also who printed it (the profile shows it; the lists do not)
 * The title is the course's (Arabic first), or the track's when the completion is of a track. A subscriber with none has no entry.
 */
async function loadCompletions(tenantId, subscriberIds, { printedBy = false } = {}, db = pool) {
  if (!subscriberIds.length) return {};
  const [rows] = await db.query(
    `SELECT cc.id,cc.subscriber_id,cc.course_id,cc.certificate_code,cc.completed_at,cc.status,cc.version,cc.revoked_at,cc.revoke_reason,
            cc.printed_at,${printedBy ? 'cc.printed_by,' : ''}cc.print_count,cc.downloaded_at,cc.download_count,
            COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, cc.item_title) AS title,
            ((b.id IS NOT NULL AND c.id IS NULL) OR (b.id IS NULL AND c.id IS NULL AND cc.item_is_track = 1)) AS is_track
     FROM course_completions cc
     LEFT JOIN courses c ON c.id=cc.course_id AND c.tenant_id=cc.tenant_id
     LEFT JOIN bundles b ON b.id=cc.course_id AND b.tenant_id=cc.tenant_id
     WHERE cc.tenant_id=? AND cc.deleted_at IS NULL AND cc.subscriber_id IN (${subscriberIds.map(() => '?').join(',')})
     ORDER BY cc.completed_at DESC`,
    [tenantId, ...subscriberIds]
  );
  return rows.reduce((bySubscriber, row) => {
    (bySubscriber[row.subscriber_id] ||= []).push({
      id: row.id,
      courseId: row.course_id,
      certificateNumber: row.certificate_code,
      issuedAt: safeIsoString(row.completed_at) || null,
      status: row.status || 'active',
      version: Number(row.version || 1),
      revokedAt: safeIsoString(row.revoked_at) || undefined,
      revokeReason: row.revoke_reason || undefined,
      title: row.title || undefined,
      isTrack: Boolean(Number(row.is_track)),
      printedAt: safeIsoString(row.printed_at) || undefined,
      ...(printedBy ? { printedBy: row.printed_by || undefined } : {}),
      printCount: Number(row.print_count) || 0,
      downloadedAt: safeIsoString(row.downloaded_at) || undefined,
      downloadCount: Number(row.download_count) || 0,
    });
    return bySubscriber;
  }, {});
}

module.exports = { loadHoldings, loadCertificateRequests, loadPayments, loadCompletions };
