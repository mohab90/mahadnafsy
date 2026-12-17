'use strict';

const { canonicalChannel } = require('../lib/paymentChannels');
const { hideRevenueFromSupport } = require('../lib/supportRevenue');

// GET /api/admin/orders/page — «الطلبات والمدفوعات», one page at a time, filtered and counted in the database (6 Nov 2026).
//
// The screen drew GET /api/admin/orders: the 500 newest orders and the 500 newest payments (plus every pending one) merged by the server into one array, which the
// browser then searched, filtered, counted and added up — so every figure on it was the figure of the newest thousand rows, and the page downloaded them whole.
// This is the same merged list (the orders table, then every payment no order already covers, marked source 'crm') as one SQL union, and the browser asks for:
//   rows     one page (pageSize <= 100) of the chosen tab
//   total    how many rows the tab holds under the filters, and totals its amounts per currency (the screen converts at its rates, as it always did)
//   counts   the three tabs' sizes under the same filters
//   stats    the whole book, no filters: the counts by status, the paid revenue per currency, the last seven days and the month, in Cairo's days
//   facets   the staff names and the payment methods in use, for the two drop-downs
//
// Same door as GET /api/admin/orders (view_orders, the financial scope: a branch's own, an assigned client's). Not copied from it: the page keeps the rule that a
// payment already covered by an order with the same transaction reference is not listed twice, except while it is pending.

const express = require('express');
const { pool, cached } = require('../lib/db');
const { amountEgpSql, paymentEgpSql } = require('../lib/paymentEgp');
const logger = require('../lib/logger');
const { requireAuth, requireAdminOrStaff, requirePermission, holdsOwnerPowers } = require('../middleware/auth');
const { financialScopeClause, resolveFinancialScope } = require('../lib/financialScope');
const { resolvePaymentExecutors } = require('../lib/paymentExecutor');
const { paymentsRecordedByCaller } = require('../lib/paymentApprovalPolicy');
const { duplicateHints } = require('../lib/duplicateTransfers');
const { bookingFullPrices } = require('../lib/bookingFullPrice');
const { kindSql, kindOf, kindsAndOwners } = require('../lib/paymentKinds');
const { addDaysToDateOnly, cairoDayStartUtc, cairoToday, dateOnlyInTimeZone, isValidDateOnly, safeIsoString } = require('../lib/dates');
const { UNFINISHED_CHECKOUT_SQL } = require('../lib/waitingReview');

const router = express.Router();

const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const escapeLike = value => String(value).replace(/[\\%_]/g, match => `\\${match}`);
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;

// The two halves of the merged list, with the columns the screen reads. `at` is the instant the row is sorted and filtered by: an order's creation, a payment's date.
// `staff` is the name the staff filter matches: the staff row an id points at, else the name as stored (the rows themselves are named by resolvePaymentExecutors).
// withKind: each row carries its kind (lib/paymentKinds.js) — an order the kind of the payment it produced — for the «النوع» filter; worked out only when it is asked.
function halvesOf(scopeFor, tenantId, { withKind = false } = {}) {
  const orderScope = scopeFor('o.branch_id');
  const paymentScope = scopeFor('p.branch_id');
  const orders = {
    closed: orderScope.sql === ' AND 1=0',
    params: [tenantId, ...orderScope.params],
    sql: `
    SELECT o.id AS id, 'order' AS src, LOWER(COALESCE(o.type, 'course')) AS type, LOWER(COALESCE(o.status, 'paid')) AS status, o.amount AS amount,
           COALESCE(o.currency, 'EGP') AS currency, o.payment_method AS payment_method, o.customer_name AS customer_name, o.customer_email AS customer_email,
           o.customer_phone AS customer_phone, o.transaction_id AS transaction_id, o.subscriber_id AS subscriber_id, o.course_id AS course_id,
           o.bundle_id AS bundle_id, o.item_id AS item_id, o.item_title AS item_title, o.staff_id AS staff_id, o.staff_name AS staff_name,
           COALESCE(NULLIF(o.staff_name, ''), '') AS staff, o.branch_id AS branch_id, o.created_at AS at, o.created_at AS created_at, o.paid_at AS paid_at,
           o.notes AS note, 0 AS is_installment, NULL AS from_account, NULL AS sender_name, NULL AS proof_url, o.linked_transfer_id AS linked_transfer_id,
           s.client_code AS client_code, CASE WHEN o.type = 'certificate' THEN o.item_id END AS cert_request, NULL AS pay_source, ${amountEgpSql('o')} AS egp${withKind ? `,
           COALESCE((SELECT ${kindSql('pk')} FROM payments pk WHERE pk.tenant_id = o.tenant_id AND o.transaction_id <> '' AND pk.transaction_id = o.transaction_id AND pk.deleted_at IS NULL LIMIT 1),
                    IF(o.type = 'certificate', 'certificate', 'new')) AS kind` : ''}
      FROM orders o
      LEFT JOIN subscribers s ON s.id = o.subscriber_id AND s.tenant_id = o.tenant_id
     WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND NOT ${UNFINISHED_CHECKOUT_SQL('o')}${orderScope.sql}`,
  };
  const payments = {
    closed: paymentScope.sql === ' AND 1=0',
    params: [tenantId, ...paymentScope.params],
    sql: `
    SELECT p.id AS id, 'crm' AS src, LOWER(COALESCE(NULLIF(p.payment_type, ''), 'course')) AS type, LOWER(COALESCE(NULLIF(p.status, ''), 'paid')) AS status, p.amount AS amount,
           COALESCE(NULLIF(p.currency, ''), 'EGP') AS currency, COALESCE(NULLIF(p.payment_method, ''), 'MANUAL') AS payment_method, COALESCE(s.name, '') AS customer_name,
           COALESCE(s.email, '') AS customer_email, COALESCE(s.phone, '') AS customer_phone, p.transaction_id AS transaction_id, p.subscriber_id AS subscriber_id,
           p.course_id AS course_id, p.bundle_id AS bundle_id, COALESCE(p.course_id, p.bundle_id, '') AS item_id,
           CASE WHEN p.note IS NOT NULL AND p.note <> '' THEN LEFT(CONCAT(LOWER(COALESCE(p.payment_type, '')), ' — ', p.note), 80) ELSE COALESCE(NULLIF(p.payment_type, ''), 'دفعة يدوية') END AS item_title,
           p.staff_id AS staff_id, p.staff_name AS staff_name, COALESCE(st.name, NULLIF(p.staff_name, ''), '') AS staff, p.branch_id AS branch_id, p.date AS at, p.created_at AS created_at,
           NULL AS paid_at, p.note AS note, COALESCE(p.is_installment, 0) AS is_installment, p.from_account AS from_account, p.sender_name AS sender_name, p.proof_url AS proof_url,
           NULL AS linked_transfer_id, s.client_code AS client_code, p.certificate_request_id AS cert_request, p.source AS pay_source, ${paymentEgpSql('p')} AS egp${withKind ? `, ${kindSql('p')} AS kind` : ''}
      FROM payments p
      LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      LEFT JOIN staff st ON st.id = p.staff_id AND st.tenant_id = p.tenant_id
      LEFT JOIN (SELECT DISTINCT tenant_id, transaction_id FROM orders WHERE transaction_id IS NOT NULL AND transaction_id <> '' AND deleted_at IS NULL) ot
             ON ot.tenant_id = p.tenant_id AND ot.transaction_id = p.transaction_id
      -- An order confirmed before 17 Nov 2026 kept the payment's id as its number while the payment had the transfer's: known by that id too.
      LEFT JOIN (SELECT DISTINCT tenant_id, transaction_id FROM orders WHERE transaction_id LIKE 'manual-%' AND deleted_at IS NULL) oi
             ON oi.tenant_id = p.tenant_id AND oi.transaction_id = p.id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.amount > 0${paymentScope.sql}
       AND (COALESCE(p.status, 'paid') = 'pending' OR (ot.transaction_id IS NULL AND oi.transaction_id IS NULL))`,
  };
  return { orders, payments };
}

const PICKABLE_BRANCHES = ['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD', 'DAQQI']; // Tagamoa is stopped (the owner, 26 Nov 2026)

const TABS = {
  review: "status = 'pending' AND type <> 'transfer'",
  accepted: "status = 'paid' AND type <> 'transfer'",
  failed: "status IN ('failed', 'refunded') AND type <> 'transfer'",
};
const TAB_CASE = `CASE WHEN type = 'transfer' THEN NULL WHEN status = 'pending' THEN 'review' WHEN status = 'paid' THEN 'accepted' WHEN status IN ('failed', 'refunded') THEN 'failed' END`;

router.get('/api/admin/orders/page', requireAuth, requireAdminOrStaff, requirePermission('view_orders'), hideRevenueFromSupport(['totals.*', 'stats.revenue.*', 'stats.today.*', 'stats.month.*', 'stats.daily.*.*']), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null, allowAssigned: true });
    const scopeFor = column => financialScopeClause(scope, { branchColumn: column, subscriberAlias: 's' });
    const kind = kindOf(req.query.kind);
    const halves = halvesOf(scopeFor, req.tenantId, { withKind: Boolean(kind) });
    if (halves.orders.closed) return res.json(emptyAnswer());

    const tab = Object.prototype.hasOwnProperty.call(TABS, req.query.tab) ? req.query.tab : 'review';
    const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 50, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 0, 0);

    // The filters the three tab counts share.
    let filters = '';
    const filterParams = [];
    const search = String(req.query.q || '').trim().slice(0, 100);
    if (search) {
      // 13 Nov 2026, «دفعات بتتسجل ومش بتظهر للحسابات»: the accounts desk looks a payment up by what the transfer says — its operation number, the
      // number it came from, who sent it — or by the client's phone or code, and the search read none of those (only the row id, the item, the client's
      // name and the employee's), so a payment that was there was «not found».
      const like = `%${escapeLike(search)}%`;
      const columns = ['id', 'item_title', 'customer_name', 'staff', 'transaction_id', 'customer_phone', 'customer_email', 'client_code', 'sender_name', 'from_account'];
      const clauses = columns.map(column => `${column} LIKE ?`);
      const params = columns.map(() => like);
      // A phone is stored without its leading zero or country code («1062467048»): a number typed as people say it is tried without them too.
      const digits = search.replace(/[\s()+-]/g, '');
      const bare = /^\d{7,15}$/.test(digits) ? digits.replace(/^(?:0020|20|0)/, '') : '';
      if (bare && bare !== search) {
        for (const column of ['customer_phone', 'from_account']) { clauses.push(`${column} LIKE ?`); params.push(`%${bare}%`); }
      }
      filters += ` AND (${clauses.join(' OR ')})`;
      filterParams.push(...params);
    }
    if (req.query.type && req.query.type !== 'all') { filters += ' AND type = ?'; filterParams.push(String(req.query.type).toLowerCase()); }
    // 10 Dec 2026, the owner: «في فلتر الانواع اقدر افلتر كورس جديد ولا تدوير ولا شهاده جديدة ولا قسط شهاده ولا كارنيه».
    if (kind) { filters += ' AND kind = ?'; filterParams.push(kind); }
    // The amount a transfer arrived with: the pending rows it can be linked to (the «ربط» dialog).
    if (req.query.amount !== undefined && req.query.amount !== '' && Number.isFinite(Number(req.query.amount))) { filters += ' AND amount = ?'; filterParams.push(Number(req.query.amount)); }
    if (req.query.staff && req.query.staff !== 'all') { filters += ' AND staff = ?'; filterParams.push(String(req.query.staff)); }
    // The stored spellings the screen worked out for the method it was asked for (it holds the vocabulary: shared/paymentMethods.ts).
    if (typeof req.query.methods === 'string') {
      const spellings = req.query.methods.split('\u001f').filter(Boolean).slice(0, 60);
      filters += spellings.length ? ` AND payment_method IN (${spellings.map(() => '?').join(',')})` : ' AND 1=0';
      filterParams.push(...spellings);
    }
    if (isDate(req.query.from) && isValidDateOnly(req.query.from)) { filters += ' AND at >= ?'; filterParams.push(cairoDayStartUtc(req.query.from)); }
    if (isDate(req.query.to) && isValidDateOnly(req.query.to)) { filters += ' AND at < ?'; filterParams.push(cairoDayStartUtc(addDaysToDateOnly(req.query.to, 1))); }

    // Cairo's days for the head of the screen: today and the six before it, and the month so far.
    const today = cairoToday();
    const days = Array.from({ length: 7 }, (_, i) => addDaysToDateOnly(today, i - 6));
    // One cell per day and one for the month, summed per currency (GROUP BY currency below).
    // Each cell has its own name: on the first of a month the month's cell asks exactly what today's asks, and two columns of one name are one in a row (1 Dec 2026: «إيراد الشهر» was 0).
    const monthStart = cairoDayStartUtc(`${today.slice(0, 7)}-01`);
    const ranges = [...days.map(day => [cairoDayStartUtc(day), cairoDayStartUtc(addDaysToDate(day))]), [monthStart, cairoDayStartUtc(addDaysToDate(today))]];
    const rangeSelects = ranges.map((_, i) => `COALESCE(SUM(CASE WHEN status = 'paid' AND type <> 'transfer' AND at >= ? AND at < ? THEN amount END), 0) AS c${i}`);
    // and each cell in pounds, every payment at its own pound value (lib/paymentEgp.js), as the management page and the accounts add it: the screen converted the
    // currencies itself and said «إيراد الشهر 178,930» against their 178,936 (6 Dec 2026, L16)
    const egpSelects = ranges.map((_, i) => `COALESCE(SUM(CASE WHEN status = 'paid' AND type <> 'transfer' AND at >= ? AND at < ? THEN egp END), 0) AS e${i}`);
    const rangeParams = ranges.flat();

    // Each half of the list is asked on its own, from its own table's indexes, and the two answers are put together here: the union as one derived table was
    // materialised in full (100,000 rows on the lab) for every query, 0.7 s a page.
    // The placeholders run in the order they stand in the text: the SELECT list's (lead), the half's own (its tenant and scope), then the tail's (the filters).
    const both = (select, tail, params, lead = []) => Promise.all([halves.orders, halves.payments].map(half => pool.query(`${select} FROM (${half.sql}) d ${tail}`, [...lead, ...half.params, ...params]).then(([result]) => result)));
    // «figures:» — kept 15 s and dropped by the first write after them (lib/db.js cached): the whole book's figures and the two drop-downs do not depend on the
    // filters, so a change of filter or page asks the database for the page and its counts only.
    const bookKey = `figures:orders-desk:${req.tenantId}:${JSON.stringify([scope.kind, scope.branchId || '', scope.staffId || '', today])}`;
    const book = cached(bookKey, 15_000, async () => {
      const [statuses, rangeRows, staffs, methods] = await Promise.all([
        both('SELECT status, type, currency, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount', 'GROUP BY status, type, currency', []),
        both(`SELECT currency, ${rangeSelects.join(', ')}, ${egpSelects.join(', ')}`, 'GROUP BY currency', [], [...rangeParams, ...rangeParams]),
        both('SELECT DISTINCT staff AS name', "WHERE staff <> '' LIMIT 200", []),
        both('SELECT DISTINCT payment_method AS method', "WHERE payment_method IS NOT NULL AND payment_method <> '' LIMIT 200", []),
      ]);
      // currency → the day cells and the month cell, the two halves added
      const cellsOf = {}; const egpCells = ranges.map(() => 0);
      for (const row of rangeRows.flat()) {
        const values = ranges.map((_, i) => Number(row[`c${i}`]) || 0);
        cellsOf[row.currency] = (cellsOf[row.currency] || values.map(() => 0)).map((total, i) => total + values[i]);
        ranges.forEach((_, i) => { egpCells[i] += Number(row[`e${i}`]) || 0; });
      }
      return {
        statusRows: statuses.flat(),
        cellsOf, egpCells,
        staffNames: [...new Set(staffs.flat().map(row => row.name))].sort(),
        methodNames: [...new Set(methods.flat().map(row => row.method))],
      };
    });
    const wanted = (page + 1) * pageSize;
    // What is waiting is read in the order it was RECORDED: a payment taken last week and typed in today is today's work, and by its own date it sat
    // pages down, under everything dated after it — the officer saw it «بانتظار المسئول» and the desk never met it (13 Nov 2026). The other tabs stay
    // by the day the money is dated.
    const newestBy = tab === 'review' ? 'created_at' : 'at';
    const [tabHalves, totalHalves, { statusRows, cellsOf, egpCells, staffNames, methodNames }] = await Promise.all([
      both('SELECT *', `WHERE ${TABS[tab]}${filters} ORDER BY ${newestBy} DESC, id LIMIT ?`, [...filterParams, wanted]),
      both(`SELECT ${TAB_CASE} AS tab, currency, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount`, `WHERE 1=1${filters} GROUP BY tab, currency`, filterParams),
      book,
    ]);
    // «قيد المراجعة» shows the payments the desk recorded first, then the website's unpaid orders; every tab is newest first.
    const merged = [...tabHalves[0], ...tabHalves[1]].sort((a, b) =>
      (tab === 'review' ? Number(b.src === 'crm') - Number(a.src === 'crm') : 0)
      || new Date(b[newestBy]).getTime() - new Date(a[newestBy]).getTime() || String(a.id).localeCompare(String(b.id)));
    const tabRows = merged.slice(page * pageSize, wanted);
    const totalRows = totalHalves.flat();

    const counts = { review: 0, accepted: 0, failed: 0 };
    const totals = { EGP: 0, SAR: 0, USD: 0 };
    for (const row of totalRows) {
      if (!row.tab) continue;
      counts[row.tab] += Number(row.n);
      if (row.tab === tab && row.currency in totals) totals[row.currency] = round2(totals[row.currency] + Number(row.amount));
    }
    const stats = { total: 0, paid: 0, pending: 0, failed: 0, refunded: 0, revenue: { EGP: 0, SAR: 0, USD: 0 } };
    for (const row of statusRows) {
      const n = Number(row.n);
      stats.total += n;
      if (row.status === 'paid') {
        stats.paid += n;
        if (row.type !== 'transfer' && row.currency in stats.revenue) stats.revenue[row.currency] = round2(stats.revenue[row.currency] + Number(row.amount));
      } else if (row.status === 'pending') stats.pending += n;
      else if (row.status === 'failed') stats.failed += n;
      else if (row.status === 'refunded') stats.refunded += n;
    }
    const cell = (currency, at) => round2((cellsOf[currency] || [])[at] || 0);
    const daily = days.map((day, i) => ({ day, EGP: cell('EGP', i), SAR: cell('SAR', i), USD: cell('USD', i), egp: round2(egpCells[i]) }));
    const month = { EGP: cell('EGP', 7), SAR: cell('SAR', 7), USD: cell('USD', 7), egp: round2(egpCells[7]) };

    // The page's rows, shaped as GET /api/admin/orders shapes them: who recorded a payment, a payment's moment, an order's transfer screenshot.
    const paymentRows = tabRows.filter(row => row.src === 'crm');
    const orderIds = tabRows.filter(row => row.src === 'order').map(row => row.id);
    const [executors, proofs, twins, mine] = await Promise.all([
      resolvePaymentExecutors(pool, req.tenantId, paymentRows),
      orderIds.length
        ? pool.query(`SELECT pp.order_id, pp.proof_url FROM payment_proofs pp
                       WHERE pp.tenant_id = ? AND pp.order_id IN (${orderIds.map(() => '?').join(',')}) AND pp.proof_url IS NOT NULL ORDER BY pp.submitted_at ASC`, [req.tenantId, ...orderIds]).then(([result]) => result)
        : [],
      // A request that looks like a second copy of another of the same client (lib/duplicateTransfers.js) — marked, never refused.
      duplicateHints(pool, req.tenantId, tabRows),
      // The payments this caller recorded: the server refuses them its confirmation (PAYMENT_SELF_APPROVAL), so the page does not offer it (4 Dec 2026).
      paymentsRecordedByCaller(pool, req, { tenantId: req.tenantId, rows: paymentRows }),
    ]);
    const proofOf = new Map(proofs.map(row => [row.order_id, row.proof_url]));
    // The discount a booking was given and its reason, said apart from the note for the accountant (4 Dec 2026, the owner): the figure is the payment's
    // own (subscriber-payments.js stores it), the reason the «سبب الخصم» the booking wrote.
    const [discounts] = paymentRows.length
      ? await pool.query(`SELECT id, discount FROM payments WHERE tenant_id = ? AND id IN (${paymentRows.map(() => '?').join(',')}) AND discount > 0`, [req.tenantId, ...paymentRows.map(row => row.id)])
      : [[]];
    const discountOf = new Map(discounts.map(row => [String(row.id), Number(row.discount)]));
    const reasonOf = note => { const found = /(?:سبب الخصم|سبب السعر): ([^|]+)/.exec(String(note || '')); return found ? found[1].trim() : null; };
    // «جمب كورس نكتب هو عميل جديد ولا قديم» (12 Nov 2026): a client is old on a row when they had paid for something before that row's day. One query for the
    // page's clients, not one per row and not inside the union (it is counted over the whole book).
    const clientIds = [...new Set(tabRows.map(row => row.subscriber_id).filter(Boolean))];
    const [firstPaid] = clientIds.length
      ? await pool.query(
        `SELECT subscriber_id, MIN(date) AS first_day FROM payments
          WHERE tenant_id = ? AND subscriber_id IN (${clientIds.map(() => '?').join(',')}) AND deleted_at IS NULL AND COALESCE(NULLIF(status, ''), 'paid') = 'paid' AND amount > 0
          GROUP BY subscriber_id`, [req.tenantId, ...clientIds])
      : [[]];
    const firstDayOf = new Map(firstPaid.map(row => [String(row.subscriber_id), safeIsoString(row.first_day).slice(0, 10)]));
    const clientIsNew = row => {
      if (!row.subscriber_id) return null;
      const first = firstDayOf.get(String(row.subscriber_id));
      return !first || first >= safeIsoString(row.at).slice(0, 10);
    };
    // Every transfer that confirmed a row's payment (a payment may have several, migration 387) — one indexed query for the page, an order through the payment it produced.
    const paymentKeys = [...new Set(tabRows.flatMap(row => (row.src === 'crm' ? [row.id] : [row.id, row.transaction_id])).filter(Boolean).map(String))];
    const [tiedRows] = paymentKeys.length
      ? await pool.query(
        `SELECT payment_id, id, amount, currency, reference, method, linked_by_name, linked_at FROM incoming_transfers
          WHERE tenant_id = ? AND payment_id IN (${paymentKeys.map(() => '?').join(',')}) ORDER BY linked_at, created_at, id`, [req.tenantId, ...paymentKeys])
      : [[]];
    const tiedBy = new Map();
    for (const tied of tiedRows) tiedBy.set(String(tied.payment_id), [...(tiedBy.get(String(tied.payment_id)) || []), { id: tied.id, amount: Number(tied.amount) || 0, currency: tied.currency, reference: tied.reference || null, method: tied.method || null, linkedBy: tied.linked_by_name || null, linkedAt: tied.linked_at ? safeIsoString(tied.linked_at) : null }]);
    // The whole price each row is part of, for the accountant to check it against (the owner, 3 Dec 2026). A failure leaves the column empty, never the page.
    const fullPrices = await bookingFullPrices(pool, { tenantId: req.tenantId, rows: tabRows }).catch(error => { logger.warn?.('[orders-page] full price', error?.message); return tabRows.map(() => null); });
    // A site order that was paid is listed by the order, its payment row stays out of the list: the payment's id goes with it, so «تعديل» and «مسح» correct the money
    // and not the order (5 Dec 2026, the owner: «الفلوس الداخلة في تاب الإيرادات محتاجين يبقى فيها إمكانية تعديل أو حذف»).
    const orderKeys = [...new Set(tabRows.filter(row => row.src === 'order' && row.transaction_id).map(row => String(row.transaction_id)))];
    const [orderPayments] = orderKeys.length
      ? await pool.query('SELECT id, transaction_id, staff_id, staff_name, payment_method, source FROM payments WHERE tenant_id = ? AND deleted_at IS NULL AND amount > 0 AND (transaction_id IN (?) OR id IN (?))', [req.tenantId, orderKeys, orderKeys])
      : [[]];
    const paymentOfOrder = new Map();
    const paymentRowOf = new Map(orderPayments.map(payment => [String(payment.id), payment]));
    for (const payment of orderPayments) {
      if (payment.transaction_id) paymentOfOrder.set(String(payment.transaction_id), payment.id);
      paymentOfOrder.set(String(payment.id), payment.id);
    }
    // A paid site order is listed by the order but its money is the payment's: who took it and how are the payment's (17 Dec 2026, the owner: «دفعه
    // بدون اسم موظف ولا مسئول وبتيجي بتصميم غريب»). A card payment read «TRANSFER» and nobody, because the order was written before the client chose.
    const orderPaymentExecutors = await resolvePaymentExecutors(pool, req.tenantId, orderPayments);
    // What each row is and whose it counts for (lib/paymentKinds.js), the reassignments of the administration included (10 Dec 2026, the owner: «ضيف عمود اسم السيلز او
    // التحصيل اللى الدفعه تبعه»). A failure leaves the two columns empty, never the page.
    const owners = await kindsAndOwners(pool, { tenantId: req.tenantId, ids: paymentRows.map(row => row.id), transactionIds: orderKeys })
      .catch(error => { logger.warn?.('[orders-page] kinds', error?.message); return new Map(); });
    const rows = tabRows.map((row, index) => {
      const crm = row.src === 'crm';
      const moneyId = crm ? null : (row.transaction_id && paymentOfOrder.get(String(row.transaction_id))) || null;
      const money = moneyId ? paymentRowOf.get(String(moneyId)) : null;
      const owner = owners.get(String(crm ? row.id : row.transaction_id || '')) || null;
      return {
        kind: owner?.kind || row.kind || null, owner_id: owner?.ownerId || null, owner_name: owner?.ownerName || null, owner_reassigned: Boolean(owner?.reassigned),
        full_price: fullPrices[index],
        linked_transfers: tiedBy.get(String(row.id)) || (row.transaction_id ? tiedBy.get(String(row.transaction_id)) : null) || [],
        client_is_new: clientIsNew(row),
        id: row.id, type: row.type, status: row.status, amount: Number(row.amount) || 0, currency: row.currency,
        payment_method: money?.payment_method || row.payment_method, customer_name: row.customer_name || '', customer_email: row.customer_email || '', customer_phone: row.customer_phone || '',
        transaction_id: row.transaction_id || null, subscriber_id: row.subscriber_id, course_id: row.course_id || null, bundle_id: row.bundle_id || null,
        item_id: row.item_id || '', item_title: row.item_title || '',
        staff_id: crm ? (row.staff_id || null) : (money?.staff_id || row.staff_id || null),
        staff_name: crm ? (executors.get(row.id) ?? null) : ((money && orderPaymentExecutors.get(String(money.id))) || row.staff_name || null), branch_id: row.branch_id || null,
        notes: row.note || null, is_installment: Boolean(Number(row.is_installment)),
        created_at: crm ? paymentMoment(row) : safeIsoString(row.created_at), paid_at: row.paid_at ? safeIsoString(row.paid_at) : null,
        from_account: row.from_account || null, sender_name: row.sender_name || null, proof_url: crm ? (row.proof_url || null) : (proofOf.get(row.id) || null),
        linked_transfer_id: row.linked_transfer_id || null, source: crm ? 'crm' : undefined,
        payment_id: crm ? row.id : moneyId,
        possible_duplicate_of: twins.get(row.id) || null,
        // The owner's powers confirm what they recorded (17 Dec 2026): the page offers it to them.
        recorded_by_me: crm && !holdsOwnerPowers(req) && mine.has(String(row.id)),
        discount: crm ? (discountOf.get(String(row.id)) ?? null) : null,
        discount_reason: crm ? reasonOf(row.note) : null,
      };
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({
      tab, page, pageSize, rows, total: counts[tab], totals, counts,
      stats: { total: stats.total, paid: stats.paid, pending: stats.pending, failed: stats.failed, refunded: stats.refunded, revenue: stats.revenue, today: daily[daily.length - 1], daily, month },
      // 19 Nov 2026: the branches this account may pick (all of them for an account that sees the whole institute; none for a branch's own).
      // Every stored spelling with the one box it names (lib/paymentChannels.js, 4 Dec 2026): «فودفوان كاس 1010» and «فودافون كاش 1010» are one choice in the filter.
      facets: { staff: staffNames, methods: methodNames, methodChannels: Object.fromEntries(methodNames.map(raw => [raw, String(raw).toUpperCase() === 'MANUAL' ? 'غير محدد' : canonicalChannel(raw)])), branches: resolveFinancialScope(req, { allowAssigned: true }).kind === 'all' ? PICKABLE_BRANCHES : [] },
    });
  } catch (error) {
    if (error?.status) return res.status(error.status).json({ error: error.message, code: error.code });
    logger.error('[orders-page]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const addDaysToDate = day => addDaysToDateOnly(day, 1);

// A payment's date names a day; recorded on that same Cairo day, the moment it was recorded is the honest time to show; a backdated one stays the day alone
// (the rule GET /api/admin/orders applies to the same rows).
function paymentMoment(row) {
  const day = safeIsoString(row.at);
  const recorded = safeIsoString(row.created_at);
  const dayOnly = /T(00|12):00:00\.000Z$/.test(day) ? day.slice(0, 10) : day;
  return (recorded && day && dateOnlyInTimeZone(new Date(recorded)) === day.slice(0, 10) ? recorded : dayOnly) || new Date().toISOString();
}

function emptyAnswer() {
  const zero = { EGP: 0, SAR: 0, USD: 0 };
  return {
    tab: 'review', page: 0, pageSize: 50, rows: [], total: 0, totals: zero, counts: { review: 0, accepted: 0, failed: 0 },
    stats: { total: 0, paid: 0, pending: 0, failed: 0, refunded: 0, revenue: zero, today: { day: cairoToday(), ...zero }, daily: [], month: zero },
    facets: { staff: [], methods: [], methodChannels: {}, branches: [] },
  };
}

module.exports = router;
