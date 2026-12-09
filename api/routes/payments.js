'use strict';
const { hideRevenueFromSupport } = require('../lib/supportRevenue');
const logger = require('../lib/logger');
const express = require('express');
const { paymentEgpSql, unconvertedSql } = require('../lib/paymentEgp');
const router  = express.Router();
const { resolvePaymentExecutors } = require('../lib/paymentExecutor');
const { paymentItemNames } = require('../lib/paymentItemNames');
const { pool } = require('../lib/db');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../middleware/auth');
const { addDaysToDateOnly, cairoDayStartUtc, dateOnlyInTimeZone, isValidDateOnly, safeDateOnly } = require('../lib/dates');
const { BRANCHES, normalizeBranch } = require('../constants/branches');
const { resolveFinancialScope, financialRecordMatches } = require('../lib/financialScope');
const { isDeskBox } = require('../lib/paymentApprovalPolicy');
const { isBranchManager } = require('../lib/branchBooks');
const { logFinancialAudit } = require('../lib/finance');
const { signerName } = require('../lib/staffNames');
const { otherMoneySql } = require('../lib/salesMoney');

// The column is crm_json. Under its old, wrong name every statement here threw and
// the route answered 500 — a maintenance tool that could never have run.
router.post('/api/admin/migrate-branches', requireAuth, requireAdmin, async (req, res) => {
  try {
    const VALID = BRANCHES;
    const normBranch = normalizeBranch;

    // 1. Get leads with NULL/empty branch but crm_json has a branch value
    const [rows] = await pool.query(
      `SELECT id, crm_json FROM leads WHERE tenant_id = ? AND (branch IS NULL OR branch = '') AND crm_json IS NOT NULL`,
      [req.tenantId]
    );

    let fixed = 0;
    const fix1Ids = [], fix1Vals = [];
    for (const row of rows) {
      let crmData = {};
      try { crmData = typeof row.crm_json === 'string' ? JSON.parse(row.crm_json) : (row.crm_json || {}); } catch {}
      const rawBranch = crmData.branch || null;
      const norm = normBranch(rawBranch);
      if (norm && VALID.includes(norm)) {
        fix1Ids.push(row.id);
        fix1Vals.push(norm);
        fixed++;
      }
    }
    if (fix1Ids.length > 0) {
      const caseWhen = fix1Ids.map(() => 'WHEN ? THEN ?').join(' ');
      const caseParams = fix1Ids.flatMap((rowId, i) => [rowId, fix1Vals[i]]);
      await pool.query(
        `UPDATE leads SET branch = CASE id ${caseWhen} END WHERE id IN (${fix1Ids.map(() => '?').join(',')}) AND tenant_id = ?`,
        [...caseParams, ...fix1Ids, req.tenantId]
      );
    }

    // 2. Also fix leads where branch column has lowercase/hyphen value stored as '' by checking crm_json
    // Additionally fix crm_json.branch to match the column
    const [all] = await pool.query(`SELECT id, branch, crm_json FROM leads WHERE tenant_id = ? AND branch IS NOT NULL AND branch != ''`, [req.tenantId]);
    let crmFixed = 0;
    const fix2Ids = [], fix2Vals = [];
    for (const row of all) {
      let crmData = {};
      try { crmData = typeof row.crm_json === 'string' ? JSON.parse(row.crm_json) : (row.crm_json || {}); } catch {}
      const normCol = normBranch(row.branch);
      if (normCol !== row.branch && VALID.includes(normCol)) {
        fix2Ids.push(row.id);
        fix2Vals.push(normCol);
        crmFixed++;
      }
    }
    if (fix2Ids.length > 0) {
      const caseWhen = fix2Ids.map(() => 'WHEN ? THEN ?').join(' ');
      const caseParams = fix2Ids.flatMap((rowId, i) => [rowId, fix2Vals[i]]);
      await pool.query(
        `UPDATE leads SET branch = CASE id ${caseWhen} END WHERE id IN (${fix2Ids.map(() => '?').join(',')}) AND tenant_id = ?`,
        [...caseParams, ...fix2Ids, req.tenantId]
      );
    }

    res.json({ ok: true, fixedFromCrmData: fixed, normalizedColumn: crmFixed, total: rows.length });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

/**
 * The filters of the payments list AND of its summary — one function, so a total can never be taken over other rows than the list shows. Returns the conditions that follow
 * «p.tenant_id = ? AND p.deleted_at IS NULL» (each starting with AND) and their parameters after the tenant id.
 */
// How a client is «assigned to me» (one placeholder: me), per assigned scope; the combined job (sales + collection) is either.
const ASSIGNED_TO = { assigned_cs: 'assigned_cs_id = ?', assigned_sales: 'assigned_sales_id = ?', assigned_both: '? IN (assigned_cs_id, assigned_sales_id)' };

function paymentListFilters(req, { startDate, endDate, channel, paymentType, source, status, subscriberId }) {
  // `source` is read here, not just on /review.
  //
  // The باي موب screen asks for ?source=paymob and this handler destructured
  // four query keys, none of them source. An unread filter is not an empty
  // filter: the condition never reached the WHERE clause, so the tab labelled
  // "الدفع الإلكتروني — منفصل عن الدفعات اللي بيسجّلها الموظفين" was listing
  // every payment in the database, hand-entered cash included, and adding them
  // into its own "إجمالي المحصّل" heading.
  // Non-super-admin staff who are not managers/accountants can only see their own payments
  const requestedBranch = req.query.branch && req.query.branch !== 'all' ? req.query.branch : null;
  const scope = resolveFinancialScope(req, { requestedBranch, allowAssigned: true });
  let sql = '';
  const params = [];
  // Cairo days, to the end of the last one: a plain <= '2026-10-31' stopped at its first second, so the day's payments were left out.
  if (isValidDateOnly(String(startDate || '').slice(0, 10)))   { sql += ' AND p.date >= ?';  params.push(cairoDayStartUtc(String(startDate).slice(0, 10))); }
  if (isValidDateOnly(String(endDate || '').slice(0, 10)))     { sql += ' AND p.date < ?';   params.push(cairoDayStartUtc(addDaysToDateOnly(String(endDate).slice(0, 10), 1))); }
  if (subscriberId) { sql += ' AND p.subscriber_id = ?';   params.push(String(subscriberId)); }
  if (channel)     { sql += ' AND p.payment_method = ?';  params.push(channel); }
  if (paymentType) { sql += ' AND p.payment_type = ?';    params.push(String(paymentType).toUpperCase()); }
  if (source && source !== 'all')  { sql += ' AND p.source = ?'; params.push(String(source)); }
  if (status && status !== 'all') {
    // 'paid' has to cover the legacy NULL, the way /review does — those rows
    // are collected money and a status filter that hides them would under-
    // report the total rather than merely narrow the list.
    if (status === 'paid') sql += " AND (p.status = 'paid' OR p.status IS NULL)";
    else { sql += ' AND p.status = ?'; params.push(String(status)); }
  }
  if (scope.branchId) {
    // The branch's own clients (routes/finance.js, /finance/boxes): a payment
    // filed under Dokki for an online client is not Dokki's money.
    sql += ' AND p.branch_id = ? AND (s.id IS NULL OR s.branch_id = p.branch_id)';
    params.push(scope.branchId);
  } else if (scope.kind === 'assigned_cs' || scope.kind === 'assigned_sales' || scope.kind === 'assigned_both') {
    const assignedToMe = ASSIGNED_TO[scope.kind];
    // Show payments where this staff is recorded as the seller (staff_id match),
    // OR where the subscriber is assigned to this staff — covers the 76% of payments
    // that were entered without staff_id but belong to assigned clients.
    sql += ` AND (p.staff_id = ? OR p.subscriber_id IN (
      SELECT id FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NULL AND ${assignedToMe}
    ))`;
    params.push(scope.staffId, req.tenantId, scope.staffId);
  }
  return { sql, params };
}

const PAYMENT_LIST_FROM = `FROM payments p
               LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id=p.tenant_id
               WHERE p.tenant_id = ? AND p.deleted_at IS NULL`;

router.get('/api/admin/payments', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    // 200 a page, 500 at most: the list carries each payer's number, sender account and receipt picture, and 5,000 a request let anyone with
    // view_financial copy the whole book in a few calls (7 Dec 2026 review, S9). The last caller that paged 5,000 at a time (getPayments) had none left.
    const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 200));
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    const { startDate, endDate, channel, paymentType, source, status, subscriberId } = req.query;
    const filters = paymentListFilters(req, { startDate, endDate, channel, paymentType, source, status, subscriberId });
    let sql = `SELECT p.*, s.name AS subscriber_name, s.phone AS subscriber_phone, s.client_code AS subscriber_client_code
               ${PAYMENT_LIST_FROM}${filters.sql}`;
    const params = [req.tenantId, ...filters.params];
    sql += ' ORDER BY p.date DESC, p.id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    const [rows] = await pool.query(sql, params);
    // Who recorded each one, resolved rather than read off staff_name — see
    // lib/paymentExecutor.js for why that column cannot answer on its own.
    const executors = await resolvePaymentExecutors(pool, req.tenantId, rows);
    const itemName = await paymentItemNames(pool, req.tenantId, rows);
    res.json(rows.map(p => {
      const dateStr = safeDateOnly(p.date);
      return {
        id: p.id,
        subscriberId: p.subscriber_id,
        subscriberName: p.subscriber_name || '',
        subscriberPhone: p.subscriber_phone || '',
        subscriberClientCode: p.subscriber_client_code || null,
        courseId: p.course_id || null,
        bundleId: p.bundle_id || null,
        amount: Number(p.amount) || 0,
        amountEgp: Number(p.amount_egp) || 0,
        currency: p.currency || 'EGP',
        paymentType: (p.payment_type || 'other').toLowerCase(),
        paymentMethod: p.payment_method || null,
        transactionId: p.transaction_id || null,
        isInstallment: !!p.is_installment,
        note: p.note || null,
        at: dateStr,
        status: p.status || 'paid',
        staffId: p.staff_id || null,
        staffName: executors.get(String(p.id)) ?? null,
        fromAccountNumber: p.from_account || null,
        senderName: p.sender_name || null,
        proofUrl: p.proof_url || null,
        source: p.source || null,
        itemTitle: itemName(p),
        certType: p.cert_type || null,
        certId: p.certificate_request_id || null,
        branch: p.branch || null,
      };
    }));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// GET /api/admin/payments/summary — what the list above adds up to, over EVERY row it matches (same filters, same function), not over the 2,000–5,000 it can return. The screens
// that total a list ask for this and draw the rows apart: past the cap a sum of the rows is a different figure and nothing says so.
//   groups   paid (status paid, or none — collected money), refunded, uncollected (every other status — never added to the others)
//   each     { count, totalEgp, courseEgp, certificateEgp, byCurrency, unconverted }: totalEgp is the stored pound value (amount_egp; a pound payment with none counts at its amount,
//            a foreign one with none counts for nothing and is counted in unconverted); certificate money is collection, not course money (the owner, 11 Nov 2026), so it is apart.
const PAYMENT_MONEY_EGP = paymentEgpSql('p');
router.get('/api/admin/payments/summary', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    const { startDate, endDate, channel, paymentType, source, status } = req.query;
    const filters = paymentListFilters(req, { startDate, endDate, channel, paymentType, source, status });
    const [rows] = await pool.query(
      `SELECT CASE WHEN p.status IS NULL OR p.status = 'paid' THEN 'paid' WHEN p.status = 'refunded' THEN 'refunded' ELSE 'uncollected' END AS grp,
              COALESCE(p.currency, 'EGP') AS cur, (UPPER(COALESCE(p.payment_type, '')) = 'CERTIFICATE') AS is_cert, (${otherMoneySql('p')}) AS is_other,
              COUNT(*) AS n, COALESCE(SUM(p.amount), 0) AS amount, COALESCE(SUM(${PAYMENT_MONEY_EGP}), 0) AS egp,
              COALESCE(SUM(${unconvertedSql('p')}), 0) AS unconverted
         ${PAYMENT_LIST_FROM}${filters.sql}
        GROUP BY grp, cur, is_cert, is_other`,
      [req.tenantId, ...filters.params]);
    const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
    const empty = () => ({ count: 0, totalEgp: 0, courseEgp: 0, certificateEgp: 0, otherEgp: 0, byCurrency: {}, unconverted: 0 });
    const groups = { paid: empty(), refunded: empty(), uncollected: empty() };
    for (const row of rows) {
      const group = groups[row.grp];
      group.count += Number(row.n) || 0;
      group.totalEgp = round2(group.totalEgp + Number(row.egp));
      if (Number(row.is_cert)) group.certificateEgp = round2(group.certificateEgp + Number(row.egp));
      else if (Number(row.is_other)) group.otherEgp = round2(group.otherEgp + Number(row.egp));
      else group.courseEgp = round2(group.courseEgp + Number(row.egp));
      group.byCurrency[row.cur] = round2((group.byCurrency[row.cur] || 0) + Number(row.amount));
      group.unconverted += Number(row.unconverted) || 0;
    }
    res.json({ groups });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// GET /api/admin/payments/review — Central payment review: all payments with full details
// Supports: status=pending|paid|failed|all, paymentType, staffId, source, dateFrom, dateTo, search, page
router.get('/api/admin/payments/review', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'confirm_transfers', 'branch_books'), hideRevenueFromSupport(['typeSummary.*.totalEGP']), async (req, res) => {
  try {
    const { status, paymentType, staffId, source, branch, dateFrom, dateTo, search, page = 1, limit: qLimit = 100 } = req.query;
    if ((dateFrom && !isValidDateOnly(dateFrom)) || (dateTo && !isValidDateOnly(dateTo)) || (dateFrom && dateTo && dateFrom > dateTo)) {
      return res.status(400).json({ error: 'Invalid date range' });
    }
    if (status && !['all', 'pending', 'paid', 'failed', 'refunded'].includes(String(status))) {
      return res.status(400).json({ error: 'Invalid payment status' });
    }
    if (String(search || '').length > 120) return res.status(400).json({ error: 'Search is too long' });
    const requestedBranch = branch && branch !== 'all' ? branch : null;
    const scope = resolveFinancialScope(req, { requestedBranch, allowAssigned: true });
    const pageNum = Math.max(1, parseInt(page) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(qLimit) || 100));
    const offset = (pageNum - 1) * pageSize;

    let where = 'p.tenant_id = ? AND p.deleted_at IS NULL';
    const params = [req.tenantId];

    if (status && status !== 'all') {
      if (status === 'paid') {
        where += ` AND (p.status = 'paid' OR p.status IS NULL)`;
      } else {
        where += ` AND p.status = ?`;
        params.push(status);
      }
    }
    if (paymentType && paymentType !== 'all') {
      where += ` AND p.payment_type = ?`;
      params.push(paymentType.toUpperCase());
    }
    if (staffId) {
      where += ` AND p.staff_id = ?`;
      params.push(staffId);
    }
    if (source && source !== 'all') {
      where += ` AND p.source = ?`;
      params.push(source);
    }
    if (scope.branchId) {
      where += ' AND p.branch_id = ?';
      params.push(scope.branchId);
    }
    // 19 Nov 2026: the Dokki books review only what the desk counts — the Dokki cash box and the Dokki visa (lib/paymentApprovalPolicy.js isDeskBox), in every
    // spelling the desk has typed, read from the payments themselves.
    // The branch manager reviews the desk boxes and nothing else, whatever the screen asks (22 Nov 2026).
    if (req.query.desk === '1' || isBranchManager(req)) {
      const [methods] = await pool.query(
        'SELECT DISTINCT payment_method AS m FROM payments WHERE tenant_id=? AND deleted_at IS NULL AND payment_method IS NOT NULL', [req.tenantId]);
      const desk = methods.map(row => row.m).filter(isDeskBox);
      where += desk.length ? ' AND p.payment_method IN (?)' : ' AND 1=0';
      if (desk.length) params.push(desk);
    }
    // What the branch confirmed against its receipts, or what it has not yet.
    if (req.query.branchReview === 'done' || req.query.branchReview === 'waiting') {
      where += ` AND ${req.query.branchReview === 'done' ? '' : 'NOT '}EXISTS (SELECT 1 FROM payment_branch_reviews pbr WHERE pbr.tenant_id = p.tenant_id AND pbr.payment_id = p.id AND pbr.reviewed_at IS NOT NULL)`;
    }
    // The columns are UTC instants and the filter is Cairo days.
    if (isValidDateOnly(String(dateFrom || '').slice(0, 10))) {
      where += ` AND p.date >= ?`;
      params.push(cairoDayStartUtc(String(dateFrom).slice(0, 10)));
    }
    if (isValidDateOnly(String(dateTo || '').slice(0, 10))) {
      where += ` AND p.date < ?`;
      params.push(cairoDayStartUtc(addDaysToDateOnly(String(dateTo).slice(0, 10), 1)));
    }
    if (search) {
      // Left as a contains-scan on purpose. Unlike a client code (^C\d+$) or a
      // complete email, there is no pattern here that reliably marks an
      // identifier: a 6+ character alphanumeric string is just as likely to be a
      // partial phone number or part of a name, so routing it to an exact match
      // would silently return nothing for a perfectly reasonable search.
      where += ` AND (s.name LIKE ? OR s.phone LIKE ? OR p.transaction_id LIKE ? OR p.item_title LIKE ?)`;
      const q = `%${search}%`;
      params.push(q, q, q, q);
    }

    // Restrict non-admin staff to their own payments
    // EXCEPTION: manager/accountant roles see ALL payments regardless of who entered them
    if (scope.kind === 'assigned_cs' || scope.kind === 'assigned_sales' || scope.kind === 'assigned_both') {
      const assignedToMe = ASSIGNED_TO[scope.kind];
      // Show: payments directly attributed to this staff, OR payments for their assigned subscribers
      // Do NOT include random NULL-staff_id payments that belong to other staff's clients
      where += ` AND (p.staff_id = ? OR p.subscriber_id IN
        (SELECT id FROM subscribers
         WHERE tenant_id=? AND deleted_at IS NULL AND ${assignedToMe}))`;
      params.push(scope.staffId, req.tenantId, scope.staffId);
    }

    const countParams = [...params];
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM payments p
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id=p.tenant_id
       WHERE ${where}`,
      countParams
    );

    // Cursor (keyset) pagination — opt-in via ?cursor=, else offset. Perf #14.
    let pagWhere = where, pagParams = [...params, pageSize, offset], pagTail = 'LIMIT ? OFFSET ?', nextCursorFn = null;
    if (req.query.cursor) {
      const { keyset } = require('../lib/pagination');
      const ks = keyset(req.query, { col: 'p.date', idCol: 'p.id', limit: pageSize, maxLimit: 200 });
      pagWhere = `${where} AND ${ks.where}`;
      pagParams = [...params, ...ks.params, ks.limit];
      pagTail = 'LIMIT ?';
      nextCursorFn = ks.nextCursor;
    }
    const dataParams = pagParams;
    const [rows] = await pool.query(
      `SELECT p.*,
              s.name AS subscriber_name, s.phone AS subscriber_phone,
              s.client_code AS subscriber_client_code, s.email AS subscriber_email,
              c.title_ar AS course_title_ar, c.title AS course_title,
              LOWER(st.role) AS staff_role, bb.title AS bundle_title,
              pbr.reviewed_at AS branch_reviewed_at, pbr.reviewed_by AS branch_reviewed_by, pbr.note AS branch_review_note, pbr.noted_by AS branch_noted_by
       FROM payments p
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id=p.tenant_id
       LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id=p.tenant_id
       LEFT JOIN staff st ON st.id = p.staff_id AND st.tenant_id=p.tenant_id
       LEFT JOIN bundles bb ON bb.id = p.bundle_id AND bb.tenant_id=p.tenant_id
       LEFT JOIN payment_branch_reviews pbr ON pbr.tenant_id = p.tenant_id AND pbr.payment_id = p.id
       WHERE p.deleted_at IS NULL AND ${pagWhere}
       ORDER BY p.date DESC, p.id DESC
       ${pagTail}`,
      dataParams
    );
    if (nextCursorFn) { const nc = nextCursorFn(rows); if (nc) res.set('X-Next-Cursor', nc); }

    // Also get paymob/online orders (from orders table) for unified view
    // Only when not filtering by staffId (those are online/automatic)
    let onlineOrders = [];
    if (scope.kind === 'all' && !scope.branchId && (!staffId || source === 'paymob') && !req.query.branchReview && req.query.desk !== '1') {
      let oFilters = '';
      const oParams = [req.tenantId];
      // Dedupe: a successful paymob order is ALSO written into `payments`
      // (id = 'paymob-' + order.id, same transaction_id). Without this guard the
      // same online sale appears twice in the unified list (once as a payment,
      // once as an order) and inflates any client-side total. Only surface orders
      // that have NO twin payment row (e.g. legacy orders predating the sync).
      // Two lookups, not one with an OR: an OR between the primary key and transaction_id uses neither index,
      // so every order read every payment (measured: this list never returned at 40,000 payments).
      // Written as two LEFT JOINs that must find nothing, not as NOT EXISTS: the optimizer turned each NOT EXISTS into a
      // materialised table of 19,000 payments and sorted every paid order against them (2.7 s on the lab); the joins walk
      // the orders newest first, look each one's twin up by key and stop at the 200th row (5–26 ms).
      oFilters += ` AND p1.id IS NULL AND p2.id IS NULL`;
      if (dateFrom) { oFilters += ` AND orders.created_at >= ?`; oParams.push(dateFrom); }
      if (dateTo)   { oFilters += ` AND orders.created_at < ?`; oParams.push(addDaysToDateOnly(dateTo, 1)); }
      if (search)   { oFilters += ` AND (orders.customer_name LIKE ? OR orders.customer_email LIKE ?)`; oParams.push(`%${search}%`, `%${search}%`); }
      if (paymentType && paymentType !== 'all') {
        oFilters += ` AND orders.type = ?`; oParams.push(paymentType.toLowerCase());
      }
      // Only include online orders on page 1 when no status/source filter that excludes them
      const includeOnline = (!status || status === 'all' || status === 'paid') && (!source || source === 'all' || source === 'paymob');
      if (includeOnline && pageNum === 1) {
        const [oRows] = await pool.query(
             `SELECT orders.id, orders.customer_name, orders.customer_email, orders.customer_phone, orders.amount, orders.currency,
                     orders.type AS payment_type, orders.item_title, orders.transaction_id, orders.payment_method,
                     orders.created_at AS date, 'paid' AS status, 'paymob' AS source
              FROM orders FORCE INDEX (idx_orders_tenant_status_created)
              LEFT JOIN payments p1 ON p1.id = CONCAT('paymob-', orders.id) AND p1.tenant_id = orders.tenant_id AND p1.deleted_at IS NULL
              LEFT JOIN payments p2 ON orders.transaction_id IS NOT NULL AND orders.transaction_id <> ''
                                   AND p2.transaction_id = orders.transaction_id AND p2.tenant_id = orders.tenant_id AND p2.deleted_at IS NULL
              WHERE orders.tenant_id=? AND orders.status='paid' ${oFilters}
              ORDER BY orders.created_at DESC LIMIT 200`,
            oParams
        );
        onlineOrders = oRows.map(o => ({
            id: o.id, subscriberId: null, subscriberName: o.customer_name || '',
            subscriberPhone: o.customer_phone || '', subscriberEmail: o.customer_email || '',
            subscriberClientCode: null, courseId: null, bundleId: null,
            amount: Number(o.amount) || 0, currency: o.currency || 'EGP',
            paymentType: (o.payment_type || 'course').toLowerCase(),
            paymentMethod: o.payment_method || 'paymob',
            transactionId: o.transaction_id || null, isInstallment: false,
            note: null, at: safeDateOnly(o.date),
            status: 'paid', staffId: null, staffName: 'موقع (أونلاين)', fromAccountNumber: null,
            source: 'paymob', itemTitle: o.item_title || null, certType: null,
            courseTitleAr: null, courseTitle: null,
        }));
      }
    }

    const executors = await resolvePaymentExecutors(pool, req.tenantId, rows);
    const mappedRows = rows.map(p => {
      const dateStr = safeDateOnly(p.date);
      return {
        id: p.id, subscriberId: p.subscriber_id,
        subscriberName: p.subscriber_name || '', subscriberPhone: p.subscriber_phone || '',
        subscriberEmail: p.subscriber_email || '', subscriberClientCode: p.subscriber_client_code || null,
        courseId: p.course_id || null, bundleId: p.bundle_id || null,
        amount: Number(p.amount) || 0, currency: p.currency || 'EGP',
        paymentType: (p.payment_type || 'other').toLowerCase(),
        paymentMethod: p.payment_method || null,
        transactionId: p.transaction_id || null, isInstallment: !!p.is_installment,
        note: p.note || null, at: dateStr,
        status: p.status || 'paid',
        staffId: p.staff_id || null, staffName: executors.get(String(p.id)) ?? null,
        // A collection officer's booking is confirmed against a transfer, so
        // the review screen has to know whose it is.
        staffRole: p.staff_role || null, linkedTransferId: p.linked_transfer_id || null,
        fromAccountNumber: p.from_account || null,
        senderName: p.sender_name || null,
        proofUrl: p.proof_url || null,
        source: p.source || null,
        itemTitle: p.item_title || null, certType: p.cert_type || null,
        certId: p.certificate_request_id || null,
        // A track's payment named nothing here — no course, so no title.
        courseTitleAr: p.course_title_ar || null, courseTitle: p.course_title || p.bundle_title || null,
        branchReviewedAt: p.branch_reviewed_at || null, branchReviewedBy: p.branch_reviewed_by || null,
        branchReviewNote: p.branch_review_note || null, branchNotedBy: p.branch_noted_by || null,
      };
    });

    // Summary by type (for accounting breakdown)
    //
    // Sums the frozen EGP snapshot, like every other revenue aggregate in the
    // codebase (analytics/dashboard, analytics/financial, analytics/sales,
    // crm-tools all use SUM(amount_egp)). This one summed p.amount behind
    // `AND p.currency='EGP'`, so a SAR or USD payment contributed nothing at
    // all — amount_egp holds its converted value and was simply not read. The
    // accounting breakdown therefore under-reported against the totals shown
    // beside it, with no filter or label saying anything had been left out.
    const [typeSummary] = await pool.query(
      `SELECT p.payment_type,
              SUM(CASE WHEN (p.status='paid' OR p.status IS NULL) THEN COALESCE(${paymentEgpSql('p')}, 0) ELSE 0 END) AS total_egp,
              COUNT(*) AS count,
              SUM(CASE WHEN p.status='pending' THEN 1 ELSE 0 END) AS pending_count
       FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id=p.tenant_id
       WHERE p.deleted_at IS NULL AND ${where}
       GROUP BY p.payment_type`,
      countParams
    );

    // The cards over the list count every row the filter matches, not the page the screen holds.
    const today = dateOnlyInTimeZone();
    const [byCurrency] = await pool.query(
      `SELECT p.currency, SUM(p.status = 'pending') AS pending, SUM(CASE WHEN p.status = 'pending' THEN p.amount ELSE 0 END) AS pending_amount,
              SUM(p.date >= ? AND p.date < ?) AS today
         FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id=p.tenant_id
        WHERE p.deleted_at IS NULL AND ${where}
        GROUP BY p.currency`,
      [cairoDayStartUtc(today), cairoDayStartUtc(addDaysToDateOnly(today, 1)), ...countParams]
    );
    const summary = { pendingCount: 0, todayCount: 0, pendingByCurrency: {} };
    for (const row of byCurrency) {
      summary.pendingCount += Number(row.pending) || 0;
      summary.todayCount += Number(row.today) || 0;
      if (Number(row.pending_amount)) summary.pendingByCurrency[row.currency || 'EGP'] = Number(row.pending_amount);
    }

    res.json({
      total: Number(total),
      page: pageNum,
      pageSize,
      summary,
      rows: [...mappedRows, ...onlineOrders],
      typeSummary: typeSummary.map(t => ({
        paymentType: (t.payment_type || 'other').toLowerCase(),
        totalEGP: Number(t.total_egp) || 0,
        count: Number(t.count) || 0,
        pendingCount: Number(t.pending_count) || 0,
      })),
    });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// POST /api/admin/payments/:id/branch-review  { action: 'confirm' | 'note', note? }
// 19 Nov 2026: the Dokki books check a payment in the Dokki cash box or the Dokki visa against the receipts («تأكيد») or write a note on it («ملاحظة»).
// The same people who open the review (its GET above), within their branch; only a payment the desk counts, and only one that is confirmed.
router.post('/api/admin/payments/:id/branch-review', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'confirm_transfers', 'branch_books'), async (req, res) => {
  try {
    const action = String(req.body?.action || '');
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!['confirm', 'note'].includes(action)) return res.status(400).json({ error: 'الإجراء مش معروف', code: 'BAD_ACTION' });
    if (action === 'note' && !note) return res.status(400).json({ error: 'اكتب الملاحظة', code: 'NOTE_REQUIRED' });
    const [[payment]] = await pool.query(
      'SELECT id, status, payment_method, branch_id FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [req.params.id, req.tenantId]);
    const scope = resolveFinancialScope(req, { requestedBranch: null, allowAssigned: false });
    if (!payment || !financialRecordMatches(scope, payment)) return res.status(404).json({ error: 'الدفعة مش موجودة', code: 'NOT_FOUND' });
    if (!isDeskBox(payment.payment_method)) return res.status(409).json({ error: 'المراجعة هنا لخزنة الدقي وفيزا الدقي بس', code: 'NOT_DESK_BOX' });
    if (action === 'confirm' && payment.status !== 'paid') return res.status(409).json({ error: 'الدفعة دي لسه مش متأكدة', code: 'NOT_PAID' });
    const who = signerName(req);
    if (action === 'confirm') {
      await pool.query(
        `INSERT INTO payment_branch_reviews (tenant_id, payment_id, reviewed_at, reviewed_by) VALUES (?,?,NOW(),?)
         ON DUPLICATE KEY UPDATE reviewed_at=COALESCE(reviewed_at, VALUES(reviewed_at)), reviewed_by=COALESCE(reviewed_by, VALUES(reviewed_by))`,
        [req.tenantId, payment.id, who]);
    } else {
      await pool.query(
        `INSERT INTO payment_branch_reviews (tenant_id, payment_id, note, noted_by, noted_at) VALUES (?,?,?,?,NOW())
         ON DUPLICATE KEY UPDATE note=VALUES(note), noted_by=VALUES(noted_by), noted_at=VALUES(noted_at)`,
        [req.tenantId, payment.id, note, who]);
    }
    await logFinancialAudit({
      entityType: 'payment', entityId: payment.id, action: action === 'confirm' ? 'branch_review_confirm' : 'branch_review_note',
      oldData: null, newData: action === 'note' ? { note } : { confirmed: true }, amount: 0, actor: req.user?.email || who, tenantId: req.tenantId,
    }).catch(() => {});
    const [[row]] = await pool.query('SELECT reviewed_at, reviewed_by, note, noted_by FROM payment_branch_reviews WHERE tenant_id=? AND payment_id=?', [req.tenantId, payment.id]);
    res.json({ ok: true, branchReviewedAt: row.reviewed_at, branchReviewedBy: row.reviewed_by, branchReviewNote: row.note, branchNotedBy: row.noted_by });
  } catch (e) {
    logger.error('[payments/branch-review]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
