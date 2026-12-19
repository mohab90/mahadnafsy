'use strict';
const { latestContacts, withLatest } = require('../../lib/clientContacts');
const { hideRevenueFromSupport } = require('../../lib/supportRevenue');
const { loadPlacements, placeCourse, ownOrPlaced } = require('../../lib/coursePlacement');
const { STOPPED_BRANCH_MESSAGE, isBranchDisabled } = require('../../lib/enabledBranches');
const { CONVERTED_SQL, TERMINAL_SQL } = require('../../lib/leadStatuses');
const { FOLLOW_UP_DATE: NEXT_FOLLOWUP, FOLLOW_UP_OPEN } = require('../../lib/leadFollowUps');
const { ARCHIVE_SOURCE_PREFIXES } = require('../../lib/leadArchive');
const logger = require('../../lib/logger');
const crypto   = require('crypto');
const express  = require('express');
const { paymentEgpSql, tenantRates } = require('../../lib/paymentEgp');

// «ترتيب العملاء الأحدث للأقدم بناءً على تاريخ الاشتراك»: a client's latest subscription — the newest of their courses'
// subscription days (the access panel's «تاريخ الاشتراك») — and the day they were registered when they hold none.
const NEWEST_SUBSCRIPTION = `COALESCE((SELECT MAX(sub_en.enrolled_at) FROM enrollments sub_en
  WHERE sub_en.subscriber_id = s.id AND sub_en.tenant_id = s.tenant_id AND sub_en.status <> 'removed'), s.created_at)`;
const router   = express.Router();
const { uuidv4 } = require('../../lib/id');

const { pool, cacheInvalidate, cached } = require('../../lib/db');
const { myTargetOf } = require('../../lib/myTarget');
const { resolvePaymentExecutors } = require('../../lib/paymentExecutor');
const { mailer } = require('../../lib/email');
const { sendWhatsApp } = require('../../lib/whatsapp');
const { tryJson, sanitize, parseLimit, parseOffset, parseCrm, calcLeadScoreServer, sendRouteError } = require('../../lib/helpers');
const { COURSE_COLS, mapCourse, getNextClientCode } = require('../../lib/mappers');
const { createNotification } = require('../../lib/notification');
const { logLeadEvent } = require('../../lib/crm');
const { branchesFromScope, leadScope, collectionLeadScope, assignedClientSql } = require('../../lib/leadAccess');
const { enqueueEmailSequence } = require('../../lib/emailSequence');
const { ADMIN_EMAILS, requireAuth, requireAdminOrStaff, requirePermission, requireAnyPermission, requireSelfScope } = require('../../middleware/auth');
const { financialScopeClause, resolveFinancialScope } = require('../../lib/financialScope');
const { VALID_BRANCHES, VALID_PAY_TYPES, VALID_SOURCES, normalizeDataScope, resolveDataScope, isAssignedScope, isSalesJob, hasPermission, PERMISSIONS } = require('../../constants/permissions');
const { safeIsoString, safeDateOnly, sqlCairoDayStartUtc, sqlCairoDayEndUtc, sqlCairoWall, cairoToday, cairoDayStartUtc, addDaysToDateOnly } = require('../../lib/dates');
const { bulkOperationLimiter } = require('../../middleware/rateLimits');
const { keyset } = require('../../lib/pagination');
const { installmentPlansBySubscriber, withInstallmentPlans } = require('../../lib/installmentPlansBySubscriber');
const { loadItemMoney, withItemMoney } = require('../../lib/itemMoney');
const { lateClients, lateFigures } = require('../../lib/unpaidClients');
const { withMoneyItems } = require('../../lib/clientMoneyItems');
const { loadCollectionPicker, subscriberMarket } = require('../../lib/collectionDistribution');
const { requireCollectionLead } = require('../collection-distribution');
const { BRANCH_ROLES, requestedBranch } = require('../../lib/physicalBranches');
const { viewOfFacts, dueInstallments, readFilters: readClientFilters } = require('../../lib/staffClientsView');
const { factsFor, factsVersion } = require('../../lib/clientListFacts');
const { mapInstallmentPlan } = require('../../lib/installmentMath');
const { dueFromEntries } = require('../../lib/installmentEntries');
const { buildOverview, readOverviewClients } = require('../../lib/staffOverview');
const { roundPresets, bookingsInRange } = require('../../lib/myRounds');
const { sellerOwnSql, collectorOwnSql, isCollectionJob } = require('../../lib/sellerPayments');
const { kindSql, kindOf } = require('../../lib/paymentKinds');

// What each client holds is read once, in lib/clientView.js, for the lists and the single-client profile alike.
const { withOwned, ownedSql } = require('../../lib/crmColumns');
const { siteAccountStatus, resendActivationLink } = require('../../lib/clientSiteAccount');
const { loadHoldings: loadEnrollmentProjection, loadCertificateRequests, loadPayments, loadCompletions: loadCompletionProjection } = require('../../lib/clientView');

/**
 * GET /api/admin/online-performance — how the online team is doing, in numbers.
 *
 * «إدارة فريق الأونلاين» counted its own figures in the browser out of the
 * subscribers and leads arrays, so the smallest way to show somebody the team's
 * numbers was to hand them every client and every lead. Computed here instead:
 * nothing in this response names a client.
 */
router.get('/api/admin/online-performance', requireAuth, requireAdminOrStaff,
  requireAnyPermission(PERMISSIONS.MANAGE_SALES_TEAM, PERMISSIONS.VIEW_PERF_ONLINE), async (req, res) => {
    try {
      // Lifetime counts per rep over every lead and client (2.6-3.2 s at 600,000 leads, one read per screen open). Held for 30 s under
      // «figures:», so the first write after it drops it (lib/httpApp.js dropFiguresAfterWrites) and the next read counts again.
      const [[byStaff], [months], [[totals]]] = await cached(`figures:online-performance:${req.tenantId}`, 30 * 1000, () => Promise.all([
        pool.query(
          `SELECT st.id, st.name, LOWER(st.role) role,
                  COALESCE(cs.clients, 0) clients,
                  COALESCE(sl.leads, 0) leads,
                  COALESCE(sl.converted, 0) converted
             FROM staff st
             LEFT JOIN (
               SELECT assigned_cs_id id, COUNT(*) clients FROM subscribers
                WHERE tenant_id=? AND deleted_at IS NULL AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD') AND assigned_cs_id IS NOT NULL
                GROUP BY assigned_cs_id
             ) cs ON cs.id = st.id
             LEFT JOIN (
               SELECT assigned_sales_id id, COUNT(*) leads,
                      SUM(CASE WHEN status IN ${CONVERTED_SQL} THEN 1 ELSE 0 END) converted
                 FROM leads
                WHERE tenant_id=? AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD') AND assigned_sales_id IS NOT NULL
                GROUP BY assigned_sales_id
             ) sl ON sl.id = st.id
            WHERE st.tenant_id=? AND st.is_active=1 AND st.is_test=0 AND st.deleted_at IS NULL
              -- «توزيع العملاء» is the collection's distribution (the owner, 3 Dec 2026: «ليه بيظهر فيها اسماء السيلز ؟؟»): the collection officers only.
              AND LOWER(st.role) IN ('collection', 'sales_collection')
            ORDER BY clients DESC, leads DESC`, [req.tenantId, req.tenantId, req.tenantId]),
        // Six months of both, so the screen's chart has a server-side source.
        pool.query(
          `SELECT month, SUM(clients) clients, SUM(leads) leads FROM (
             SELECT DATE_FORMAT(${sqlCairoWall('created_at')}, '%Y-%m') month, COUNT(*) clients, 0 leads
               FROM subscribers
              WHERE tenant_id=? AND deleted_at IS NULL AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD')
                AND created_at >= DATE_SUB(${sqlCairoDayStartUtc()}, INTERVAL 6 MONTH)
              GROUP BY month
             UNION ALL
             SELECT DATE_FORMAT(${sqlCairoWall('created_at')}, '%Y-%m') month, 0 clients, COUNT(*) leads
               FROM leads
              WHERE tenant_id=? AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD')
                AND created_at >= DATE_SUB(${sqlCairoDayStartUtc()}, INTERVAL 6 MONTH)
              GROUP BY month
           ) monthly GROUP BY month ORDER BY month`, [req.tenantId, req.tenantId]),
        pool.query(
          `SELECT
             (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD')) clients,
             (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD') AND is_active=1) active_clients,
             (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND branch IN ('ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD')) leads`,
          [req.tenantId, req.tenantId, req.tenantId]),
      ]));

      res.json({
        totals: {
          clients: Number(totals?.clients || 0),
          activeClients: Number(totals?.active_clients || 0),
          leads: Number(totals?.leads || 0),
        },
        months: months.map(row => ({ month: row.month, clients: Number(row.clients || 0), leads: Number(row.leads || 0) })),
        byStaff: byStaff.map(row => ({
          id: row.id, name: row.name, role: row.role,
          clients: Number(row.clients || 0),
          leads: Number(row.leads || 0),
          converted: Number(row.converted || 0),
        })),
        canSeeDetail: Boolean(req.isSuperAdmin) || hasPermission(req.staffRecord, PERMISSIONS.VIEW_SUBSCRIBERS),
      });
    } catch (e) { sendRouteError(res, e); }
  });


// GET /api/admin/subscribers/stats
//
// The campaign screens show "المشتركون (1,353)" beside "الليدات (26,878)" in an
// audience picker. Rendering that one number was the entire reason those screens
// pulled both whole tables into the browser.
//
// Scoped exactly like the list route above — same resolveDataScope call, same
// branch/assigned_sales/assigned_cs clauses — so a rep's count describes the
// same population their list does. A count that disagreed with the list beneath
// it would be worse than no count.
router.get('/api/admin/subscribers/stats', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const isSuper = !!req.isSuperAdmin;
    const scope = resolveDataScope(req.staffRecord, { isSuperAdmin: isSuper, fallback: 'assigned_sales' });
    if (scope === 'none') return res.json({ total: 0, active: 0, byBranch: {} });

    const adminExclusions = ADMIN_EMAILS.length > 0
      ? `AND (s.email IS NULL OR s.email NOT IN (${ADMIN_EMAILS.map(() => '?').join(',')}))`
      : '';
    let scopeClause = '1=1';
    const scopeParams = [];
    if (scope.startsWith('branch:')) {
      const branches = branchesFromScope(scope);
      scopeClause = branches.length ? ownOrPlaced(branches) : '1=0';
      scopeParams.push(...branches, ...branches);
    } else if (isAssignedScope(scope)) {
      const staffId = req.staffRecord?.id;
      if (!staffId) return res.status(403).json({ error: 'Staff record required' });
      const own = assignedClientSql(scope, staffId);
      scopeClause = own.sql;
      scopeParams.push(...own.params);
    }

    const params = [req.tenantId, ...ADMIN_EMAILS, ...scopeParams];
    // The counts (per branch, per course, the money by branch) take 1.5 s at production size: held 30 s per scope and query, dropped by the next write like the other figures.
    const payload = await cached(`figures:subscribers-stats:${req.tenantId}:${scopeClause}:${JSON.stringify(params)}:${req.query.overview || ''}:${req.query.branchFigures || ''}:${cairoToday()}`, 30 * 1000, async () => {
    // Every count is its own read of the clients, and none waits for another: they were issued in three rounds one after the other (1.5-2.6 s at 30,000 clients
    // when «اسأل الذكاء» opened cold), they now take the slowest one's time (21 Nov 2026).
    const branchRows = pool.query(
      `SELECT COALESCE(NULLIF(s.branch, ''), '') AS branch, COUNT(*) AS cnt
         FROM subscribers s
        WHERE s.tenant_id = ? AND s.deleted_at IS NULL ${adminExclusions}
          AND ${scopeClause}
        GROUP BY COALESCE(NULLIF(s.branch, ''), '')`,
      params,
    );
    const overviewReads = req.query.overview !== '1' ? null : Promise.all([
      pool.query(
        `SELECT COUNT(*) AS cnt FROM subscribers s
          WHERE s.tenant_id = ? AND s.deleted_at IS NULL ${adminExclusions} AND ${scopeClause}
            AND s.created_at >= ${sqlCairoDayStartUtc()} AND s.created_at < ${sqlCairoDayEndUtc()}`,
        params,
      ),
      // one enrolment per client and course (uniq_enroll_sub_course): COUNT(*) is the clients, without COUNT(DISTINCT)'s sort of every pair (0.7 s of the 1.1 s at 30,000)
      pool.query(
        `SELECT e.course_id AS id, COUNT(*) AS cnt
           FROM enrollments e
           JOIN subscribers s ON s.id = e.subscriber_id AND s.tenant_id = e.tenant_id
          WHERE s.tenant_id = ? AND e.status = 'active' AND s.deleted_at IS NULL ${adminExclusions} AND ${scopeClause}
          GROUP BY e.course_id`,
        params,
      ),
    ]);
    const today = cairoToday();
    const dayStart = cairoDayStartUtc(today);
    const dayEnd = cairoDayStartUtc(addDaysToDateOnly(today, 1));
    const monthStart = cairoDayStartUtc(`${today.slice(0, 7)}-01`);
    const figureReads = req.query.branchFigures !== '1' ? null : Promise.all([
      pool.query(
        `SELECT COALESCE(NULLIF(s.branch, ''), 'other') AS branch, COUNT(*) AS cnt FROM subscribers s
          WHERE s.tenant_id = ? AND s.deleted_at IS NULL ${adminExclusions} AND ${scopeClause}
            AND s.created_at >= ? AND s.created_at < ?
          GROUP BY COALESCE(NULLIF(s.branch, ''), 'other')`,
        [...params, dayStart, dayEnd],
      ),
      pool.query(
        `SELECT COALESCE(NULLIF(s.branch, ''), 'other') AS branch,
                COALESCE(SUM(${paymentEgpSql('p')}), 0) AS total,
                COALESCE(SUM(CASE WHEN p.date >= ? THEN ${paymentEgpSql('p')} END), 0) AS this_month,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? THEN ${paymentEgpSql('p')} END), 0) AS today,
                COALESCE(SUM(CASE WHEN p.date >= ? AND p.date < ? THEN 1 END), 0) AS today_payments
           FROM payments p
           JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
          WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL
            AND s.deleted_at IS NULL ${adminExclusions} AND ${scopeClause}
          GROUP BY COALESCE(NULLIF(s.branch, ''), 'other')`,
        [monthStart, dayStart, dayEnd, dayStart, dayEnd, ...params],
      ),
    ]);
    const [[rows], overviewResult, figureResult] = await Promise.all([branchRows, overviewReads, figureReads]);

    const byBranch = {};
    let total = 0;
    for (const row of rows) {
      const count = Number(row.cnt);
      byBranch[String(row.branch || '')] = count;
      total += count;
    }

    // overview=1: what الرئيسية shows beside the total — the clients who joined
    // today and each course's clients. It counted both out of the 500 newest
    // clients it loaded at sign-in; it loads none now (admin siteLists.ts, 11 Oct
    // 2026), so the database counts them, over the same clients as the total.
    let overview;
    if (overviewResult) {
      const [[[todayRow]], [courseRows]] = overviewResult;
      overview = {
        createdToday: Number(todayRow?.cnt) || 0,
        byCourse: Object.fromEntries(courseRows.map(row => [row.id, Number(row.cnt) || 0])),
      };
    }

    // branchFigures=1: «اسأل الذكاء» — per branch (a client with no branch is «other», as the screen always called it): the clients who joined today, the paid
    // payments recorded today and what they, this Cairo month and all time came to in EGP (payments.amount_egp). It counted them out of every client and every payment
    // history it had downloaded (up to 50,000 clients); here the database does, over the same clients as the total and inside the caller's scope.
    let branchFigures;
    if (figureResult) {
      const [[joinedRows], [moneyRows]] = figureResult;
      branchFigures = {};
      const entry = code => (branchFigures[code] ||= { todayNew: 0, todayPayments: 0, todayRevenueEgp: 0, monthRevenueEgp: 0, revenueEgp: 0 });
      for (const row of joinedRows) entry(row.branch).todayNew = Number(row.cnt) || 0;
      for (const row of moneyRows) {
        Object.assign(entry(row.branch), {
          todayPayments: Number(row.today_payments) || 0,
          todayRevenueEgp: Math.round(Number(row.today) || 0),
          monthRevenueEgp: Math.round(Number(row.this_month) || 0),
          revenueEgp: Math.round(Number(row.total) || 0),
        });
      }
    }

    return { total, byBranch, ...(overview || {}), ...(branchFigures ? { branchFigures } : {}) };
    });
    res.json(payload);
  } catch (e) { logger.error('[route]', e.message); sendRouteError(res, e); }
});


// ?branch=DAQQI (or a comma list). A screen about one branch used to receive a
// page of every branch's clients — the 500 newest of the whole institute — and
// count the branch's own out of whatever happened to be in it: the Dokki list read
// 140 clients when the branch has far more, because only 140 of the newest 500
// were Dokki's. Filtering at the database returns the branch's clients, all of
// them, in pages. ANDed with the caller's data scope, never instead of it.
function branchFilter(req, column = 's.branch') {
  const raw = String(req.query.branch || '').trim();
  if (!raw) return { sql: '', params: [] };
  const branches = [...new Set(raw.split(',')
    .map(value => value.trim().toUpperCase().replace(/[-\s]/g, '_'))
    .filter(value => VALID_BRANCHES.has(value)))];
  // Named but none of them real: nothing, rather than everything.
  if (!branches.length) return { sql: ' AND 1=0', params: [] };
  // Its own, or a course placed there (lib/coursePlacement.js).
  return column === 's.branch'
    ? { sql: ` AND ${ownOrPlaced(branches)}`, params: [...branches, ...branches] }
    : { sql: ` AND ${column} IN (${branches.map(() => '?').join(',')})`, params: branches };
}

// The data-scope clause every subscriber list shares, as one function. The list,
// the count and the stats each carried their own copy of this block.
function subscriberScope(req) {
  const isSuper = !!req.isSuperAdmin;
  const scope = resolveDataScope(req.staffRecord, { isSuperAdmin: isSuper, fallback: 'assigned_sales' });
  if (scope === 'none') return { none: true };
  let clause = '1=1';
  const params = [];
  if (scope.startsWith('branch:')) {
    const branches = branchesFromScope(scope);
    clause = branches.length ? ownOrPlaced(branches) : '1=0';
    params.push(...branches, ...branches);
  } else if (isAssignedScope(scope)) {
    const staffId = req.staffRecord?.id;
    if (!staffId) return { forbidden: true };
    const own = assignedClientSql(scope, staffId);
    clause = own.sql;
    params.push(...own.params);
  }
  return { clause, params };
}

// GET /api/admin/subscribers/count?branch=DAQQI — how many, and in which status,
// answered by the database in one small query instead of by loading every row and
// counting them in the browser. Same population as the list beside it (active,
// not staff, inside the caller's scope), so the number printed above a table is
// the number the table will end up holding.
router.get('/api/admin/subscribers/count', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const scope = subscriberScope(req);
    if (scope.none) return res.json({ total: 0, byStatus: {} });
    if (scope.forbidden) return res.status(403).json({ error: 'Staff record required' });
    const branch = branchFilter(req);
    const adminExclusions = ADMIN_EMAILS.length > 0
      ? `AND (s.email IS NULL OR s.email NOT IN (${ADMIN_EMAILS.map(() => '?').join(',')}))`
      : '';
    // Staff are not clients: their e-mails are read once (a few dozen) and excluded as a list, where a NOT EXISTS probed the staff table for each of the 30,000 clients
    // (0.8 s); the status is the stored column (migration 430) that holds what ownedSql('clientStatus') worked out row by row, so the count is answered from one index.
    const [rows] = await cached(`figures:subscribers-count:${req.tenantId}:${scope.clause}:${JSON.stringify(scope.params)}:${branch.sql}:${JSON.stringify(branch.params)}`, 30 * 1000, async () => {
      const [staffRows] = await pool.query('SELECT email FROM staff WHERE tenant_id = ? AND is_active = 1 AND email IS NOT NULL', [req.tenantId]);
      const staffEmails = [...new Set(staffRows.map(row => row.email))];
      const notStaff = staffEmails.length ? ` AND (s.email IS NULL OR s.email NOT IN (${staffEmails.map(() => '?').join(',')}))` : '';
      return pool.query(
        `SELECT s.client_status_shown AS client_status,
                COUNT(*) AS cnt
           FROM subscribers s
          WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.is_active=1 AND (${scope.clause})${branch.sql}${notStaff} ${adminExclusions}
          GROUP BY client_status`,
        [req.tenantId, ...scope.params, ...branch.params, ...staffEmails, ...ADMIN_EMAILS.map(e => e.toLowerCase())]
      );
    });
    const byStatus = {};
    let total = 0;
    for (const row of rows) { byStatus[row.client_status || ''] = Number(row.cnt); total += Number(row.cnt); }
    res.json({ total, byStatus });
  } catch (e) { logger.error('[route]', e.message); sendRouteError(res, e); }
});

router.get('/api/admin/subscribers', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const limit  = parseLimit(req.query.limit, 500, 5000);
    const offset = parseOffset(req.query.offset);
    // This was the admin dashboard's main subscriber-list load and had NO scoping at
    // all — every authenticated staff member (including reception_daqqi, who should
    // only ever see Dokki clients) got every branch's subscribers with full payment
    // history. /api/staff/subscribers already scopes correctly by DATA_SCOPE; apply
    // the same rule here since this is the endpoint the admin app actually calls.
    const isSuper = !!req.isSuperAdmin;
    const scope   = resolveDataScope(req.staffRecord, { isSuperAdmin: isSuper, fallback: 'assigned_sales' });
    if (scope === 'none') return res.json([]);

    const adminExclusions = ADMIN_EMAILS.length > 0
      ? `AND (s.email IS NULL OR s.email NOT IN (${ADMIN_EMAILS.map(() => '?').join(',')}))`
      : '';
    let scopeClause = '1=1';
    const scopeParams = [];
    if (scope.startsWith('branch:')) {
      const branches = branchesFromScope(scope);
      scopeClause = branches.length ? ownOrPlaced(branches) : '1=0';
      scopeParams.push(...branches, ...branches);
    } else if (isAssignedScope(scope)) {
      const staffId = req.staffRecord?.id;
      if (!staffId) return res.status(403).json({ error: 'Staff record required' });
      // crm_json used to be an OR-fallback here for a NULL assigned_sales_id column,
      // back when nothing ever actively cleared the column while crm_json still held
      // a value. A bulk unassign proved that assumption false: crm_json is a
      // write-once snapshot from creation time, never invalidated by later
      // reassignment/unassignment, so matching on it let unassigned records
      // resurface as "still mine" (and, worse, get silently reassigned back — see
      // the auto-backfill this scope used to feed at /api/staff/my-subscribers).
      // The column is the only field every assignment code path keeps current.
      const own = assignedClientSql(scope, staffId);
      scopeClause = own.sql;
      scopeParams.push(...own.params);
    }
    // scope === 'all' falls through with scopeClause = '1=1' (no extra restriction)

    // Optional server-side search/filter — additive, backward-compatible: callers that
    // don't pass q/status get identical results to before. Lets the admin UI eventually
    // query a page at a time instead of paging through the entire table into memory.
    let searchClause = '';
    const searchParams = [];
    const q = (req.query.q || '').trim();
    if (q) {
      // Same shape-routing as the leads list: a client code or a complete email
      // is an identifier typed in full, so match it exactly and let the index
      // serve it instead of forcing a full scan with a leading wildcard.
      if (/^C\d+$/i.test(q)) {
        searchClause += ' AND s.client_code = ?';
        searchParams.push(q.toUpperCase());
      } else if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q)) {
        searchClause += ' AND s.email = ?';
        searchParams.push(q);
      } else {
        searchClause += ' AND (s.name LIKE ? OR s.phone LIKE ? OR s.email LIKE ? OR s.client_code LIKE ?)';
        const like = `%${q}%`;
        searchParams.push(like, like, like, like);
      }
    }
    const statusFilter = (req.query.status || '').trim();
    if (statusFilter && statusFilter !== 'all') {
      searchClause += ' AND s.status = ?';
      searchParams.push(statusFilter);
    }
    const byBranch = branchFilter(req);
    searchClause += byBranch.sql;
    searchParams.push(...byBranch.params);

    const [rows] = await pool.query(
      `SELECT s.*,
              COALESCE(ss.name, s.assigned_sales_name) AS assigned_sales_name,
              COALESCE(cs.name, s.assigned_cs_name)    AS assigned_cs_name
       FROM subscribers s
       LEFT JOIN staff ss ON ss.id = s.assigned_sales_id AND ss.tenant_id=s.tenant_id
       LEFT JOIN staff cs ON cs.id = s.assigned_cs_id AND cs.tenant_id=s.tenant_id
       WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.is_active=1 AND (${scopeClause}) AND NOT EXISTS (
         SELECT 1 FROM staff st WHERE st.tenant_id=s.tenant_id AND st.email = s.email AND st.is_active = 1
       ) ${adminExclusions}${searchClause}
       ORDER BY ${NEWEST_SUBSCRIPTION} DESC, s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`,
      [req.tenantId, ...scopeParams, ...ADMIN_EMAILS.map(e => e.toLowerCase()), ...searchParams, limit, offset]
    );
    if (rows.length === 0) return res.json([]);

    // Batch-load payments from the payments table (authoritative source, one query for all)
    const ids = rows.map(r => r.id);
    const plansBySub = await installmentPlansBySubscriber(req.tenantId, ids);
    const moneyBySub = await loadItemMoney(pool, { tenantId: req.tenantId, subscriberIds: ids });
    // A course placed in another branch than the client's (lib/coursePlacement.js).
    const placementsBySub = await loadPlacements(pool, req.tenantId, ids);
    const placeholders = ids.map(() => '?').join(',');
    const payBySubId = await loadPayments(req.tenantId, ids);

    const enrollmentProjection = await loadEnrollmentProjection(req.tenantId, ids);
    const completionProjection = await loadCompletionProjection(req.tenantId, ids);

    const certificatesBySub = await loadCertificateRequests(req.tenantId, ids);

    res.json(await withMoneyItems(pool, req.tenantId, rows.map(r => {
      const crm = withOwned(withItemMoney(withInstallmentPlans(parseCrm(r.crm_json), plansBySub.get(r.id)), moneyBySub.get(r.id)), r);
      // client_code column is authoritative
      const clientCode = r.client_code || crm.clientCode || null;
      // payments table is authoritative; fall back to crm_json if no DB records found
      const paymentHistory = payBySubId[r.id] && payBySubId[r.id].length > 0
        ? payBySubId[r.id]
        : [];
      const enrolledCourseIds = enrollmentProjection[r.id]?.ids || [];
      return {
        id: r.id, name: r.name, email: r.email, phone: r.phone, phone2: r.phone2 || '',
        firebaseUid: r.firebase_uid, isActive: !!r.is_active,
        notes: r.notes, createdAt: r.created_at,
        ...crm, coursePlacements: placementsBySub.get(r.id) || {},          // other CRM fields: courseAccess, installmentPlans, etc.
        enrolledCourseIds,
        enrolledBundleIds: enrollmentProjection[r.id]?.bundleIds || [],
        courseAccess: enrollmentProjection[r.id]?.access || {},
        certificates: completionProjection[r.id] || [],
        clientCode,      // authoritative
        // The certificate's English name and the national id, and the Drive links of the
        // pictures asked for with a certificate or a carnet — the client's row in an export.
        nameEn: r.name_en || crm.nameEn || null,
        nationalId: r.national_id || crm.nationalId || null,
        personalPhotoUrl: r.personal_photo_url || null,
        idPhotoUrl: r.id_photo_url || null,
        qualificationPhotoUrl: r.qualification_photo_url || null,
        paymentHistory,  // authoritative from payments table
        extraCertificateRequests: certificatesBySub[r.id] || [],
        branch: (() => { const rb = r.branch || crm.branch || null; if (!rb) return null; const nb = rb.toUpperCase().replace(/[-\s]/g,'_'); return ['DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER'].includes(nb) ? nb : rb; })(),
        assignedSalesId: r.assigned_sales_id || null,
        assignedSalesName: r.assigned_sales_name || null,
        assignedCsId: r.assigned_cs_id || null,
        assignedCsName: r.assigned_cs_name || null,
        updatedAt: safeIsoString(r.updated_at) || null,
      };
    })));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/staff/subscribers
// UNIFIED endpoint — server scopes data automatically based on role.
// All staff roles call this ONE endpoint. The server decides what they see.
// Scoping rules are defined in api/constants/permissions.js → DATA_SCOPE.
// ─────────────────────────────────────────────────────────────────────────────
/** One leads row as the staff screens read it (the list and the home summary share it). */
function mapStaffLeadRow(r) {
  const crm = parseCrm(r.crm_json);
  return {
    ...crm,
    id: r.id, name: r.name, email: r.email, phone: r.phone, phone2: r.phone2 || '',
    status: r.status, source: r.source, notes: r.notes,
    leadType: r.lead_type || crm.leadType || 'course',
    enrolledCourseId: r.enrolled_course_id || crm.enrolledCourseId || '',
    interestLevel: (r.interest_level ? String(r.interest_level).toLowerCase() : null) || crm.interestLevel || 'medium',
    assignedSalesId: r.assigned_sales_id || null,
    assignedSalesName: r.assigned_sales_name || null,
    assignedCsId: r.assigned_cs_id || null,
    assignedCsName: r.assigned_cs_name || null,
    interestedCourseIds: tryJson(r.interested_course_ids_json, crm.interestedCourseIds || []),
    createdAt: r.created_at, updatedAt: r.updated_at,
    communications: Array.isArray(crm.communications) ? crm.communications : [],
    nextFollowUpDate: r.next_follow_up_date || crm.nextFollowUpDate || null,
    paidAmount: r.paid_amount, clientCode: r.client_code,
    hidden: !!r.hidden, branch: r.branch, clientType: r.client_type || null,
  };
}

/**
 * Whose clients this staff member may see, as an SQL condition on `subscribers s`: the one rule behind the list
 * (/api/staff/subscribers), the home summary and the payments page, so they can never disagree about the set.
 * `{ none: true }` for a role that sees no clients, `{ forbidden: true }` for a scope that needs a staff record
 * the account does not have; otherwise `{ where, params }` (params follow the tenant id).
 */
function staffSubscriberScope(req) {
  const staffId  = req.staffRecord?.id;
  const isSuper  = !!req.isSuperAdmin;
  const scope    = resolveDataScope(req.staffRecord, { isSuperAdmin: isSuper, fallback: 'assigned_sales' });
  if (scope === 'none') return { none: true };

  let whereClause = '1=1';
  const params    = [];

  if (scope === 'all') {
    // Full access — return everything (excluding staff/admin emails)
    const adminExclusions = ADMIN_EMAILS.length > 0
      ? ` AND (s.email IS NULL OR s.email NOT IN (${ADMIN_EMAILS.map(() => '?').join(',')}))`
      : '';
    whereClause = `NOT EXISTS (
      SELECT 1 FROM staff st WHERE st.tenant_id=s.tenant_id AND st.email = s.email AND st.is_active = 1
    )${adminExclusions}`;
    params.push(...ADMIN_EMAILS.map(e => e.toLowerCase()));
  } else if (isAssignedScope(scope)) {
    if (!staffId) return { forbidden: true };
    // See the matching comment on /api/admin/subscribers above — crm_json is a
    // stale creation-time snapshot, not a live mirror of the column.
    const own = assignedClientSql(scope, staffId);
    whereClause = own.sql;
    params.push(...own.params);
  } else if (scope.startsWith('branch:')) {
    const branches = branchesFromScope(scope); // e.g. 'DAQQI' or 'ONLINE_EGYPT,ONLINE_SAUDI'
    whereClause = branches.length ? ownOrPlaced(branches) : '1=0';
    params.push(...branches, ...branches);
  }
  // everyone: the scope is every client of the tenant (bar staff), so a screen that sums over it can read whole tables.
  return { where: whereClause, params, everyone: scope === 'all' };
}

/**
 * The clients of one query as the staff screens read them: payments, enrolments, instalment plans, placements and
 * certificates. `lite` leaves out what only the row on screen shows (who recorded each payment, the certificate
 * requests), for the pass that filters a whole scope before one page of it is shaped in full.
 */
async function shapeStaffSubscribers(tenantId, rows, { lite = false } = {}) {
  if (rows.length === 0) return [];
  const ids = rows.map(r => r.id);
  const plansBySub = await installmentPlansBySubscriber(tenantId, ids);
  const moneyBySub = await loadItemMoney(pool, { tenantId, subscriberIds: ids });
  // A course placed in another branch than the client's (lib/coursePlacement.js).
  const placementsBySub = await loadPlacements(pool, tenantId, ids);
  const payBySubId = await loadPayments(tenantId, ids, { staffName: lite ? 'none' : 'executor' });

  const enrollmentProjection = await loadEnrollmentProjection(tenantId, ids);
  const completionProjection = await loadCompletionProjection(tenantId, ids);
  // the day of the client's newest subscription: what the lists are ordered by and what their date column shows
  const [subscriptionDays] = await pool.query(
    `SELECT subscriber_id, MAX(enrolled_at) AS latest FROM enrollments
      WHERE tenant_id=? AND status<>'removed' AND subscriber_id IN (${ids.map(() => '?').join(',')}) GROUP BY subscriber_id`,
    [tenantId, ...ids]
  );
  const latestSubscription = new Map(subscriptionDays.map(row => [row.subscriber_id, row.latest]));

  const contacts = await latestContacts(pool, { tenantId, clients: rows.map(r => ({ id: r.id, leadId: r.lead_id })) });
  const staffCertificatesBySub = lite ? {} : await loadCertificateRequests(tenantId, ids);

  const shaped = rows.map(r => {
    const crm = withOwned(withItemMoney(withInstallmentPlans(parseCrm(r.crm_json), plansBySub.get(r.id)), moneyBySub.get(r.id)), r);
    const paymentHistory = payBySubId[r.id]?.length > 0 ? payBySubId[r.id] : [];
    const enrolledCourseIds = enrollmentProjection[r.id]?.ids || [];
    const rb = r.branch || crm.branch || null;
    const nb = rb ? rb.toUpperCase().replace(/[-\s]/g,'_') : null;
    return {
      id: r.id, name: r.name, email: r.email, phone: r.phone, phone2: r.phone2 || '',
      firebaseUid: r.firebase_uid, isActive: !!r.is_active,
      notes: r.notes, createdAt: r.created_at, latestSubscriptionAt: latestSubscription.get(r.id) || r.created_at,
      ...crm, communications: withLatest(crm.communications, contacts.get(String(r.id))), coursePlacements: placementsBySub.get(r.id) || {},
      enrolledCourseIds,
      enrolledBundleIds: enrollmentProjection[r.id]?.bundleIds || [],
      courseAccess: enrollmentProjection[r.id]?.access || {},
      certificates: completionProjection[r.id] || [],
      clientCode: r.client_code || crm.clientCode || null,
      paymentHistory,
      extraCertificateRequests: staffCertificatesBySub[r.id] || [],
      branch: (nb && VALID_BRANCHES.has(nb)) ? nb : rb,
      clientType: r.client_type || null,
      leadId: r.lead_id || crm.leadId || undefined,
      assignedSalesId:   r.assigned_sales_id || null,
      assignedSalesName: r.assigned_sales_name || null,
      assignedCsId:      r.assigned_cs_id || null,
      assignedCsName:    r.assigned_cs_name || null,
      updatedAt: safeIsoString(r.updated_at) || null,
    };
  });
  // The rows that reach a screen carry what each client owes (lib/clientMoneyItems.js); the whole-scope pass that only filters does not need it.
  return lite ? shaped : withMoneyItems(pool, tenantId, shaped);
}

/**
 * GET /api/staff/subscribers?paged=1 — «عملائي» a page at a time: { rows, total, tabCounts, followCounts, figures }.
 *
 *   view     active | real-local | real-saudi | real-intl | finished | paused | refunded | old_local
 *   q, from, to, course, collector (a staff id, or __none__), status, cert, remaining, follow — the screen's filters
 *   limit, offset
 *
 * The same clients and the same rules the screen applied to its whole downloaded list (lib/staffClientsView.js), so
 * the page, the total, the tab counts and the figures above the table agree with one another as they did there.
 */
async function scopeCatalogue(tenantId) {
  const catalogueRows = await cached(`staff-clients:catalogue:${tenantId}`, 30 * 1000, async () => {
    const [courses] = await pool.query('SELECT id, price_egp, price_sar, price_usd FROM courses WHERE tenant_id=?', [tenantId]);
    const [bundles] = await pool.query(
      `SELECT b.id, b.price_egp, b.price_sar, b.price_usd, GROUP_CONCAT(bc.course_id) AS course_ids
         FROM bundles b LEFT JOIN bundle_courses bc ON bc.bundle_id = b.id WHERE b.tenant_id=? GROUP BY b.id`, [tenantId]);
    return { courses, bundles };
  });
  const priceOf = row => ({ EGP: Number(row.price_egp) || 0, SAR: Number(row.price_sar) || 0, USD: Number(row.price_usd) || 0 });
  // The tenant's rates: without them a riyal or dollar balance counted 0, so «الباقي» above the online list left out every Saudi and abroad client's debt and
  // came out below the late list's own total (6 Dec 2026, L1). In the facts' signature, so the kept facts are worked out again when they change.
  const rates = await cached(`staff-clients:rates:${tenantId}`, 30 * 1000, () => tenantRates(tenantId, pool));
  const catalogue = {
    rates,
    courses: new Map(catalogueRows.courses.map(row => [row.id, { price: priceOf(row) }])),
    bundles: new Map(catalogueRows.bundles.map(row => [row.id, { price: priceOf(row), courseIds: row.course_ids ? String(row.course_ids).split(',') : [] }])),
  };
  return catalogue;
}

/**
 * The ids of a scope's clients (any order: the facts carry the lists' order). Held per version of the kept facts (lib/clientListFacts.js), which
 * moves when a client is added, deleted, or changes branch, rep or lead, and dropped by any write here — so an idle first open or a page turn does not
 * read them again; 60 s at most.
 */
async function scopeIds(tenantId, sc) {
  return cached(`figures:scope-ids:${tenantId}:${sc.where}:${JSON.stringify(sc.params)}:${factsVersion(tenantId)}`, 60 * 1000, async () => {
    const [rows] = await pool.query(`SELECT s.id FROM subscribers s WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (${sc.where})`, [tenantId, ...sc.params]);
    return rows.map(row => row.id);
  });
}

/** These clients shaped as the whole-scope pass did (lite), for lib/clientListFacts.js to work their facts out. */
async function shapeLiteByIds(tenantId, ids) {
  if (!ids.length) return [];
  const [rows] = await pool.query(
    `SELECT s.* FROM subscribers s WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.id IN (${ids.map(() => '?').join(',')})`, [tenantId, ...ids]);
  return shapeStaffSubscribers(tenantId, rows, { lite: true });
}

/** What lib/clientListFacts.js works a tenant's facts out from: the price list and the clients shaped lite. The lists and the server's start-up rebuild share it. */
const clientFactsSource = tenantId => ({ catalogue: () => scopeCatalogue(tenantId), shapeLite: wanted => shapeLiteByIds(tenantId, wanted) });

/** At server start (production): reads the kept facts in and works every client's out again behind the scenes (lib/clientListFacts.js warm). */
const warmClientFacts = (db, tenantId) => require('../../lib/clientListFacts').warm(db, tenantId, clientFactsSource(tenantId));

/**
 * The view of a scope for these filters (lib/staffClientsView.js), from each client's facts (lib/clientListFacts.js) — not from
 * the scope read and shaped in full, which was 5-6 s at 22,000 clients. Held 15 s per filters and per version of the facts:
 * a page turn reads the same answer.
 */
async function scopeView(req, sc, filters, context) {
  const tenantId = req.tenantId;
  const catalogue = await scopeCatalogue(tenantId);
  const ids = await scopeIds(tenantId, sc);
  const { facts, version } = await factsFor(pool, { tenantId, ids, catalogue, shapeLite: clientFactsSource(tenantId).shapeLite, viewer: req.staffRecord?.id || req.user?.uid || null });
  const today = cairoToday();
  // Held while nothing it is drawn from moves: the same clients (the ids), the same facts (the version), the same rounds, the same
  // day: a pure function of those, so a write that moves none of them (most do not) leaves it as it is; one that does moves its key.
  const drawnFrom = crypto.createHash('md5').update(ids.join(',')).update(JSON.stringify(context.dokki?.rounds || null)).digest('hex');
  const key = `client-view:${tenantId}:${sc.where}:${JSON.stringify(sc.params)}:${JSON.stringify(filters)}:${context.allBranches || ''}:${context.dokki?.branch || ''}:${today}:${version}:${drawnFrom}`;
  return cached(key, 5 * 60 * 1000, async () => viewOfFacts(facts, filters, {
    today, ...context,
    weekStart: addDaysToDateOnly(today, -new Date(`${today}T00:00:00Z`).getUTCDay()),
    monthStart: `${today.slice(0, 7)}-01`,
  }));
}

async function staffClientsPage(req, sc) {
  const tenantId = req.tenantId;
  const filters = readClientFilters(req.query);
  const limit = parseLimit(req.query.limit, 24, 500);
  const offset = parseOffset(req.query.offset || 0);
  // A rep's «عملائي» is every client they sold, whichever branch studies (the screen's isSalesStaff).
  const allBranches = isSalesJob(req.staffRecord?.role);
  const view = await scopeView(req, sc, filters, { allBranches });
  const pageIds = view.ids.slice(offset, offset + limit);
  // «حالة الحساب» of the page's clients only (lib/clientSiteAccount.js): activated, link sent, link expired, or nothing yet.
  const [shaped, accounts] = await Promise.all([loadShapedByIds(tenantId, pageIds), siteAccountStatus(pool, tenantId, pageIds)]);
  return {
    rows: shaped.map(row => ({ ...row, siteAccount: accounts.get(row.id) || 'none' })),
    total: view.ids.length, tabCounts: view.tabCounts, followCounts: view.followCounts, figures: view.figures,
    unassignedMatching: view.unassignedMatching, assignedCounts: view.assignedCounts,
  };
}

// «ابعت رابط تفعيل تاني» (9 Dec 2026): renews a client's activation link and sends it on WhatsApp, to whoever may book or follow that client — a client of their
// own scope (subscriberScope, the list's own rule). Once a day per client; refused for one who already has an account (lib/clientSiteAccount.js).
router.post('/api/staff/clients/:id/activation-link', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const sc = subscriberScope(req);
    if (sc.none || sc.forbidden) return res.status(403).json({ error: 'غير مصرح' });
    const [[mine]] = await pool.query(`SELECT s.id FROM subscribers s WHERE s.tenant_id=? AND s.id=? AND s.deleted_at IS NULL AND (${sc.clause}) LIMIT 1`,
      [req.tenantId, req.params.id, ...sc.params]);
    if (!mine) return res.status(403).json({ error: 'العميل ده مش من عملائك' });
    res.json(await resendActivationLink(pool, { tenantId: req.tenantId, subscriberId: req.params.id }));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    logger.error('[activation-link]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Whom a refund or a payment is for, to whoever may record one (1 Dec 2026): the accounts open the refund form and «إضافة إيراد» and could pick no client, for the list
 * below asks view_subscribers, which they do not hold. The id, the code, the name and the branch, found by what is typed, in the caller's own finance scope — nothing
 * else of the client, and no list to page through.
 */
// manage_inbox too (7 Dec 2026, live test «مفيش اختيار عميل في الفورم»): customer service ties a ticket taken by phone to the client it picks here.
router.get('/api/staff/client-picker', requireAuth, requireAdminOrStaff, requireAnyPermission('approve_refunds', 'manage_payments', 'manage_inbox'), async (req, res) => {
  try {
    const id = String(req.query.id || '').trim().slice(0, 64);
    const term = String(req.query.q || '').trim().slice(0, 100);
    if (!id && term.length < 2) return res.json([]);
    const scope = financialScopeClause(resolveFinancialScope(req, { allowAssigned: true }), { branchColumn: 's.branch_id' });
    const byBranch = branchFilter(req);
    const like = `%${term.replace(/[\\%_]/g, sign => `\\${sign}`)}%`;
    const [rows] = await pool.query(
      `SELECT s.id, s.client_code, s.name, s.branch FROM subscribers s
        WHERE s.tenant_id=? AND s.deleted_at IS NULL AND ${id ? 's.id=?' : '(s.name LIKE ? OR s.phone LIKE ? OR s.client_code LIKE ?)'}${scope.sql}${byBranch.sql}
        ORDER BY s.name, s.id LIMIT 30`,
      [req.tenantId, ...(id ? [id] : [like, like, like]), ...scope.params, ...byBranch.params]);
    res.json(rows.map(row => ({ id: row.id, clientCode: row.client_code, name: row.name, branch: row.branch })));
  } catch (e) {
    if (e.code && e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    logger.error('[/api/staff/client-picker]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// manage_daqqi too (28 Nov 2026): the Dokki schedule reads the clients it seats or moves by their ids from here, and a branch manager whose grid has the Dokki box
// and not «عرض المشتركين» was answered «Permission denied: view_subscribers» — the screen said «تعذر تحميل العملاء المختارين» on every add. The scope is hers either way.
router.get('/api/staff/subscribers', requireAuth, requireAdminOrStaff, requireAnyPermission('view_subscribers', 'manage_daqqi'), async (req, res) => {
  try {
    const sc = staffSubscriberScope(req);
    if (sc.none) return res.json([]);
    if (sc.forbidden) return res.status(403).json({ error: 'Staff record required' });
    if (req.query.paged === '1') return res.json(await staffClientsPage(req, sc));
    const whereClause = sc.where;
    const params    = [req.tenantId, ...sc.params];

    const limit  = parseLimit(req.query.limit, 5000, 10000);
    const offset = parseOffset(req.query.offset || 0);
    const byBranch = branchFilter(req);
    // q: a name, phone or client code (the pickers that search while the person types, as the refund form does).
    const term = String(req.query.q || '').trim().slice(0, 100);
    const byTerm = term ? { sql: ' AND (s.name LIKE ? OR s.phone LIKE ? OR s.client_code LIKE ?)', params: [`%${term}%`, `%${term}%`, `%${term}%`] } : { sql: '', params: [] };
    // ids: these clients, if the person may see them (a Dokki round's attendees, the client a payment is for) — a screen
    // that shows a handful of clients asks for them instead of holding the branch's whole list.
    const wanted = [...new Set(String(req.query.ids || '').split(',').map(id => id.trim()).filter(Boolean))].slice(0, 200);
    const byIds = req.query.ids !== undefined ? { sql: wanted.length ? ` AND s.id IN (${wanted.map(() => '?').join(',')})` : ' AND 1=0', params: wanted } : { sql: '', params: [] };
    params.push(...byBranch.params, ...byTerm.params, ...byIds.params, limit, offset);

    const [rows] = await pool.query(
      `SELECT s.*,
              COALESCE(ss.name, s.assigned_sales_name) AS assigned_sales_name,
              COALESCE(cs.name, s.assigned_cs_name)    AS assigned_cs_name
       FROM subscribers s
       LEFT JOIN staff ss ON ss.id = s.assigned_sales_id AND ss.tenant_id=s.tenant_id
       LEFT JOIN staff cs ON cs.id = s.assigned_cs_id AND cs.tenant_id=s.tenant_id
       WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (${whereClause})${byBranch.sql}${byTerm.sql}${byIds.sql}
       ORDER BY ${NEWEST_SUBSCRIPTION} DESC, s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`,
      params
    );
    res.json(await shapeStaffSubscribers(req.tenantId, rows));
  } catch (e) { logger.error('[/api/staff/subscribers]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/staff/leads
// UNIFIED endpoint — server scopes leads automatically based on role.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/api/staff/leads', requireAuth, requireAdminOrStaff, requirePermission('view_leads'), async (req, res) => {
  try {
    const staffId = req.staffRecord?.id;
    const role    = (req.staffRecord?.role || '').toLowerCase();
    const isSuper = !!req.isSuperAdmin;
    const scope   = resolveDataScope(req.staffRecord, { isSuperAdmin: isSuper, fallback: 'assigned_sales' });

    // Roles that should NOT see leads at all. Skipped when the staff row carries
    // an explicit data_scope: that column exists precisely to describe a hybrid
    // job (an HR lead who also runs sales), and a role blocklist would silently
    // override the scope the admin deliberately set.
    // Collection is not on it any more: the desk distributes remaining data to
    // the collection team and they add leads of their own, and they work them
    // from the same «عملائي المحتملون» view a sales rep has.
    const noLeadsRoles = new Set(['support', 'hr', 'accountant', 'trainer', 'instructor']);
    const scopedByHand = Boolean(normalizeDataScope(req.staffRecord?.data_scope));
    if (!isSuper && !scopedByHand && noLeadsRoles.has(role)) return res.json([]);
    if (scope === 'none') return res.json([]);

    let whereClause = 'hidden = 0';
    const params = [];

    if (scope === 'assigned_sales') {
      if (!staffId) return res.status(403).json({ error: 'Staff record required' });
      whereClause = 'hidden = 0 AND assigned_sales_id = ?';
      params.push(staffId);
    }
    // The same set lib/leadAccess.js gives every other lead route.
    else if (scope === 'assigned_cs') {
      if (!staffId) return res.status(403).json({ error: 'Staff record required' });
      const collection = collectionLeadScope(req.tenantId, staffId, '');
      whereClause = `hidden = 0${collection.sql}`;
      params.push(...collection.params);
    }
    // The combined job: both of the above (lib/leadAccess.js).
    else if (scope === 'assigned_both') {
      if (!staffId) return res.status(403).json({ error: 'Staff record required' });
      const collection = collectionLeadScope(req.tenantId, staffId, '');
      whereClause = `hidden = 0 AND (assigned_sales_id = ? OR ${collection.sql.replace(/^ AND /, '')})`;
      params.push(staffId, ...collection.params);
    }
    // 'all' sees all leads; branch scopes see what lib/leadAccess.js gives
    // them — their branch, or the Dokki desk the leads handed to its team.
    else if (scope.startsWith('branch:')) {
      const branchScope = leadScope(req, 'leads');
      whereClause = `hidden = 0${branchScope.sql}`;
      params.push(...branchScope.params);
    }

    // A page at a time (the screens read /api/admin/leads/table): up to 20,000 leads with their phones in one answer was the whole book in a few calls (6 Dec 2026, S7/P7).
    const limit  = parseLimit(req.query.limit, 200, 500);
    const offset = parseOffset(req.query.offset || 0);
    params.push(limit, offset);

    const [rows] = await pool.query(
      `SELECT * FROM leads WHERE tenant_id = ? AND (${whereClause}) ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [req.tenantId, ...params]
    );
    res.json(rows.map(mapStaffLeadRow));
  } catch (e) { logger.error('[/api/staff/leads]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/staff/my-subscribers — SALES staff fetch their own subscribers (assigned_sales_id = me)
router.get('/api/staff/my-subscribers', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const staffId = req.staffRecord?.id;
    if (!staffId) return res.status(403).json({ error: 'Staff record not found' });

    const [rows] = await pool.query(
      `SELECT DISTINCT s.* FROM subscribers s
       LEFT JOIN leads l ON l.id = s.lead_id AND l.tenant_id=s.tenant_id
       WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (
             s.assigned_sales_id = ?
          OR (s.lead_id IS NOT NULL AND l.assigned_sales_id = ?))
       ORDER BY ${NEWEST_SUBSCRIPTION} DESC, s.created_at DESC LIMIT 2000`,
      [req.tenantId, staffId, staffId]
    );
    if (rows.length === 0) return res.json([]);

    // An "auto-backfill" used to live here: any row that only matched via the
    // crm_json OR-fallback above (assigned_sales_id column NULL) got silently
    // UPDATEd back to this staff member's id, on every GET of this list. That
    // matched the crm_json fallback's premise at the time — crm_json was assumed
    // to only ever hold a value that was still true. A bulk unassign broke that
    // assumption at scale (crm_json keeps whatever was true at creation, forever,
    // regardless of later reassignment/unassignment): the fallback alone made
    // unassigned subscribers reappear in "my subscribers", and this backfill made
    // that reappearance permanent again the moment the rep so much as loaded
    // their list. Removed along with the fallback it depended on.

    const ids = rows.map(r => r.id);
    const plansBySub = await installmentPlansBySubscriber(req.tenantId, ids);
    const moneyBySub = await loadItemMoney(pool, { tenantId: req.tenantId, subscriberIds: ids });
    // A course placed in another branch than the client's (lib/coursePlacement.js).
    const placementsBySub = await loadPlacements(pool, req.tenantId, ids);
    const enrollmentProjection = await loadEnrollmentProjection(req.tenantId, ids);
    const completionProjection = await loadCompletionProjection(req.tenantId, ids);
    const payBySubId = await loadPayments(req.tenantId, ids, { shape: 'slim' });

    res.json(await withMoneyItems(pool, req.tenantId, rows.map(r => {
      const crm = withOwned(withItemMoney(withInstallmentPlans(parseCrm(r.crm_json), plansBySub.get(r.id)), moneyBySub.get(r.id)), r);
      const clientCode = r.client_code || crm.clientCode || null;
      const paymentHistory = payBySubId[r.id]?.length > 0 ? payBySubId[r.id] : [];
      return {
        id: r.id, name: r.name, email: r.email, phone: r.phone, phone2: r.phone2 || '',
        firebaseUid: r.firebase_uid, isActive: !!r.is_active,
        notes: r.notes, createdAt: r.created_at, ...crm, coursePlacements: placementsBySub.get(r.id) || {},
        enrolledCourseIds: enrollmentProjection[r.id]?.ids || [],
        enrolledBundleIds: enrollmentProjection[r.id]?.bundleIds || [],
        courseAccess: enrollmentProjection[r.id]?.access || {},
        certificates: completionProjection[r.id] || [],
        clientCode, paymentHistory,
        branch: (() => { const rb = r.branch || crm.branch || null; if (!rb) return null; const nb = rb.toUpperCase().replace(/[-\s]/g,'_'); return ['DAQQI','TAGAMOA','ONLINE_EGYPT','ONLINE_SAUDI','ONLINE_ABROAD','OTHER'].includes(nb) ? nb : rb; })(),
        clientType: r.client_type || null,
        assignedSalesId: r.assigned_sales_id || null,
        assignedSalesName: r.assigned_sales_name || null,
        updatedAt: safeIsoString(r.updated_at) || null,
      };
    })));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/staff/my-daqqi-clients — reception_daqqi staff fetch subscribers with branch=DAQQI
router.get('/api/staff/my-daqqi-clients', requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), async (req, res) => {
  // SECURITY: only RECEPTION_DAQQI staff (or super-admins) may access this endpoint
  if (!req.isSuperAdmin) {
    const allowedRoles = new Set(['ADMIN', 'MANAGER', ...BRANCH_ROLES]);
    const staffRole = (req.staffRecord?.role || '').toUpperCase();
    if (!allowedRoles.has(staffRole)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
  }
  try {
    // ?branch=TAGAMOA for the Tagamoa desk; a branch's own staff get their branch.
    const branch = requestedBranch(req);
    const [rows] = await pool.query(
      `SELECT s.* FROM subscribers s
       WHERE s.tenant_id=? AND s.deleted_at IS NULL AND s.branch = ?
       ORDER BY ${NEWEST_SUBSCRIPTION} DESC, s.created_at DESC LIMIT ? OFFSET ?`
      // A page at a time, as the leads above (S7/P7): it handed every client of the branch with their phones in one answer.
      , [req.tenantId, branch, parseLimit(req.query.limit, 500, 500), parseOffset(req.query.offset || 0)]
    );
    if (rows.length === 0) return res.json([]);

    const ids = rows.map(r => r.id);
    const plansBySub = await installmentPlansBySubscriber(req.tenantId, ids);
    const moneyBySub = await loadItemMoney(pool, { tenantId: req.tenantId, subscriberIds: ids });
    // A course placed in another branch than the client's (lib/coursePlacement.js).
    const placementsBySub = await loadPlacements(pool, req.tenantId, ids);
    const enrollmentProjection = await loadEnrollmentProjection(req.tenantId, ids);
    const completionProjection = await loadCompletionProjection(req.tenantId, ids);
    const payBySubId = await loadPayments(req.tenantId, ids, { shape: 'slim' });

    res.json(await withMoneyItems(pool, req.tenantId, rows.map(r => {
      const crm = withOwned(withItemMoney(withInstallmentPlans(parseCrm(r.crm_json), plansBySub.get(r.id)), moneyBySub.get(r.id)), r);
      const clientCode = r.client_code || crm.clientCode || null;
      const paymentHistory = payBySubId[r.id]?.length > 0 ? payBySubId[r.id] : [];
      return {
        id: r.id, name: r.name, email: r.email, phone: r.phone, phone2: r.phone2 || '',
        firebaseUid: r.firebase_uid, isActive: !!r.is_active,
        notes: r.notes, createdAt: r.created_at, ...crm, coursePlacements: placementsBySub.get(r.id) || {},
        enrolledCourseIds: enrollmentProjection[r.id]?.ids || [],
        enrolledBundleIds: enrollmentProjection[r.id]?.bundleIds || [],
        courseAccess: enrollmentProjection[r.id]?.access || {},
        certificates: completionProjection[r.id] || [],
        clientCode, paymentHistory,
        branch,
        assignedSalesId: r.assigned_sales_id || null,
        assignedSalesName: r.assigned_sales_name || null,
        assignedCsId: r.assigned_cs_id || null,
        assignedCsName: r.assigned_cs_name || null,
        status: crm.status || (r.is_active ? 'active' : 'inactive'),
        installmentPlans: crm.installmentPlans || [],
      };
    })));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/subscribers/:id/assign-collection — assign a subscriber to a collection staff
// PUT /api/admin/subscribers/:id/course-branch { item, branch } — «تحويل جزئي لكورس معين»: one course (or track)
// of a client placed in another branch, or — with no branch — put back in the client's own. The client keeps
// one file; each branch lists them and shows only the courses that are its own (lib/coursePlacement.js).
// It moves a client's course, so it asks the permission that changes a client's file, not the one that reads it (QA 19).
router.put('/api/admin/subscribers/:id/course-branch', requireAuth, requireAdminOrStaff, requirePermission('manage_subscribers'), async (req, res) => {
  try {
    const scope = subscriberScope(req);
    if (scope.none) return res.status(404).json({ error: 'Not found' });
    if (scope.forbidden) return res.status(403).json({ error: 'Staff record required' });
    const [[subscriber]] = await pool.query(
      `SELECT s.id, s.name, s.branch FROM subscribers s WHERE s.id = ? AND s.tenant_id = ? AND s.deleted_at IS NULL AND (${scope.clause})`,
      [req.params.id, req.tenantId, ...scope.params]);
    if (!subscriber) return res.status(404).json({ error: 'Not found' });
    // A course is not moved to a stopped branch (26 Nov 2026: «التجمع واقف … ممنوع تبعتله عملاء»).
    if (req.body?.branch && await isBranchDisabled(req.body.branch, req.tenantId)) return res.status(400).json({ error: STOPPED_BRANCH_MESSAGE, code: 'BRANCH_DISABLED' });
    const actor = req.staffRecord?.name || req.user?.email || 'staff';
    const placed = await placeCourse(pool, { tenantId: req.tenantId, subscriberId: subscriber.id, item: req.body?.item, branch: req.body?.branch, actor });
    const { logClientEvent } = require('../../lib/clientHistory');
    const [[course]] = await pool.query('SELECT title FROM courses WHERE id = ? AND tenant_id = ? LIMIT 1', [String(placed.item).replace(/^bundle:/, ''), req.tenantId]).catch(() => [[null]]);
    await logClientEvent(pool, {
      tenantId: req.tenantId, subscriberId: subscriber.id, action: 'course_branch', actor,
      label: placed.branch ? `اتنقل كورس «${course?.title || placed.item}» لفرع ${placed.branch}` : `رجع كورس «${course?.title || placed.item}» لفرع العميل (${subscriber.branch || '—'})`,
    }).catch(() => {});
    res.json({ ok: true, ...placed });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    logger.error('[course-branch]', e.message);
    sendRouteError(res, e);
  }
});

// Moving a client between officers is for whoever runs collection — the administration and the online manager, as
// the screens offer it and as the bulk hand-out below already asks (plan item 1.15): manage_subscribers alone let a
// collection officer take any client of the institute, another officer's included. The client has to be inside the
// caller's own scope too, so a manager limited to a branch moves only that branch's clients.
router.put('/api/admin/subscribers/:id/assign-collection', requireAuth, requireAdminOrStaff, requirePermission('assign_collection'), requireCollectionLead, async (req, res) => {
  let conn;
  try {
    const subId = req.params.id;
    const { collectionId } = req.body || {};
    if (!subId) return res.status(400).json({ error: 'Missing subscriber id' });
    const scope = subscriberScope(req);
    if (scope.none) return res.status(404).json({ error: 'Subscriber not found' });
    if (scope.forbidden) return res.status(403).json({ error: 'Staff record required' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[row]] = await conn.query(`SELECT s.crm_json FROM subscribers s WHERE s.id=? AND s.tenant_id=? AND (${scope.clause}) LIMIT 1 FOR UPDATE`, [subId, req.tenantId, ...scope.params]);
    if (!row) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Subscriber not found' }); }
    let collection = null;
    if (collectionId) {
      [[collection]] = await conn.query("SELECT id,name FROM staff WHERE id=? AND tenant_id=? AND UPPER(role) IN ('COLLECTION','SALES_COLLECTION') AND is_active=1 LIMIT 1", [collectionId, req.tenantId]);
      if (!collection) { await conn.rollback(); conn.release(); conn = null; return res.status(400).json({ error: 'Invalid collection staff' }); }
    }
    const crm = tryJson(row.crm_json, {});
    crm.assignedCollectionId = collection?.id || null;
    crm.assignedCollectionName = collection?.name || null;
    await conn.query(
      'UPDATE subscribers SET assigned_cs_id=?, assigned_cs_name=?, crm_json=? WHERE id=? AND tenant_id=?',
      [collection?.id || null, collection?.name || null, JSON.stringify(crm), subId, req.tenantId]
    );
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/bulk-assign-collection — hand the unassigned subscribers to
// collection, by the rules on «التحصيل: التوزيع والشيتات»: only officers
// switched on, each within their markets (محلي / سعودي / دولي) and up to their
// cap. A client nobody takes stays unassigned. With nothing configured it is
// the plain rotation over every collection employee it always was.
router.post('/api/admin/bulk-assign-collection', requireAuth, requireAdminOrStaff, requirePermission('assign_collection'), requireCollectionLead, bulkOperationLimiter, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection(); await conn.beginTransaction();
    // Get all active collection staff
    const [csRows] = await conn.query(
      "SELECT id, name FROM staff WHERE tenant_id=? AND UPPER(role) IN ('COLLECTION','SALES_COLLECTION') AND is_active=1 ORDER BY name FOR UPDATE", [req.tenantId]
    );
    if (csRows.length === 0) { await conn.rollback(); conn.release(); conn = null; return res.status(400).json({ error: 'لا يوجد موظفو تحصيل نشطون' }); }

    // Get all subscribers with no assigned_cs_id (and not daqqi branch), with
    // what decides their market: the desk's choice, their latest payment's
    // currency, their branch.
    const [unassigned] = await conn.query(
      `SELECT s.id, s.branch, NULLIF(${ownedSql('market')}, '') AS market,
              (SELECT p.currency FROM payments p
                WHERE p.subscriber_id=s.id AND p.tenant_id=s.tenant_id AND p.deleted_at IS NULL
                  AND (p.status IS NULL OR p.status='paid')
                ORDER BY p.date DESC, p.created_at DESC LIMIT 1) AS latestCurrency
         FROM subscribers s
        WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (s.assigned_cs_id IS NULL OR s.assigned_cs_id='')
          AND (s.branch IS NULL OR (s.branch NOT LIKE '%DAQQI%' AND s.branch <> 'TAGAMOA'))
        ORDER BY s.created_at ASC FOR UPDATE`, [req.tenantId]
    );
    if (unassigned.length === 0) { await conn.commit(); conn.release(); conn = null; return res.json({ ok: true, assigned: 0, message: 'لا يوجد مشتركون غير معيّنين' }); }

    const picker = await loadCollectionPicker(conn, req.tenantId);
    if (!picker.size) { await conn.rollback(); conn.release(); conn = null; return res.status(400).json({ error: 'مفيش مسئول تحصيل متاح للتوزيع — فعّل حد من «التحصيل: التوزيع والشيتات»' }); }

    let assigned = 0;
    const given = new Map();
    for (const row of unassigned) {
      const cs = picker.next(subscriberMarket(row));
      if (!cs) continue;
      await conn.query(
        'UPDATE subscribers SET assigned_cs_id=?, assigned_cs_name=? WHERE id=? AND tenant_id=?',
        [cs.id, cs.name, row.id, req.tenantId]
      );
      given.set(cs.name, (given.get(cs.name) || 0) + 1);
      assigned += 1;
    }
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, assigned, left: unassigned.length - assigned, staffCount: given.size, staff: [...given.keys()] });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/staff/client/:code — fetch ONE subscriber or lead by clientCode/id (staff-accessible)
// Sales staff can only see their own clients; admin sees any.

// ────────────────────────────────────────────────────────────
// GET /api/staff/home-summary — «شغل النهاردة» for the staff landing page.
//
// The page counted its figures in the browser out of every lead and every client in the person's scope (all of
// them were downloaded at sign-in, again after every write, every two minutes and at every return to the tab —
// 37,000 leads for one rep on the production-scale lab). The same figures from the database, with the few rows
// the page actually draws; held 15 s and dropped by the next write like the other counters (httpApp.js).
// ────────────────────────────────────────────────────────────
router.get('/api/staff/home-summary', requireAuth, requireAdminOrStaff, requireAnyPermission('view_leads', 'view_subscribers'), async (req, res) => {
  try {
    const staff = req.staffRecord;
    const isSuper = !!req.isSuperAdmin;
    const may = permission => isSuper || (staff && hasPermission(staff, permission));
    const today = cairoToday();
    const key = `figures:staff-home:${req.tenantId}:${staff?.id || req.user?.uid}:${today}`;
    const payload = await cached(key, 15 * 1000, async () => {
      const out = {
        totalLeads: 0, converted: 0, convertedThisMonth: 0, newThisMonth: 0, callsThisMonth: 0, last7: [],
        overdue: [], today: [], overdueCount: 0, todayCount: 0, recent: [], urgent: [], clients: 0,
        // This month's new clients, by the week the monthly target ring draws (days 1-7, 8-14, 15-21, 22-28), and all of them.
        signups: { month: 0, weeks: [0, 0, 0, 0] },
      };
      const monthStart = cairoDayStartUtc(`${today.slice(0, 7)}-01`);
      const days = Array.from({ length: 7 }, (_, i) => addDaysToDateOnly(today, i - 6));
      const sevenAgo = cairoDayStartUtc(days[0]);
      const sinceUtc = sevenAgo < monthStart ? sevenAgo : monthStart;

      if (may('view_leads')) {
        const scope = leadScope(req, 'l');
        if (!scope.none) {
          const base = `FROM leads l WHERE l.tenant_id=? AND l.hidden=0${scope.sql}`;
          const p = [req.tenantId, ...scope.params];
          // Open, and the follow-up date, as every screen counts them (lib/leadFollowUps.js).
          const openSql = FOLLOW_UP_OPEN;
          const tomorrow = addDaysToDateOnly(today, 1);
          const [[[totals]], [[month]], [overdue], [dueToday], [recent], [urgent], [calls], [convDays]] = await Promise.all([
            pool.query(`SELECT COUNT(*) AS total, COALESCE(SUM(l.status IN ${CONVERTED_SQL}), 0) AS converted,
                                COALESCE(SUM(l.status IN ${CONVERTED_SQL} AND l.updated_at >= ?), 0) AS convertedMonth,
                                COALESCE(SUM(${openSql} AND l.next_follow_up_date < ?), 0) AS overdueCount,
                                COALESCE(SUM(${openSql} AND l.next_follow_up_date >= ? AND l.next_follow_up_date < ?), 0) AS todayCount ${base}`, [monthStart, today, today, tomorrow, ...p]),
            pool.query(`SELECT COUNT(*) AS n ${base} AND l.created_at >= ?`, [...p, monthStart]),
            pool.query(`SELECT l.* ${base} AND ${openSql} AND l.next_follow_up_date < ? ORDER BY l.next_follow_up_date ASC LIMIT 30`, [...p, today]),
            pool.query(`SELECT l.* ${base} AND ${openSql} AND l.next_follow_up_date >= ? AND l.next_follow_up_date < ? LIMIT 30`, [...p, today, tomorrow]),
            pool.query(`SELECT l.* ${base} ORDER BY l.updated_at DESC LIMIT 8`, p),
            pool.query(`SELECT l.* ${base} AND l.status IN ('new','interested','contacted') AND ${NEXT_FOLLOWUP} IS NULL ORDER BY l.created_at DESC LIMIT 5`, p),
            pool.query(
              `SELECT DATE(${sqlCairoWall('c.date')}) AS day, COUNT(*) AS n
                 FROM communications c JOIN leads l ON l.id=c.lead_id AND l.tenant_id=c.tenant_id
                WHERE l.tenant_id=? AND l.hidden=0${scope.sql} AND c.date >= ? GROUP BY day`, [...p, sinceUtc]),
            pool.query(
              `SELECT DATE(${sqlCairoWall('l.updated_at')}) AS day, COUNT(*) AS n ${base}
                 AND l.status IN ${CONVERTED_SQL} AND l.updated_at >= ? GROUP BY day`, [...p, sevenAgo]),
          ]);
          out.totalLeads = Number(totals.total) || 0;
          out.converted = Number(totals.converted) || 0;
          out.convertedThisMonth = Number(totals.convertedMonth) || 0;
          out.newThisMonth = Number(month.n) || 0;
          out.overdue = overdue.map(mapStaffLeadRow);
          out.today = dueToday.map(mapStaffLeadRow);
          // The true counts: the lists stop at 30 rows, and the page counted the list.
          out.overdueCount = Number(totals.overdueCount) || 0;
          out.todayCount = Number(totals.todayCount) || 0;
          out.recent = recent.map(mapStaffLeadRow);
          out.urgent = urgent.map(mapStaffLeadRow);
          const callsByDay = Object.fromEntries(calls.map(row => [String(row.day).slice(0, 10), Number(row.n) || 0]));
          const convByDay = Object.fromEntries(convDays.map(row => [String(row.day).slice(0, 10), Number(row.n) || 0]));
          out.callsThisMonth = Object.entries(callsByDay).filter(([day]) => day >= `${today.slice(0, 7)}-01`).reduce((sum, [, n]) => sum + n, 0);
          out.last7 = days.map(day => ({ day, calls: callsByDay[day] || 0, converted: convByDay[day] || 0 }));
        }
      }
      if (may('view_subscribers')) {
        const sc = staffSubscriberScope(req);
        if (!sc.none && !sc.forbidden) {
          const [[row]] = await pool.query(
            `SELECT COUNT(*) AS n FROM subscribers s WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (${sc.where})`,
            [req.tenantId, ...sc.params]);
          out.clients = Number(row.n) || 0;
          const [signups] = await pool.query(
            `SELECT DAY(${sqlCairoWall('s.created_at')}) AS d, COUNT(*) AS n FROM subscribers s
              WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (${sc.where}) AND s.created_at >= ? GROUP BY d`,
            [req.tenantId, ...sc.params, monthStart]);
          for (const row of signups) {
            const day = Number(row.d) || 0;
            const n = Number(row.n) || 0;
            out.signups.month += n;
            if (day >= 1 && day <= 28) out.signups.weeks[Math.floor((day - 1) / 7)] += n;
          }
        }
      }
      return out;
    });
    res.json(payload);
  } catch (e) { logger.error('[/api/staff/home-summary]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ────────────────────────────────────────────────────────────
// GET /api/staff/online-manager-summary — the online manager's two header badges and their panels
// («متابعات التحصيل والأقساط»: the instalments due and coming; «مشتركين جدد ومدفوعات»: the last seven days), over the
// manager's own clients. They were counted and listed in the browser out of every loaded client.
// ────────────────────────────────────────────────────────────
// The plans' own walk (before installment_entries): every plan in scope read and its arrays gone through here.
async function dueFromPlans(sc, scopeParams, live, today, soon) {
  const [planRows] = await pool.query(
    `SELECT ip.id, ip.course_id, ip.bundle_id, ip.title, ip.total_amount, ip.currency, ip.installments_count,
            ip.installment_amounts, ip.due_dates, ip.paid_dates, ip.paid_amounts, ip.notes, ip.created_at,
            COALESCE(c.title, b.title) AS course_title, s.id AS client_id, s.name, s.phone
       FROM installment_plans ip
       JOIN subscribers s ON s.id = ip.subscriber_id AND s.tenant_id = ip.tenant_id
       LEFT JOIN courses c ON c.id = ip.course_id AND c.tenant_id = ip.tenant_id
       LEFT JOIN bundles b ON b.id = ip.bundle_id AND b.tenant_id = ip.tenant_id
      WHERE s.tenant_id = ? AND ${live}`, scopeParams);
  return dueInstallments(planRows.map(row => ({ clientId: row.client_id, name: row.name, phone: row.phone, plan: mapInstallmentPlan(row) })), today, soon);
}

router.get('/api/staff/online-manager-summary', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const sc = staffSubscriberScope(req);
    if (sc.none) return res.json({ installments: { overdue: 0, upcoming: 0, overdueRows: [], upcomingRows: [] }, newClients: { count: 0, rows: [] }, newPayments: { count: 0, rows: [] } });
    if (sc.forbidden) return res.status(403).json({ error: 'Staff record required' });
    const tenantId = req.tenantId;
    const today = cairoToday();
    const since = addDaysToDateOnly(today, -7);
    // Asked by every screen of the online manager (the header badges), and 3-5 s at production scale: a «figures:» entry, dropped by the first write after it and kept 30 s otherwise.
    const payload = await cached(`figures:online-manager-summary:${tenantId}:${sc.where}:${JSON.stringify(sc.params)}:${today}`, 30 * 1000, async () => {
    const scopeParams = [tenantId, ...sc.params];
    const live = `s.deleted_at IS NULL AND (${sc.where})`;
    // The instalments due or coming within a week come from installment_entries (migration 369, lib/installmentEntries.js): a range read of the unpaid ones, not every plan's
    // JSON walked here. A server whose table has not been filled yet (no row at all) reads the plans, as it did.
    const soon = addDaysToDateOnly(today, 7);
    const [[entriesHeld]] = await pool.query('SELECT EXISTS(SELECT 1 FROM installment_entries WHERE tenant_id = ?) AS held', [tenantId]);
    const [due, [newClients], [[paymentCount]], [newPayments]] = await Promise.all([
      Number(entriesHeld.held) ? dueFromEntries(pool, tenantId, { where: sc.where, params: sc.params }, today, soon) : dueFromPlans(sc, scopeParams, live, today, soon),
      pool.query(
        `SELECT s.id, s.name, s.email, s.phone, s.created_at FROM subscribers s
          WHERE s.tenant_id = ? AND ${live} AND s.created_at >= ? ORDER BY s.created_at DESC`, [...scopeParams, cairoDayStartUtc(since)]),
      pool.query(
        `SELECT COUNT(*) AS n FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
          WHERE s.tenant_id = ? AND ${live} AND p.deleted_at IS NULL AND p.date >= ?`, [...scopeParams, since]),
      pool.query(
        `SELECT s.name, p.amount, p.currency, p.payment_type, p.date FROM payments p
           JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
          WHERE s.tenant_id = ? AND ${live} AND p.deleted_at IS NULL AND p.date >= ? ORDER BY p.date DESC LIMIT 30`, [...scopeParams, since]),
    ]);
    return {
      installments: { overdue: due.overdueCount ?? due.overdue.length, upcoming: due.upcomingCount ?? due.upcoming.length, overdueRows: due.overdue.slice(0, 200), upcomingRows: due.upcoming.slice(0, 200) },
      newClients: {
        count: newClients.length,
        rows: newClients.slice(0, 200).map(row => ({ id: row.id, name: row.name, email: row.email, phone: row.phone, createdAt: safeIsoString(row.created_at) })),
      },
      newPayments: {
        count: Number(paymentCount.n) || 0,
        rows: newPayments.map(row => ({
          name: row.name, amount: Number(row.amount) || 0, currency: row.currency || 'EGP',
          paymentType: (row.payment_type || 'other').toLowerCase(), at: safeDateOnly(row.date),
        })),
      },
    };
    });
    res.json(payload);
  } catch (e) { logger.error('[/api/staff/online-manager-summary]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ────────────────────────────────────────────────────────────
// GET /api/staff/overview-summary[?kind=online_manager] — «إحصائياتي» of the collection officer, the online manager and
// the Dokki reception: what was collected today, this week and this month, what is still owed, the instalments that are
// overdue or due, the last thirty days, how many clients hold each course and, for the online manager, how each
// collection officer is doing (their calls, collections, clients, balance and overdue instalments).
// They were added up in the browser out of every client the panel had downloaded. Held 15 s.
// ────────────────────────────────────────────────────────────
router.get('/api/staff/overview-summary', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const sc = staffSubscriberScope(req);
    if (sc.forbidden) return res.status(403).json({ error: 'Staff record required' });
    const withTeam = String(req.query.kind || '') === 'online_manager';
    const today = cairoToday();
    const tenantId = req.tenantId;
    const key = `figures:staff-overview:${tenantId}:${req.staffRecord?.id || req.user?.uid}:${withTeam ? 'team' : 'own'}:${today}`;
    const payload = await cached(key, 15 * 1000, async () => {
      const weekStart = addDaysToDateOnly(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
      const monthStart = `${today.slice(0, 7)}-01`;
      // Only what the overview reads of each client, not the clients screen's whole shape (lib/staffOverview.js).
      const [clients, catalogue] = sc.none ? [[], { courses: new Map(), bundles: new Map() }]
        : await Promise.all([readOverviewClients(pool, tenantId, sc), scopeCatalogue(tenantId)]);
      let team = [];
      const calls = new Map();
      if (withTeam) {
        const [members] = await pool.query(
          "SELECT id, name, LOWER(role) AS role FROM staff WHERE tenant_id=? AND LOWER(role) IN ('collection','sales_collection') AND is_active=1 AND deleted_at IS NULL ORDER BY name", [tenantId]);
        const ids = members.map(member => member.id);
        if (ids.length) {
          // The leads each officer works, by the sales owner and by the collection owner (two indexed reads, not an OR).
          const owned = `SELECT id, assigned_sales_id AS staff_id FROM leads WHERE tenant_id=? AND assigned_sales_id IN (?)
                         UNION SELECT id, assigned_cs_id AS staff_id FROM leads WHERE tenant_id=? AND assigned_cs_id IN (?)`;
          const ownedParams = [tenantId, ids, tenantId, ids];
          const lowest = cairoDayStartUtc(weekStart < monthStart ? weekStart : monthStart);
          const [leadRows] = await pool.query(owned, ownedParams);
          const [callRows] = await pool.query(
            `SELECT x.staff_id,
                    SUM(c.date >= ? AND c.date < ?) AS today, SUM(c.date >= ?) AS week, SUM(c.date >= ?) AS month
               FROM (${owned}) x JOIN communications c ON c.lead_id = x.id AND c.tenant_id = ? AND c.type = 'CALL' AND c.date >= ?
              GROUP BY x.staff_id`,
            [cairoDayStartUtc(today), cairoDayStartUtc(addDaysToDateOnly(today, 1)), cairoDayStartUtc(weekStart), cairoDayStartUtc(monthStart), ...ownedParams, tenantId, lowest]);
          for (const row of callRows) calls.set(row.staff_id, { today: Number(row.today) || 0, week: Number(row.week) || 0, month: Number(row.month) || 0 });
          team = members.map(member => ({ ...member, leadIds: new Set(leadRows.filter(lead => lead.staff_id === member.id).map(lead => lead.id)) }));
        }
      }
      return buildOverview(clients, { today, weekStart, monthStart, catalogue, team, calls });
    });
    res.json(payload);
  } catch (e) { logger.error('[/api/staff/overview-summary]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ────────────────────────────────────────────────────────────
// GET /api/admin/online-team-summary?range=today|7d|30d|month|all — «مركز الأونلاين»: what the online and collection teams
// collected in the period, the late clients (all, and each collection officer's), the last seven days, the active
// clients, and per employee how many clients they hold and how much their clients and they paid.
//
// The screen filtered every online client and downloaded every payment of the period to work these out.
// ────────────────────────────────────────────────────────────
const ONLINE_BRANCHES = ['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD'];
// Not a physical branch's desk (6 Dec 2026, X1): the Dokki reception holds manage_subscribers for its own clients, and read here what every online employee's clients paid.
const notABranchDesk = (req, res, next) => {
  const scope = String(require('../../constants/permissions').resolveDataScope(req.staffRecord, { isSuperAdmin: req.isSuperAdmin }) || '');
  if (!req.isSuperAdmin && scope.startsWith('branch:')) return res.status(403).json({ error: 'فريق الأونلاين والتحصيل مش من صلاحيات موظفين الفروع', code: 'ONLINE_TEAM_NOT_FOR_BRANCH' });
  return next();
};
router.get('/api/admin/online-team-summary', requireAuth, requireAdminOrStaff, requirePermission('manage_subscribers'), notABranchDesk, hideRevenueFromSupport(['paid.total', 'weekly.*.value', 'collectionWeekly.*.value', 'staff.*.revenue', 'staff.*.collected']), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const range = ['today', '7d', '30d', 'month', 'all'].includes(String(req.query.range)) ? String(req.query.range) : 'month';
    const today = cairoToday();
    const startDay = { today, '7d': addDaysToDateOnly(today, -7), '30d': addDaysToDateOnly(today, -30), month: `${today.slice(0, 7)}-01`, all: '2000-01-01' }[range];
    const from = cairoDayStartUtc(startDay);
    const weekFrom = cairoDayStartUtc(addDaysToDateOnly(today, -6));
    const tomorrow = cairoDayStartUtc(addDaysToDateOnly(today, 1));
    const egp = paymentEgpSql('p');
    const paidOnline = "p.deleted_at IS NULL AND p.status='paid' AND p.branch IN (?)";
    const clientsOnline = 's.deleted_at IS NULL AND s.branch IN (?)';
    // The sums read every online payment (1.4 s on the lab): held 30 s per period, dropped by the next write like the other figures.
    const [[[paid]], [weekly], [byCollector], [viaClients], [late], [[active]], [subsCount]] = await cached(`figures:online-team-summary:${tenantId}:${range}:${today}`, 30 * 1000, () => Promise.all([
      pool.query(`SELECT COALESCE(SUM(${egp}), 0) AS total, COUNT(*) AS n FROM payments p WHERE p.tenant_id=? AND ${paidOnline} AND p.date >= ?`, [tenantId, ONLINE_BRANCHES, from]),
      pool.query(
        `SELECT DATE(${sqlCairoWall('p.date')}) AS day, SUM(${egp}) AS total, SUM(CASE WHEN p.is_installment=1 THEN ${egp} ELSE 0 END) AS installments
           FROM payments p WHERE p.tenant_id=? AND ${paidOnline} AND p.date >= ? AND p.date < ? GROUP BY day`, [tenantId, ONLINE_BRANCHES, weekFrom, tomorrow]),
      pool.query(`SELECT p.staff_id AS id, COALESCE(SUM(${egp}), 0) AS total FROM payments p WHERE p.tenant_id=? AND ${paidOnline} AND p.date >= ? AND p.staff_id IS NOT NULL GROUP BY p.staff_id`, [tenantId, ONLINE_BRANCHES, from]),
      // What each employee's clients paid: a payment counts for the employee who sells to its client and the one who collects from it.
      pool.query(
        `SELECT x.id, COUNT(*) AS n, COALESCE(SUM(x.total), 0) AS total FROM (
            SELECT s.assigned_cs_id AS id, p.id AS pid, ${egp} AS total FROM payments p JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
             WHERE p.tenant_id=? AND ${paidOnline} AND p.date >= ? AND s.assigned_cs_id IS NOT NULL
            UNION
            SELECT s.assigned_sales_id, p.id, ${egp} FROM payments p JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
             WHERE p.tenant_id=? AND ${paidOnline} AND p.date >= ? AND s.assigned_sales_id IS NOT NULL
            UNION
            SELECT p.staff_id, p.id, ${egp} FROM payments p WHERE p.tenant_id=? AND ${paidOnline} AND p.date >= ? AND p.subscriber_id IS NULL AND p.staff_id IS NOT NULL
          ) x GROUP BY x.id`, [tenantId, ONLINE_BRANCHES, from, tenantId, ONLINE_BRANCHES, from, tenantId, ONLINE_BRANCHES, from]),
      // The late clients: owing, and nothing paid for 28 days (lib/unpaidClients.js) — the one reading the hub, the team board and the late list use. It read
      // the unpaid instalments, which almost nobody has (one plan on production), so this page said about 0 late while the hub said 2,555 (6 Dec 2026, L1).
      lateClients(pool, { tenantId, today }).then(rows => [lateFigures(rows, { today, limit: 0 }).summary]),
      pool.query(
        `SELECT COUNT(*) AS n FROM subscribers s WHERE s.tenant_id=? AND ${clientsOnline}
            AND CASE WHEN JSON_VALID(s.crm_json) THEN COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.crm_json,'$.status')),'') ELSE '' END = 'active'`, [tenantId, ONLINE_BRANCHES]),
      pool.query(
        `SELECT id, COUNT(DISTINCT cid) AS any_n, COUNT(DISTINCT CASE WHEN via='cs' THEN cid END) AS cs_n FROM (
            SELECT s.assigned_cs_id AS id, s.id AS cid, 'cs' AS via FROM subscribers s WHERE s.tenant_id=? AND ${clientsOnline} AND s.assigned_cs_id IS NOT NULL
            UNION ALL
            SELECT s.assigned_sales_id, s.id, 'sales' FROM subscribers s WHERE s.tenant_id=? AND ${clientsOnline} AND s.assigned_sales_id IS NOT NULL
          ) y GROUP BY id`, [tenantId, ONLINE_BRANCHES, tenantId, ONLINE_BRANCHES]),
    ]));
    // Late clients, in pounds (every balance is read in EGP); each officer's from the same list.
    const overdue = { count: late.count, byCurrency: { EGP: Number(late.byCurrency.EGP) || 0, SAR: 0, USD: 0 } };
    const staff = {};
    const row = id => (staff[id] ||= { subs: 0, csSubs: 0, paymentsCount: 0, revenue: 0, collected: 0, overdueCount: 0, overdueByCurrency: { EGP: 0, SAR: 0, USD: 0 } });
    for (const owner of late.owners) {
      const mine = row(owner.ownerId);
      mine.overdueCount = owner.clients;
      mine.overdueByCurrency.EGP = Math.round(owner.egp);
    }
    for (const r of subsCount) { const mine = row(r.id); mine.subs = Number(r.any_n) || 0; mine.csSubs = Number(r.cs_n) || 0; }
    for (const r of viaClients) { const mine = row(r.id); mine.paymentsCount = Number(r.n) || 0; mine.revenue = Number(r.total) || 0; }
    for (const r of byCollector) row(r.id).collected = Number(r.total) || 0;
    // A collection officer's «المحصّل» is what their clients paid (lib/staffTargetBoard.js officersCollected), the figure their HR card and home show against the
    // same target — not the payments they typed in themselves.
    const officers = await require('../../lib/staffTargetBoard').officersCollected(pool, { tenantId, from: startDay, to: addDaysToDateOnly(today, 1) });
    const days = Array.from({ length: 7 }, (_, i) => addDaysToDateOnly(today, i - 6));
    const byDay = new Map(weekly.map(r => [safeDateOnly(r.day), r]));
    // The two teams, named by the server: a role that cannot read the staff list (support, collection…) has an empty list in the browser and saw no team at all.
    const [teamRows] = await pool.query("SELECT id, name, UPPER(role) AS role FROM staff WHERE tenant_id=? AND is_active=1 AND is_test=0 AND deleted_at IS NULL AND UPPER(role) IN ('COLLECTION', 'SALES_COLLECTION', 'SUPPORT') ORDER BY name", [tenantId]);
    for (const officer of teamRows.filter(r => r.role !== 'SUPPORT')) row(officer.id).collected = Math.round(officers.get(officer.id) || 0);
    res.json({
      team: { collection: teamRows.filter(r => r.role !== 'SUPPORT').map(r => ({ id: r.id, name: r.name })), online: teamRows.filter(r => r.role === 'SUPPORT').map(r => ({ id: r.id, name: r.name })) },
      range, paid: { total: Number(paid.total) || 0, count: Number(paid.n) || 0 }, activeClients: Number(active.n) || 0, overdue,
      weekly: days.map(day => ({ day, value: Number(byDay.get(day)?.total) || 0 })),
      collectionWeekly: days.map(day => ({ day, value: Number(byDay.get(day)?.installments) || 0 })),
      staff,
    });
  } catch (e) { logger.error('[/api/admin/online-team-summary]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ────────────────────────────────────────────────────────────
// GET /api/staff/payments — «مدفوعاتي»: the payments of the person's own clients, a page at a time.
//
//   from, to   a Cairo day range (inclusive), either may be left out
//   status     paid | pending | failed | refunded   (paid also takes the rows with no status)
//   mine=1     only what this staff member recorded
//   q          client name, client code or transaction number
//   limit, offset
//   summary=1  also the headline figures, whatever the filters: confirmed money today / this week / this month
//              and how much is waiting for the manager
//
// The page built all of this in the browser from every client's payment history.
// ────────────────────────────────────────────────────────────
// Who reads every payment of their scope on this list: the administration, the managers, and the desks that keep the accounts (DashboardFinanceTabs keepsTheAccounts).
const SEES_EVERY_PAYMENT = new Set(['admin', 'manager', 'online_manager', 'daqqi_manager', 'tagamoa_manager', 'sales_collection_manager', 'accountant', 'support']);
const seesEveryPayment = req => Boolean(req.isSuperAdmin) || SEES_EVERY_PAYMENT.has(String(req.staffRecord?.role || '').toLowerCase());

router.get('/api/staff/payments', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const sc = staffSubscriberScope(req);
    if (sc.none) return res.json({ rows: [], total: 0 });
    if (sc.forbidden) return res.status(403).json({ error: 'Staff record required' });
    const dateOnly = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);
    const from = dateOnly(req.query.from);
    const to = dateOnly(req.query.to);
    const limit = Math.min(300, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    // 8 Dec 2026, the owner: «ازاي بيظهر في تاب مدفوعاتي في حساب الموظفين كل مدفوعات الشركه؟». An employee reads the payments they took or that are theirs — recorded by
    // them, or of a client whose seller or collection officer they are; the administration, the managers and the accounts desk read their whole scope.
    const ownOnly = !seesEveryPayment(req);
    if (ownOnly && !req.staffRecord?.id) return res.json({ rows: [], total: 0 });
    // 10 Dec 2026, the owner: «السيلز بيظهر الدفعات اللى هو رفعها فقط فقط» — a seller reads only what he recorded (lib/sellerPayments.js), not the instalments others took
    // on his clients; the other desks keep their clients' payments too.
    const sellerOnly = ownOnly && isSalesJob(req.staffRecord?.role);
    // A collection officer sees what she recorded and her clients' payments that are not bookings (lib/sellerPayments.js: a new booking is the rep's, a rotation the recorder's).
    const collectorOnly = ownOnly && !sellerOnly && isCollectionJob(req.staffRecord?.role);
    const own = !ownOnly ? '' : sellerOnly ? ` AND ${sellerOwnSql('p')}` : collectorOnly ? ` AND ${collectorOwnSql('p')}` : ' AND (p.staff_id = ? OR s.assigned_sales_id = ? OR s.assigned_cs_id = ?)';
    const base = `FROM payments p JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
       WHERE p.tenant_id=? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND (${sc.where})${own}`;
    const baseParams = [req.tenantId, ...sc.params, ...(!ownOnly ? [] : (sellerOnly || collectorOnly) ? [req.staffRecord.id, req.staffRecord.id] : [req.staffRecord.id, req.staffRecord.id, req.staffRecord.id])];
    const where = [];
    const params = [];
    if (from) { where.push('p.date >= ?'); params.push(cairoDayStartUtc(from)); }
    if (to) { where.push('p.date < ?'); params.push(cairoDayStartUtc(addDaysToDateOnly(to, 1))); }
    if (String(req.query.mine || '') === '1' && req.staffRecord?.id) { where.push('p.staff_id = ?'); params.push(req.staffRecord.id); }
    // The payment's kind (lib/paymentKinds.js: new booking, rotation, instalment, certificate, …).
    const kind = kindOf(req.query.kind);
    if (kind) { where.push(`${kindSql('p')} = ?`); params.push(kind); }
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q) {
      where.push('(s.name LIKE ? OR s.client_code LIKE ? OR p.transaction_id LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    // The three groups the accounts desk sorts payments into: waiting, accepted (paid, or from before the column
    // had a status) and declined (failed or refunded); `declined` asks for the last two together.
    const GROUPS = {
      paid: "(p.status = 'paid' OR p.status IS NULL)",
      pending: "p.status = 'pending'",
      declined: "p.status IN ('failed', 'refunded')",
      failed: "p.status = 'failed'",
      refunded: "p.status = 'refunded'",
    };
    const status = String(req.query.status || '');
    const withoutStatus = `${base}${where.length ? ` AND ${where.join(' AND ')}` : ''}`;
    const filtered = GROUPS[status] ? `${withoutStatus} AND ${GROUPS[status]}` : withoutStatus;
    const [[[count]], [payRows]] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS n ${filtered}`, [...baseParams, ...params]),
      pool.query(
        `SELECT p.id, p.subscriber_id, p.course_id, p.bundle_id, p.amount, p.currency, p.payment_type, p.payment_method,
                p.transaction_id, p.is_installment, p.course_expected, p.\`date\`, p.note, p.status, p.staff_id, p.staff_name,
                p.from_account, p.sender_name, p.source, p.item_title, p.cert_type, p.certificate_request_id, p.branch,
                s.name AS client_name, s.client_code, s.email AS client_email, ${kindSql('p')} AS kind,
                (SELECT pbr.reviewed_by FROM payment_branch_reviews pbr WHERE pbr.tenant_id = p.tenant_id AND pbr.payment_id = p.id AND pbr.reviewed_at IS NOT NULL LIMIT 1) AS branch_reviewed_by
           ${filtered} ORDER BY p.\`date\` DESC, p.created_at DESC LIMIT ? OFFSET ?`, [...baseParams, ...params, limit, offset]),
    ]);
    const executors = await resolvePaymentExecutors(pool, req.tenantId, payRows);
    const out = {
      total: Number(count.n) || 0,
      rows: payRows.map(p => ({
        id: p.id, clientId: p.subscriber_id, clientName: p.client_name, clientCode: p.client_code || '', clientEmail: p.client_email || '',
        amount: Number(p.amount) || 0, currency: p.currency || 'EGP',
        paymentType: (p.payment_type || 'other').toLowerCase(), paymentMethod: p.payment_method || null,
        transactionId: p.transaction_id || null, isInstallment: !!p.is_installment,
        courseId: p.course_id || null, bundleId: p.bundle_id || null,
        courseExpected: p.course_expected != null ? Number(p.course_expected) : undefined,
        note: p.note || null, at: safeDateOnly(p.date), status: p.status || 'paid', staffId: p.staff_id || null,
        staffName: executors.get(String(p.id)) ?? p.staff_name ?? null, fromAccountNumber: p.from_account || null, senderName: p.sender_name || null,
        source: p.source || null, itemTitle: p.item_title || null, certType: p.cert_type || null,
        certId: p.certificate_request_id || null, branch: p.branch || null,
        // «راجعها الدقي»: the Dokki manager checked this desk payment against her receipts (moved here from the accounts' «مراجعة الدفعات» tab, 25 Nov 2026).
        branchReviewedBy: p.branch_reviewed_by || null,
        kind: p.kind || 'other',
      })),
    };
    // tabs=1: how many payments each group holds under the other filters, the money (in pounds) of the group asked
    // for, and what the accepted ones brought in today and this month — the accounts desk's tabs and figures.
    if (String(req.query.tabs || '') === '1') {
      const today = cairoToday();
      const egp = paymentEgpSql('p');
      const dayStart = cairoDayStartUtc(today);
      const tomorrowStart = cairoDayStartUtc(addDaysToDateOnly(today, 1));
      const monthStart = cairoDayStartUtc(`${today.slice(0, 7)}-01`);
      const [[row]] = await pool.query(
        `SELECT COALESCE(SUM(${GROUPS.pending}), 0) AS pending, COALESCE(SUM(${GROUPS.paid}), 0) AS accepted,
                COALESCE(SUM(${GROUPS.declined}), 0) AS declined,
                COALESCE(SUM(CASE WHEN ${GROUPS[status] || '1=1'} THEN ${egp} END), 0) AS groupSum,
                COALESCE(SUM(CASE WHEN ${GROUPS.paid} AND p.date >= ? AND p.date < ? THEN ${egp} END), 0) AS acceptedToday,
                COALESCE(SUM(CASE WHEN ${GROUPS.paid} AND p.date >= ? AND p.date < ? THEN ${egp} END), 0) AS acceptedMonth
           ${withoutStatus}`,
        [dayStart, tomorrowStart, monthStart, tomorrowStart, ...baseParams, ...params]);
      out.tabs = {
        pending: Number(row.pending) || 0, accepted: Number(row.accepted) || 0, declined: Number(row.declined) || 0,
        groupSumEgp: Number(row.groupSum) || 0, acceptedTodayEgp: Number(row.acceptedToday) || 0, acceptedMonthEgp: Number(row.acceptedMonth) || 0,
      };
      // The week's accepted money day by day (the desk's chart), over the person's clients whatever the filters say.
      const weekStart = cairoDayStartUtc(addDaysToDateOnly(today, -6));
      const [days] = await pool.query(
        `SELECT DATE(${sqlCairoWall('p.date')}) AS day, COALESCE(SUM(${egp}), 0) AS egp ${base} AND ${GROUPS.paid} AND p.date >= ? AND p.date < ? GROUP BY day`,
        [...baseParams, weekStart, tomorrowStart]);
      out.tabs.daily = days.map(day => ({ day: safeDateOnly(day.day), egp: Number(day.egp) || 0 }));
      // What the accepted payments came to in each currency, over the person's clients (the desk's «إيراد EGP / SAR» tiles).
      const [byCurrency] = await pool.query(`SELECT COALESCE(NULLIF(p.currency, ''), 'EGP') AS currency, COALESCE(SUM(p.amount), 0) AS total ${base} AND ${GROUPS.paid} GROUP BY 1`, baseParams);
      out.tabs.revenue = Object.fromEntries(byCurrency.map(row => [row.currency, Number(row.total) || 0]));
    }
    if (String(req.query.summary || '') === '1') {
      const today = cairoToday();
      const weekStart = addDaysToDateOnly(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
      const egp = paymentEgpSql('p');
      const paid = "(p.status = 'paid' OR p.status IS NULL)";
      const [[row]] = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN ${paid} AND p.date >= ? AND p.date < ? THEN ${egp} END), 0) AS today,
                COALESCE(SUM(CASE WHEN ${paid} AND p.date >= ? AND p.date < ? THEN ${egp} END), 0) AS week,
                COALESCE(SUM(CASE WHEN ${paid} AND p.date >= ? AND p.date < ? THEN ${egp} END), 0) AS month,
                COUNT(DISTINCT CASE WHEN ${paid} AND p.date >= ? AND p.date < ? THEN p.subscriber_id END) AS paying,
                COALESCE(SUM(p.status = 'pending'), 0) AS pendingCount,
                COALESCE(SUM(CASE WHEN p.status = 'pending' THEN ${egp} END), 0) AS pendingSum
           ${base}`,
        [cairoDayStartUtc(today), cairoDayStartUtc(addDaysToDateOnly(today, 1)),
         cairoDayStartUtc(weekStart), cairoDayStartUtc(addDaysToDateOnly(today, 1)),
         cairoDayStartUtc(`${today.slice(0, 7)}-01`), cairoDayStartUtc(addDaysToDateOnly(today, 1)),
         cairoDayStartUtc(`${today.slice(0, 7)}-01`), cairoDayStartUtc(addDaysToDateOnly(today, 1)), ...baseParams]);
      out.summary = {
        today: Number(row.today) || 0, week: Number(row.week) || 0, month: Number(row.month) || 0, paying: Number(row.paying) || 0,
        pendingCount: Number(row.pendingCount) || 0, pendingSum: Number(row.pendingSum) || 0,
      };
    }
    // rounds=1: where this rep's round starts and ends and the filter presets (today … next month). weights=1: beside each payment how many bookings its client counts as,
    // and the bookings and the accepted money of the period asked for (lib/myRounds.js). A payment not accepted is neither a booking nor collected.
    const staffId = req.staffRecord?.id || null;
    if (String(req.query.rounds || '') === '1' || String(req.query.closings || '') === '1') out.rounds = await roundPresets(pool, { tenantId: req.tenantId, staffId });
    // closings=1: the closing of each round (a sales rep) or month (anyone else) — this one and the two before (10 Dec 2026, the owner: «لازم يبقي في تقفيله لكل روند او الشهر
    // للتحصيل ... يحسب كل روند كام حجز وفلوس كام ... حجز جديد ولا تدوير ولا شهاده ولا قسط»): the accepted payments of each by kind, their money, and a rep's bookings.
    if (String(req.query.closings || '') === '1') {
      const sales = isSalesJob(req.staffRecord?.role);
      const p = out.rounds.presets;
      const ranges = sales ? [['current', p.round], ['prev', p.prevRound], ['prevPrev', p.prevPrevRound]] : [['current', p.month], ['prev', p.prevMonth], ['prevPrev', p.prevPrevMonth]];
      const egp = paymentEgpSql('p');
      out.closings = await Promise.all(ranges.map(async ([key, range]) => {
        const [kinds] = await pool.query(
          `SELECT ${kindSql('p')} AS kind, COUNT(*) AS n, COALESCE(SUM(${egp}), 0) AS egp ${base} AND ${GROUPS.paid} AND p.date >= ? AND p.date < ? GROUP BY 1`,
          [...baseParams, cairoDayStartUtc(range.from), cairoDayStartUtc(addDaysToDateOnly(range.to, 1))]);
        const byKind = Object.fromEntries(kinds.map(row => [row.kind, { n: Number(row.n) || 0, egp: Math.round((Number(row.egp) || 0) * 100) / 100 }]));
        const totalEgp = Math.round(kinds.reduce((sum, row) => sum + (Number(row.egp) || 0), 0) * 100) / 100;
        const bookings = sales && staffId ? (await bookingsInRange(pool, { tenantId: req.tenantId, staffId, from: range.from, to: range.to })).bookings : null;
        return { key, from: range.from, to: range.to, unit: sales ? 'round' : 'month', byKind, totalEgp, payments: kinds.reduce((sum, row) => sum + (Number(row.n) || 0), 0), bookings };
      }));
    }
    if (String(req.query.weights || '') === '1') {
      const egp = paymentEgpSql('p');
      // Over every filter, the status's included (10 Dec 2026, the owner: «الفلاتر ... مش بتغير حاجة»): what the list holds, what of it was accepted, what waits.
      const [[collected]] = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN ${GROUPS.paid} THEN ${egp} END), 0) AS egp, COALESCE(SUM(${GROUPS.paid}), 0) AS n, COUNT(*) AS listed, COALESCE(SUM(${egp}), 0) AS listedEgp,
                COALESCE(SUM(${GROUPS.pending}), 0) AS pending, COALESCE(SUM(CASE WHEN ${GROUPS.pending} THEN ${egp} END), 0) AS pendingEgp
           ${filtered}`, [...baseParams, ...params]);
      const cents = value => Math.round((Number(value) || 0) * 100) / 100;
      out.totals = {
        collectedEgp: cents(collected.egp), payments: Number(collected.n) || 0, listed: Number(collected.listed) || 0, listedEgp: cents(collected.listedEgp),
        pending: Number(collected.pending) || 0, pendingEgp: cents(collected.pendingEgp), bookings: null,
      };
      // Bookings are accepted payments: none under a filter for the waiting or the refused.
      if (isSalesJob(req.staffRecord?.role) && from && to && (!status || status === 'paid')) {
        const booked = await bookingsInRange(pool, { tenantId: req.tenantId, staffId, from, to });
        out.totals.bookings = booked.bookings;
        for (const row of out.rows) { const hit = booked.byPayment.get(row.id); row.bookingWeight = hit ? hit.weight : null; }
      }
    }
    res.json(out);
  } catch (e) { logger.error('[/api/staff/payments]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/staff/my-target — the signed-in employee's own target and how far they are, as their bonus is counted (lib/myTarget.js): the rounds of a sales rep,
// the month of a collector, last month's beside them. «إحصائياتي» and «أدائي» both read it. Only one's own: there is no staff id to ask for.
router.get('/api/staff/my-target', requireAuth, requireAdminOrStaff, requireSelfScope, async (req, res) => {
  try {
    const staffId = req.staffRecord?.id;
    res.set('Cache-Control', 'no-store');
    if (!staffId) return res.json({ hasTarget: false });
    res.json(await cached(`figures:my-target:${req.tenantId}:${staffId}`, 30 * 1000, () => myTargetOf({ tenantId: req.tenantId, staffId })));
  } catch (e) { logger.error('[/api/staff/my-target]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ────────────────────────────────────────────────────────────
// GET /api/staff/leads-kpis — the strip above «عملائي المحتملون» (calls today and this week, converted this month,
// open, overdue, conversion rate, money collected in pounds).
//
// The strip summed these over every lead and client of the rep, which the screen downloaded whole (37,000 leads and
// 5,000 clients with their payments on the production-scale lab) only to print seven numbers. The same figures
// from the database, over the same set: the person's own leads (leadScope) outside the imported archive, and their
// own clients' collected payments in EGP. Held 15 s and dropped by the next write like the other counters.
// ────────────────────────────────────────────────────────────
router.get('/api/staff/leads-kpis', requireAuth, requireAdminOrStaff, requirePermission('view_leads'), async (req, res) => {
  try {
    const staff = req.staffRecord;
    const may = permission => !!req.isSuperAdmin || (staff && hasPermission(staff, permission));
    const today = cairoToday();
    const key = `figures:staff-leads-kpis:${req.tenantId}:${staff?.id || req.user?.uid}:${today}`;
    const payload = await cached(key, 15 * 1000, async () => {
      const out = { totalLeads: 0, converted: 0, convertedThisMonth: 0, active: 0, overdue: 0, callsToday: 0, callsWeek: 0, collectedEgp: 0 };
      const scope = leadScope(req, 'l');
      if (!scope.none) {
        const monthStart = cairoDayStartUtc(`${today.slice(0, 7)}-01`);
        const dayStart = cairoDayStartUtc(today);
        const tomorrowStart = cairoDayStartUtc(addDaysToDateOnly(today, 1));
        const weekStart = cairoDayStartUtc(addDaysToDateOnly(today, -7));
        // The imported archive stays in its own tab, out of the rep's figures (leadSourceGroups.ts isArchiveSource).
        const live = `l.hidden=0${scope.sql} AND NOT (${ARCHIVE_SOURCE_PREFIXES.map(() => "TRIM(COALESCE(l.source, '')) LIKE ?").join(' OR ')})`;
        const p = [req.tenantId, ...scope.params, ...ARCHIVE_SOURCE_PREFIXES.map(prefix => `${prefix}%`)];
        const open = `l.status NOT IN ${TERMINAL_SQL}`;
        const [[[totals]], [[calls]]] = await Promise.all([
          pool.query(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(l.status IN ${CONVERTED_SQL}), 0) AS converted,
                    COALESCE(SUM(l.status IN ${CONVERTED_SQL} AND COALESCE(l.updated_at, l.created_at) >= ?), 0) AS convertedMonth,
                    COALESCE(SUM(${open}), 0) AS active,
                    COALESCE(SUM(${open} AND ${NEXT_FOLLOWUP} < ?), 0) AS overdue
               FROM leads l WHERE l.tenant_id=? AND ${live}`, [monthStart, today, ...p]),
          pool.query(
            `SELECT COALESCE(SUM(c.date >= ? AND c.date < ?), 0) AS today, COUNT(*) AS week
               FROM communications c JOIN leads l ON l.id=c.lead_id AND l.tenant_id=c.tenant_id
              WHERE l.tenant_id=? AND ${live} AND c.date >= ?`, [dayStart, tomorrowStart, ...p, weekStart]),
        ]);
        out.totalLeads = Number(totals.total) || 0;
        out.converted = Number(totals.converted) || 0;
        out.convertedThisMonth = Number(totals.convertedMonth) || 0;
        out.active = Number(totals.active) || 0;
        out.overdue = Number(totals.overdue) || 0;
        out.callsToday = Number(calls.today) || 0;
        out.callsWeek = Number(calls.week) || 0;
      }
      if (may('view_subscribers')) {
        const sc = staffSubscriberScope(req);
        if (!sc.none && !sc.forbidden) {
          // A seller's collected money is what he recorded himself (lib/sellerPayments.js), as on «مدفوعاتي» and his target.
          const seller = !req.isSuperAdmin && isSalesJob(staff?.role) && staff?.id;
          const [[row]] = await pool.query(
            `SELECT COALESCE(SUM(p.amount), 0) AS collected
               FROM payments p JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
              WHERE p.tenant_id=? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND (${sc.where})${seller ? ` AND ${sellerOwnSql('p')}` : ''}
                AND (p.status = 'paid' OR p.status IS NULL OR p.status = '')
                AND COALESCE(NULLIF(p.currency, ''), 'EGP') = 'EGP'`,
            [req.tenantId, ...sc.params, ...(seller ? [staff.id, staff.id] : [])]);
          out.collectedEgp = Number(row.collected) || 0;
        }
      }
      return out;
    });
    res.json(payload);
  } catch (e) { logger.error('[/api/staff/leads-kpis]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

/**
 * The population GET /api/admin/subscribers lists, as a condition on `subscribers s`: active clients, not staff, inside
 * the caller's data scope. null for a role that sees no clients. The screens that count them on the server (the Dokki
 * ones, the analytics) read the same set the lists did.
 */
function activeClientsBase(req) {
  const scope = subscriberScope(req);
  if (scope.none) return null;
  if (scope.forbidden) throw Object.assign(new Error('Staff record required'), { statusCode: 403 });
  const adminExclusions = ADMIN_EMAILS.length > 0
    ? ` AND (s.email IS NULL OR s.email NOT IN (${ADMIN_EMAILS.map(() => '?').join(',')}))`
    : '';
  return {
    where: `s.deleted_at IS NULL AND s.is_active = 1 AND (${scope.clause}) AND NOT EXISTS (
      SELECT 1 FROM staff st WHERE st.tenant_id = s.tenant_id AND st.email = s.email AND st.is_active = 1
    )${adminExclusions}`,
    params: [...scope.params, ...ADMIN_EMAILS.map(email => email.toLowerCase())],
  };
}

/**
 * These clients (already known to be the person's), shaped in full, in the order asked — for the Dokki screens, which
 * choose the clients on the server (routes/admin/dokkiclients.js) and show them a page at a time.
 */
async function loadShapedByIds(tenantId, ids) {
  if (!ids.length) return [];
  const [rows] = await pool.query(
    `SELECT s.*,
            COALESCE(ss.name, s.assigned_sales_name) AS assigned_sales_name,
            COALESCE(cs.name, s.assigned_cs_name)    AS assigned_cs_name
       FROM subscribers s
       LEFT JOIN staff ss ON ss.id = s.assigned_sales_id AND ss.tenant_id=s.tenant_id
       LEFT JOIN staff cs ON cs.id = s.assigned_cs_id AND cs.tenant_id=s.tenant_id
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.id IN (${ids.map(() => '?').join(',')})`,
    [tenantId, ...ids]
  );
  const byId = new Map(rows.map(row => [row.id, row]));
  return shapeStaffSubscribers(tenantId, ids.map(id => byId.get(id)).filter(Boolean));
}

module.exports = router;
// What the other routers of the admin module read clients with.
module.exports.staffClientTools = { warmClientFacts, activeClientsBase, loadShapedByIds, scopeCatalogue, scopeView, shapeLiteByIds, shapeStaffSubscribers, subscriberScope };
