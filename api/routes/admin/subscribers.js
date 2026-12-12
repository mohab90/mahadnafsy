'use strict';
const { isCollectionJob } = require('../../constants/permissions');
const { signerName } = require('../../lib/staffNames');
const { followClientIdentity } = require('../../lib/clientIdentityCopies');
const { IDENTITY_LOCKED, canEditClientIdentity, changesIdentity } = require('../../lib/clientIdentityRight');
const { loadHoldings, loadCertificateRequests, loadPayments, loadCompletions } = require('../../lib/clientView');
const { withOwned, takeOwned } = require('../../lib/crmColumns');
const { completeForBranch, toIdentity, phoneProblem } = require('../../lib/phoneNumber');
const { clientHoldingPhone, phoneInUse, spellingsOf, sharedPhoneSlot, recordSharedPhone } = require('../../lib/phoneDuplicates');
const { findLeadByContact } = require('../../lib/leadMatching');
const logger = require('../../lib/logger');
const { escapeHtml } = require('../../lib/html');
const crypto   = require('crypto');
const bcrypt   = require('../../lib/passwordHash');
const express  = require('express');
const router   = express.Router();
const { uuidv4 } = require('../../lib/id');
const { generateTemporaryPassword } = require('../../lib/secureCredentials');

const { pool, cacheInvalidate } = require('../../lib/db');
const { moneyOf, withItemMoney } = require('../../lib/itemMoney');
const { withMoneyItems } = require('../../lib/clientMoneyItems');
const { autoLinkAccounts } = require('../../lib/autoLinkAccounts');
const { pickCollectionOfficer, subscriberMarket } = require('../../lib/collectionDistribution');
const { mailer } = require('../../lib/email');
const { sendWhatsApp } = require('../../lib/whatsapp');
const { tryJson, sanitize, parseLimit, parseOffset, parseCrm, calcLeadScoreServer, EMAIL_RE } = require('../../lib/helpers');
// A known misspelling of a big mailbox's domain, or an address made up to fill the field.
const MISTYPED_OR_INVENTED_EMAIL = /@(gmil|gmal|gmai|gamil|gmial|gnail|gmaill|hotmial|hotmil|hotmal|yahooo|yaho|outlok|iclod)\.|@gmail\.(?!com$)|\.(con|cmo|cpm|comm)$|@(mahad|mahadnafsy|mahadnfsy|lead\.local|email\.com)/;

const { COURSE_COLS, mapCourse, getNextClientCode } = require('../../lib/mappers');
const { createNotification } = require('../../lib/notification');
const { logLeadEvent } = require('../../lib/crm');
const { transitionLead } = require('../../lib/leadState');
const { enqueueEmailSequence } = require('../../lib/emailSequence');
const { getTenantSetting } = require('../../lib/tenantSettings');
const {
  ADMIN_EMAILS, isInstituteOwner, requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, invalidateIdentity,
} = require('../../middleware/auth');
const { requireDeleteRight } = require('../../lib/deleteRights');
const { DATA_SCOPE, VALID_BRANCHES, FULL_ACCESS_ROLES, hasPermission, resolveDataScope } = require('../../constants/permissions');
const { safeIsoString } = require('../../lib/dates');
const { canBookAnyClient } = require('../../lib/bookingAccess');
const { keyset } = require('../../lib/pagination');
const { branchIdForBranch } = require('../../lib/branches');
const { movesOntoDisabledBranch, DISABLED_BRANCH_MESSAGE } = require('../../lib/enabledBranches');
const { syncCourseEntitlements } = require('../../lib/entitlements');
const { listCustomerTimeline } = require('../../lib/customerTimeline');
const { claimWhatsAppIdentity } = require('../../lib/whatsappOtp');
const { staffOwnsEmail, STAFF_EMAIL_REFUSAL } = require('../../lib/staffEmailGuard');
const { DEFAULT_SITE_URL } = require('../../lib/siteUrl');
function sendRouteError(res, err) {
  if (res.headersSent) return;
  if (err?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ error: require('../../lib/helpers').duplicateEntryMessage(err), code: 'DUPLICATE_ENTRY' });
    return;
  }
  const dbCodes = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_SERVER_LOST']);
  const status = err && dbCodes.has(err.code) ? 503 : 500;
  res.status(status).json({ error: status === 503 ? 'Database unavailable' : 'Internal server error' });
}

// A role whose data scope is every client, and customer service and the Dokki desk (lib/bookingAccess.js).
const seesEveryClient = req => Boolean(req.isSuperAdmin) || resolveDataScope(req.staffRecord, { isSuperAdmin: req.isSuperAdmin }) === 'all' || canBookAnyClient(req);

function subscriberTimelineScope(req, alias = 's') {
  const role = String(req.staffRecord?.role || '').toLowerCase();
  // The same rule that opens the client's file (GET /api/staff/client/:code): customer service opened it and could neither read nor log a contact (30 Nov 2026).
  if (seesEveryClient(req) || ['admin', 'manager', 'online_manager', 'daqqi_manager', 'tagamoa_manager'].includes(role)) {
    return { sql: '', params: [] };
  }
  // A branch's reception sees its branch's clients (Dokki, or Tagamoa beside it).
  if (role === 'reception_daqqi') return { sql: ` AND ${alias}.branch='DAQQI'`, params: [] };
  if (role === 'reception_tagamoa') return { sql: ` AND ${alias}.branch='TAGAMOA'`, params: [] };
  return {
    sql: ` AND (${alias}.assigned_sales_id=? OR ${alias}.assigned_cs_id=? OR EXISTS (
      SELECT 1 FROM leads l WHERE l.id=${alias}.lead_id AND l.tenant_id=${alias}.tenant_id
        AND (l.assigned_sales_id=? OR l.assigned_cs_id=?)
    ))`,
    params: Array(4).fill(req.staffRecord?.id || ''),
  };
}

// ── Contact with a client: who, when, how, and what was said ─────────────────
//
// «في صفحه العميل لازم يكون في هسيتوري كامل من كلمه واي تواصل تم معاه بينكتب
// مين تواصل والتاريخ والكمنت». A client's contacts lived in crm_json, written
// by saving the whole client with a longer array — no author, and a stale
// screen's save could drop a colleague's entry. They are rows in
// `communications` now (subscriber_id, staff_id), read together with the
// contacts made while they were still a lead. The crm_json copy is kept for
// the lists' «آخر تواصل» column.
const CONTACT_TYPES = { call: 'CALL', whatsapp: 'WHATSAPP', email: 'EMAIL', meeting: 'MEETING', note: 'NOTE', payment_followup: 'PAYMENT_FOLLOWUP' };

async function scopedSubscriber(req, db = pool, lock = false) {
  const scope = subscriberTimelineScope(req);
  const [[subscriber]] = await db.query(
    `SELECT s.id, s.lead_id, s.crm_json, s.phone_digits, s.email FROM subscribers s
      WHERE s.id=? AND s.tenant_id=? AND s.deleted_at IS NULL${scope.sql} LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [req.params.id, req.tenantId, ...scope.params]);
  return subscriber || null;
}

router.get('/api/staff/subscribers/:id/communications',
  requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'),
  async (req, res) => {
    try {
      const subscriber = await scopedSubscriber(req);
      if (!subscriber) {
        // A lead's file asks here with the lead's id: it answered «not found», so the file said «التواصل (0)» while the leads table counted two
        // (7 Dec 2026 live test). The lead's own contacts, under the leads' scope.
        const scope = require('../../lib/leadAccess').leadScope(req, 'l');
        const [[lead]] = await pool.query(
          `SELECT l.id FROM leads l WHERE l.id=? AND l.tenant_id=? AND l.deleted_at IS NULL${scope.sql} LIMIT 1`, [req.params.id, req.tenantId, ...scope.params]);
        if (!lead) return res.status(404).json({ error: 'Subscriber not found' });
        const [rows] = await pool.query(
          `SELECT c.id, c.type, c.date, c.notes, c.outcome, c.next_follow_up, c.direction, st.name AS staff_name
             FROM communications c LEFT JOIN staff st ON st.id=c.staff_id AND st.tenant_id=c.tenant_id
            WHERE c.tenant_id=? AND c.lead_id=? ORDER BY c.date DESC LIMIT 300`, [req.tenantId, lead.id]);
        return res.json(rows.map(row => ({
          id: row.id, type: String(row.type || 'NOTE').toLowerCase(), date: safeIsoString(row.date), notes: row.notes || '',
          outcome: row.outcome || null, nextFollowUp: safeIsoString(row.next_follow_up) || null,
          staffName: row.staff_name || null, stage: 'lead', direction: String(row.direction || 'OUT').toLowerCase(),
        })));
      }
      // «لما ادخل مش بلاقي تاريخ على سجل التواصل»: the contacts were read only through subscribers.lead_id, so a client whose lead was made apart from the
      // record (a sheet import, a second sign-up, the same person asked about again) showed an empty history while their calls sat on that lead. Every lead of the
      // same number or e-mail is the same person's history.
      const sameLeadIds = new Set(subscriber.lead_id ? [subscriber.lead_id] : []);
      const email = String(subscriber.email || '').trim().toLowerCase();
      const digits = String(subscriber.phone_digits || '');
      if (digits.length >= 7 || (email && !email.endsWith('@lead.local'))) {
        const [sameLeads] = await pool.query(
          `SELECT id FROM leads WHERE tenant_id=? AND (${digits.length >= 7 ? 'phone_digits=?' : '1=0'} OR ${email && !email.endsWith('@lead.local') ? 'LOWER(TRIM(email))=?' : '1=0'}) LIMIT 20`,
          [req.tenantId, ...(digits.length >= 7 ? [digits] : []), ...(email && !email.endsWith('@lead.local') ? [email] : [])]);
        for (const lead of sameLeads) sameLeadIds.add(lead.id);
      }
      const leadIds = [...sameLeadIds];
      const [rows] = await pool.query(
        `SELECT c.id, c.type, c.date, c.notes, c.outcome, c.next_follow_up, c.direction, c.lead_id,
                c.subscriber_id, c.created_at, st.name AS staff_name
           FROM communications c
           LEFT JOIN staff st ON st.id=c.staff_id AND st.tenant_id=c.tenant_id
          WHERE c.tenant_id=? AND (c.subscriber_id=?${leadIds.length ? ' OR c.lead_id IN (?)' : ''})
          ORDER BY c.date DESC LIMIT 300`,
        [req.tenantId, subscriber.id, ...(leadIds.length ? [leadIds] : [])]);
      const seen = new Set(rows.map(row => row.id));
      const legacy = (parseCrm(subscriber.crm_json).communications || [])
        .filter(entry => entry && entry.id && !seen.has(entry.id))
        .map(entry => ({
          id: entry.id, type: String(entry.type || 'note').toLowerCase(), date: entry.date, notes: entry.notes || '',
          outcome: entry.outcome || null, nextFollowUp: entry.nextFollowUp || null,
          staffName: entry.staffName || null, stage: 'client', direction: 'out',
        }));
      const entries = [
        ...rows.map(row => ({
          id: row.id, type: String(row.type || 'NOTE').toLowerCase(), date: safeIsoString(row.date), notes: row.notes || '',
          outcome: row.outcome || null, nextFollowUp: safeIsoString(row.next_follow_up) || null,
          staffName: row.staff_name || null, stage: row.subscriber_id ? 'client' : 'lead',
          direction: String(row.direction || 'OUT').toLowerCase(),
        })),
        ...legacy,
      ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      res.json(entries);
    } catch (error) {
      logger.error('[subscriber-communications]', error.message);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

router.post('/api/staff/subscribers/:id/communications',
  requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'),
  async (req, res) => {
    const notes = sanitize(req.body?.notes || '', 2000);
    const type = CONTACT_TYPES[String(req.body?.type || 'call').toLowerCase()];
    const outcome = sanitize(req.body?.outcome || '', 500) || null;
    // «مش لازم اكتب في التواصل مدام اخترت نتيجه»: the result says it.
    if (!notes.trim() && !outcome) return res.status(400).json({ error: 'اكتب اللي اتقال أو اختار نتيجة التواصل' });
    if (!type) return res.status(400).json({ error: 'نوع تواصل غير معروف' });
    const at = req.body?.date && !Number.isNaN(Date.parse(req.body.date)) ? new Date(req.body.date) : new Date();
    const next = req.body?.nextFollowUp && !Number.isNaN(Date.parse(req.body.nextFollowUp)) ? new Date(req.body.nextFollowUp) : null;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const subscriber = await scopedSubscriber(req, conn, true);
      if (!subscriber) { await conn.rollback(); return res.status(404).json({ error: 'Subscriber not found' }); }
      const id = uuidv4();
      await conn.query(
        `INSERT INTO communications (id, tenant_id, lead_id, subscriber_id, type, date, notes, outcome, next_follow_up, staff_id, created_at, direction)
         VALUES (?,?,?,?,?,?,?,?,?,?,NOW(),'OUT')`,
        [id, req.tenantId, null, subscriber.id, type, at, notes, outcome, next, req.staffRecord?.id || null]);
      const record = {
        id, type: type.toLowerCase(), date: at.toISOString(), notes, outcome: outcome || undefined,
        nextFollowUp: next ? next.toISOString().slice(0, 10) : undefined,
        staffId: req.staffRecord?.id || null, staffName: signerName(req),
      };
      const crm = parseCrm(subscriber.crm_json);
      crm.communications = [...(Array.isArray(crm.communications) ? crm.communications : []), record].slice(-200);
      await conn.query('UPDATE subscribers SET crm_json=? WHERE id=? AND tenant_id=?', [JSON.stringify(crm), subscriber.id, req.tenantId]);
      await conn.commit();
      const [[saved]] = await pool.query('SELECT updated_at FROM subscribers WHERE id=? AND tenant_id=?', [subscriber.id, req.tenantId]);
      res.json({ ok: true, communication: { ...record, stage: 'client', direction: 'out' }, updatedAt: safeIsoString(saved?.updated_at) });
    } catch (error) {
      await conn.rollback().catch(() => {});
      logger.error('[subscriber-communications/add]', error.message);
      res.status(500).json({ error: 'Internal server error' });
    } finally { conn.release(); }
  });

router.get('/api/staff/subscribers/:id/timeline',
  requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'),
  async (req, res) => {
    try {
      const scope = subscriberTimelineScope(req);
      const [[subscriber]] = await pool.query(
        `SELECT s.id FROM subscribers s
          WHERE s.id=? AND s.tenant_id=? AND s.deleted_at IS NULL${scope.sql} LIMIT 1`,
        [req.params.id, req.tenantId, ...scope.params]
      );
      if (!subscriber) return res.status(404).json({ error: 'Subscriber not found' });
      const timeline = await listCustomerTimeline(req.tenantId, subscriber.id, pool, { staff: true });
      const canSeeMoney = req.isSuperAdmin || hasPermission(req.staffRecord, 'view_financial');
      res.json(canSeeMoney ? timeline : timeline.map(({ amount: _amount, currency: _currency, ...event }) => event));
    } catch (error) {
      logger.error('[staff-subscriber-timeline]', error.message);
      sendRouteError(res, error);
    }
  }
);


router.get('/api/staff/client/:code', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), async (req, res) => {
  try {
    const code = req.params.code;
    const isAdminReq = !!req.isSuperAdmin || String(req.staffRecord?.role || '').toUpperCase() === 'ADMIN';
    const staffId = req.staffRecord?.id;
    // A role whose data scope is every client opens any client. The list below
    // named three roles by hand and left out customer service — scope 'all',
    // the role whose work is any caller — so every client it opened, from the
    // client database or a payment, read «ليس لديك صلاحية» and showed as
    // «العميل غير موجود».
    // Customer service and the Dokki desk also open any client's file — the one they were sent, to book it
    // (lib/bookingAccess.js). Every other role stays on its own clients, below.

    // ── 1. Try subscriber (by id or client_code) ────────────────────────────
    const [subRows] = await pool.query(
       `SELECT id, firebase_uid, client_code, lead_id, name, email, phone, phone2, branch,
       is_active, notes, client_type, client_status, market, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name,
       crm_json, name_en, national_id, nationality, created_at, updated_at
       FROM subscribers
       WHERE tenant_id=? AND deleted_at IS NULL AND is_active=1 AND (id=? OR client_code=?) LIMIT 1`, [req.tenantId, code, code]
    );
    if (subRows.length > 0) {
      const r = subRows[0];
      const crm = withOwned(withItemMoney(parseCrm(r.crm_json), await moneyOf(pool, { tenantId: req.tenantId, subscriberId: r.id })), r);
      // Access check: admin OR assigned sales OR assigned via lead
    // Access check: admin OR assigned sales OR reception_daqqi for daqqi-branch clients
      if (!isAdminReq) {
        const staffRole = (req.staffRecord?.role || '').toLowerCase();
        // Roles with full subscriber access — can see any client
        const fullAccessRoles = ['online_manager', 'daqqi_manager', 'tagamoa_manager', 'manager'];
        if (fullAccessRoles.includes(staffRole) || seesEveryClient(req)) {
          // allow full access
        } else if (staffRole === 'reception_daqqi' || staffRole === 'reception_tagamoa') {
          // a branch's reception can see any subscriber of its branch
          const ownBranch = staffRole === 'reception_tagamoa' ? 'TAGAMOA' : 'DAQQI';
          const isOwnBranch = r.branch && r.branch.toUpperCase().replace(/[-\s]/g,'_') === ownBranch;
          if (!isOwnBranch) {
            return res.status(403).json({ error: 'ليس لديك صلاحية الوصول لهذا العميل' });
          }
        } else {
          const assignedId = r.assigned_sales_id || null;
          const assignedCsId = r.assigned_cs_id || null;
          if (assignedId !== staffId && assignedCsId !== staffId) {
            // Also check via lead linkage
            if (r.lead_id) {
              const [[leadRow]] = await pool.query(
                'SELECT assigned_sales_id, assigned_cs_id FROM leads WHERE id=? AND tenant_id=? LIMIT 1',
                [r.lead_id, req.tenantId]
              );
              if (!leadRow || (leadRow.assigned_sales_id !== staffId && leadRow.assigned_cs_id !== staffId)) {
                return res.status(403).json({ error: 'ليس لديك صلاحية الوصول لهذا العميل' });
              }
            } else {
              return res.status(403).json({ error: 'ليس لديك صلاحية الوصول لهذا العميل' });
            }
          }
        }
      }
      const paymentHistory = (await loadPayments(req.tenantId, [r.id]))[r.id] || [];
      const held = (await loadHoldings(req.tenantId, [r.id]))[r.id];
      const enrolledCourseIds = held?.withBundles || [];
      const enrolledBundleIds = held?.bundleIds || [];
      const courseAccess = held?.access || {};
      const extraCertificateRequests = (await loadCertificateRequests(req.tenantId, [r.id]))[r.id] || [];
      const certificates = (await loadCompletions(req.tenantId, [r.id], { printedBy: true }))[r.id] || [];
      const clientCode = r.client_code || crm.clientCode || null;

      const rawBranch = r.branch || crm.branch || null;
      const normB = rawBranch ? rawBranch.toUpperCase().replace(/[-\s]/g,'_') : null;
      const branch = (normB && VALID_BRANCHES.has(normB)) ? normB : rawBranch;
      const subscriberRow = {
        id: r.id, name: r.name, email: r.email, phone: r.phone, phone2: r.phone2 || '',
        firebaseUid: r.firebase_uid, isActive: !!r.is_active, notes: r.notes, createdAt: r.created_at,
        ...crm, enrolledCourseIds, enrolledBundleIds, courseAccess,
        // P1: payments table is the sole source of truth for money; the stale
        // crm_json.paymentHistory fallback was proven dead (0 subscribers rely on
        // it — every one has its payments in the table) and is removed.
        clientCode, paymentHistory, certificates, extraCertificateRequests,
        branch, clientType: r.client_type || null,
        assignedSalesId: r.assigned_sales_id || null,
        assignedSalesName: r.assigned_sales_name || null,
        assignedCsId: r.assigned_cs_id || null,
        assignedCsName: r.assigned_cs_name || null,
        // «بيانات الشهادة» on the file reads these: without them a rep saved the English name and the file still said «ناقص» (24 Nov 2026).
        nameEn: r.name_en || crm.nameEn || null,
        nationalId: r.national_id || null,
        nationality: r.nationality ? String(r.nationality).toLowerCase() : null,
        updatedAt: safeIsoString(r.updated_at) || null,
        // «حالة الحساب» on the site (9 Dec 2026, lib/clientSiteAccount.js), the same the online clients' table shows.
        siteAccount: (await require('../../lib/clientSiteAccount').siteAccountStatus(pool, req.tenantId, [r.id])).get(r.id) || 'none',
      };
      return res.json({ type: 'subscriber', data: (await withMoneyItems(pool, req.tenantId, [subscriberRow]))[0] });
    }

    // ── 2. Try lead (by id or client_code) ──────────────────────────────────
    const [leadRows] = await pool.query(
      `SELECT id, client_code, name, email, phone, source, status, lead_type, branch,
       interest_level, interested_course_ids_json, enrolled_course_id, deal_value,
       assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name,
       notes, last_follow_up, next_follow_up_date, crm_json, hidden, score, created_at, updated_at
        FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND (id=? OR client_code=?) AND hidden=0 LIMIT 1`, [req.tenantId, code, code]
    );
    if (leadRows.length > 0) {
      const r = leadRows[0];
      const crm = parseCrm(r.crm_json);
      if (!isAdminReq) {
        const staffRole2 = (req.staffRecord?.role || '').toLowerCase();
        const fullAccessRoles2 = ['online_manager', 'daqqi_manager', 'tagamoa_manager', 'manager'];
        if (!fullAccessRoles2.includes(staffRole2) && !seesEveryClient(req) && r.assigned_sales_id !== staffId && r.assigned_cs_id !== staffId) {
          return res.status(403).json({ error: 'ليس لديك صلاحية الوصول لهذا العميل' });
        }
      }
      const clientCode = r.client_code || crm.clientCode || null;
      const status = (r.status || 'new').toLowerCase();
      const interestedCourseIds = tryJson(r.interested_course_ids_json, crm.interestedCourseIds || []);
      // The lead's contacts are rows in `communications`, where the leads table counts them; crm_json holds only the old ones. The file read crm_json
      // alone and said «التواصل (0)» beside a table that said two (7 Dec 2026 live test).
      const [contactRows] = await pool.query(
        `SELECT c.id, c.type, c.date, c.notes, c.outcome, c.next_follow_up, st.name AS staff_name
           FROM communications c LEFT JOIN staff st ON st.id=c.staff_id AND st.tenant_id=c.tenant_id
          WHERE c.tenant_id=? AND c.lead_id=? ORDER BY c.date DESC LIMIT 300`, [req.tenantId, r.id]);
      const contactIds = new Set(contactRows.map(row => row.id));
      const communications = [
        ...contactRows.map(row => ({
          id: row.id, type: String(row.type || 'NOTE').toLowerCase(), date: safeIsoString(row.date) || '', notes: row.notes || '',
          outcome: row.outcome || undefined, nextFollowUp: safeIsoString(row.next_follow_up) || undefined, staffName: row.staff_name || undefined,
        })),
        ...(Array.isArray(crm.communications) ? crm.communications.filter(entry => entry && !contactIds.has(entry.id)) : []),
      ];
      return res.json({ type: 'lead', data: {
        id: r.id, name: r.name, email: r.email, phone: r.phone,
        source: r.source, status, notes: r.notes, createdAt: r.created_at,
        ...crm, communications, interestedCourseIds, clientCode,
        assignedSalesId: r.assigned_sales_id || null,
        assignedSalesName: r.assigned_sales_name || null,
        clientType: r.client_type || null,
      }});
    }

    // A file that was deleted is said to be deleted (its payments still link here — 9 Dec 2026 report), not «not found».
    const [[gone]] = await pool.query('SELECT 1 AS ok FROM subscribers WHERE tenant_id=? AND (id=? OR client_code=?) AND (deleted_at IS NOT NULL OR is_active=0) LIMIT 1', [req.tenantId, code, code]);
    if (gone) return res.status(404).json({ error: 'ملف العميل ده اتمسح — دفعاته باقية في الحسابات', code: 'CLIENT_DELETED' });
    return res.status(404).json({ error: 'لم يتم العثور على العميل' });
  } catch (e) { logger.error('[route]', e.message); sendRouteError(res, e); }
});

// POST /api/staff/enrollment-welcome — create account + send welcome email + WA after staff booking
router.post('/api/staff/enrollment-welcome', requireAuth, requireAdminOrStaff, requirePermission('manage_subscribers'), async (req, res) => {
  const { email, name, courseTitle, branch, courseIds, phone } = req.body || {};
  if (!email || !name) return res.status(400).json({ error: 'email and name required' });
  const normEmail = email.toLowerCase().trim();
  if (!normEmail.includes('@')) return res.status(400).json({ error: 'invalid email' });

  const conn = await pool.getConnection();
  try {
    // A staff address never gets a customer login here (lib/staffEmailGuard.js):
    // this route creates the account AND sends its password, to a phone number
    // the caller supplies.
    if (await staffOwnsEmail(conn, req.tenantId, normEmail, ADMIN_EMAILS)) {
      return res.status(STAFF_EMAIL_REFUSAL.status).json(STAFF_EMAIL_REFUSAL.body);
    }
    const [[existing]] = await conn.execute('SELECT id FROM users WHERE tenant_id=? AND email = ? LIMIT 1', [req.tenantId, normEmail]);

    let isNew = false;
    let tempPass = '';
    if (!existing) {
      tempPass = generateTemporaryPassword();
      const hash = await bcrypt.hash(tempPass, 12);
      // With the number the temporary password is sent to: a login written without one cannot be used with it
      // (sign-in by number reads users.phone), and the client is told to do exactly that.
      const phoneForUser = await claimWhatsAppIdentity(conn, { tenantId: req.tenantId, phone: phone ? completeForBranch(phone, branch) : null });
      await conn.execute(
        // The number comes from the client's own file, typed by the desk: it is proven, and ties the account to that client (lib/autoLinkAccounts.js).
        'INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, phone_verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, IF(? IS NULL, NULL, NOW()))',
        [uuidv4(), req.tenantId, normEmail, phoneForUser, hash, (name || '').trim(), 'user', phoneForUser]
      );
      isNew = true;
    }

    const ONLINE_BRANCHES = new Set(['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD']);
    const normBranch = (branch || '').toUpperCase().replace(/[-\s]/g, '_');
    const isOnline = ONLINE_BRANCHES.has(normBranch);
    const siteUrl = DEFAULT_SITE_URL;
    // Two forms of each, because this handler writes to two kinds of channel.
    // The HTML body gets the escaped form — the name is whatever the customer
    // typed. The subject line and the WhatsApp message are plain text and get
    // the raw form: two live course titles are «… "Schema 1"» and «… "Schema 2"»,
    // and escaped they would reach a student's phone as &quot;Schema 1&quot;.
    const courseLabel = courseTitle || 'الكورس';
    const personName = (name || 'عزيزنا').trim();
    const safeTitle = escapeHtml(courseLabel);
    const safeName = escapeHtml(personName);

    const videosLine = isOnline
      ? `<div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; padding:12px 16px; margin:12px 0;">
           <p style="margin:0; color:#166534; font-weight:bold;">✅ تم تسجيلك في الكورس — يمكنك الدخول للمنصة ومتابعة المحتوى المتاح لك الآن.</p>
         </div>`
      : `<div style="background:#fefce8; border:1px solid #fde68a; border-radius:8px; padding:12px 16px; margin:12px 0;">
           <p style="margin:0; color:#854d0e;">📅 سيتم إضافة المحتوى الخاص بك خلال الموعد المحدد مع فريقنا.</p>
         </div>`;

    const passwordBlock = isNew
      ? `<div style="background:#f3f4f6; border:2px solid #7c3aed; border-radius:8px; padding:16px; text-align:center; margin:16px 0;">
           <p style="margin:0 0 6px; color:#6b7280; font-size:13px;">كلمة المرور المؤقتة</p>
           <span style="font-family:monospace; font-size:26px; font-weight:bold; color:#7c3aed; letter-spacing:4px;">${tempPass}</span>
         </div>
         <p style="color:#6b7280; font-size:13px;">يرجى تغيير كلمة المرور بعد أول تسجيل دخول من ملف حسابك.</p>`
      : `<div style="background:#f3f4f6; border:1px solid #d1d5db; border-radius:8px; padding:14px 16px; margin:16px 0;">
           <p style="margin:0 0 8px; font-weight:bold; color:#374151;">🔐 سجّل الدخول بحسابك الحالي</p>
           <p style="margin:0 0 6px; color:#6b7280; font-size:13px;">📧 ${normEmail}</p>
           <a href="${siteUrl}/login" style="display:inline-block; background:#7c3aed; color:#fff; text-decoration:none; padding:8px 20px; border-radius:6px; font-weight:bold; font-size:14px;">الدخول للمنصة →</a>
         </div>`;

    await mailer.sendMail({
      tenantId: req.tenantId,
      from: `"معهد الدراسات النفسية" <${process.env.SMTP_USER || 'info@mahadnafsy.com'}>`,
      to: normEmail,
      subject: `تم تسجيلك في ${courseLabel} — معهد الدراسات النفسية`,
      html: `
        <div dir="rtl" style="font-family:Arial,sans-serif; max-width:520px; margin:0 auto; padding:24px; border:1px solid #e5e7eb; border-radius:12px;">
          <div style="text-align:center; margin-bottom:24px;">
            <div style="width:48px; height:48px; background:#7c3aed; border-radius:8px; display:inline-flex; align-items:center; justify-content:center; color:#fff; font-size:24px; font-weight:bold;">ن</div>
            <h2 style="color:#1f2937; margin-top:12px;">معهد الدراسات النفسية</h2>
          </div>
          <p style="color:#374151;">مرحباً <strong>${safeName}</strong>،</p>
          <p style="color:#374151;">نُبشِّرك بأنه تم تسجيلك بنجاح في:</p>
          <div style="background:#f0fdf4; border:2px solid #22c55e; border-radius:8px; padding:12px 16px; margin:16px 0; text-align:center;">
            <span style="font-size:18px; font-weight:bold; color:#166534;">🎓 ${safeTitle}</span>
          </div>
          ${videosLine}
          <div style="background:#faf5ff; border:1px solid #e9d5ff; border-radius:8px; padding:12px 16px; margin:16px 0;">
            <p style="margin:0 0 6px; font-weight:bold; color:#6b21a8;">بيانات تسجيل الدخول</p>
            <p style="margin:0 0 4px; color:#374151;">📧 البريد الإلكتروني: <strong>${normEmail}</strong></p>
            <p style="margin:0; color:#374151;">🌐 الموقع: <a href="${siteUrl}" style="color:#7c3aed;">${siteUrl}</a></p>
          </div>
          ${passwordBlock}
          <p style="color:#9ca3af; font-size:12px; margin-top:24px; border-top:1px solid #e5e7eb; padding-top:12px; text-align:center;">
            معهد الدراسات النفسية — <a href="${siteUrl}" style="color:#7c3aed;">${siteUrl}</a>
          </p>
        </div>
      `,
    });

    logger.info(`[enrollment-welcome] Email sent to ${normEmail} | new=${isNew} | online=${isOnline}`);

    // WhatsApp welcome, if a number was given. It never carries the temporary
    // password: the number came from the request, not from the account, so a
    // password sent to it would go to whoever typed it. The password is in the
    // email to the account's own address, and sign-in by WhatsApp code needs
    // none.
    if (phone) {
      const waMsg = isOnline
        ? `مرحباً ${personName} 🎉\nتم تسجيلك بنجاح في: ${courseLabel}\nللدخول افتح ${siteUrl} واختر "الدخول برقم الواتساب" — هيوصلك كود على نفس الرقم.${isNew ? '\nوبيانات الدخول بالإيميل اتبعتت على بريدك.' : ''}`
        : `مرحباً ${personName} 🎉\nتم تسجيلك بنجاح في: ${courseLabel}\n📅 سيتم إضافة المحتوى خلال الموعد المحدد مع فريقنا.\n🌐 ${siteUrl}${isNew ? '\nبيانات الدخول بالإيميل اتبعتت على بريدك.' : ''}`;
      // Direct: sent from the staff member's own «ابعت ترحيب» action.
      try { await sendWhatsApp(phone, waMsg, { tenantId: req.tenantId, category: 'welcome' }); logger.info(`[enrollment-welcome] WA sent to ${phone}`); }
      catch (waErr) { logger.warn('[enrollment-welcome] WA failed:', waErr.message); }
    }

    res.json({ ok: true, newAccount: isNew });
  } catch (e) {
    logger.error('[enrollment-welcome]', e.message);
    logger.error('[route]', e.message); sendRouteError(res, e);
  } finally { conn.release(); }
});

// POST /api/admin/subscribers/:id/convert-to-lead
// Reverses an accidental/prospective subscriber conversion without allowing
// financial or learning history to be detached from its owning customer.
router.post(
  '/api/admin/subscribers/:id/convert-to-lead',
  requireAuth,
  requireAdminOrStaff,
  requirePermission('manage_subscribers'),
  requirePermission('manage_leads'),
  // Takes the client out of the client base (deleted_at), so it is a deletion
  // under the owner's rule: «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  requireDeleteRight,
  async (req, res) => {
    const conn = await pool.getConnection();
    let transactionStarted = false;
    try {
      const tenantId = req.tenantId;
      const subscriberId = req.params.id;
      await conn.beginTransaction();
      transactionStarted = true;

      const [[subscriber]] = await conn.query(
        `SELECT id, lead_id, client_code, name, email, phone, branch, branch_id,
                assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name, notes
           FROM subscribers
          WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND is_active=1
          LIMIT 1 FOR UPDATE`,
        [subscriberId, tenantId]
      );
      if (!subscriber) {
        await conn.rollback();
        transactionStarted = false;
        return res.status(404).json({ error: 'Subscriber not found' });
      }

      const [[history]] = await conn.query(
        `SELECT
           (SELECT COUNT(*) FROM payments
             WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL) AS payments_count,
           (SELECT COUNT(*) FROM enrollments
             WHERE tenant_id=? AND subscriber_id=? AND status='active') AS enrollments_count,
           (SELECT COUNT(*) FROM orders
             WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL) AS orders_count,
           (SELECT COUNT(*) FROM certificate_requests
             WHERE tenant_id=? AND subscriber_id=?) AS certificates_count`,
        [
          tenantId, subscriberId,
          tenantId, subscriberId,
          tenantId, subscriberId,
          tenantId, subscriberId,
        ]
      );
      const blockers = {
        payments: Number(history?.payments_count || 0),
        enrollments: Number(history?.enrollments_count || 0),
        orders: Number(history?.orders_count || 0),
        certificates: Number(history?.certificates_count || 0),
      };
      if (Object.values(blockers).some(Boolean)) {
        await conn.rollback();
        transactionStarted = false;
        return res.status(409).json({
          error: 'لا يمكن إعادة العميل إلى Lead لأن له سجل مالي أو تعليمي. استخدم الإيقاف/الإنهاء أو مسار الاسترداد.',
          blockers,
        });
      }

      const email = String(subscriber.email || '').trim().toLowerCase();
      const phone = String(subscriber.phone || '').trim();
      const [[existingLead]] = await conn.query(
        `SELECT id
           FROM leads
          WHERE tenant_id=?
            AND (
              id=?
              OR (? <> '' AND LOWER(TRIM(email))=?)
              OR (? <> '' AND phone=?)
            )
          ORDER BY (id=?) DESC, created_at DESC
          LIMIT 1 FOR UPDATE`,
        [tenantId, subscriber.lead_id || '', email, email, phone, phone, subscriber.lead_id || '']
      );

      const leadId = existingLead?.id || uuidv4();
      const branch = VALID_BRANCHES.has(subscriber.branch) ? subscriber.branch : 'OTHER';
      if (existingLead) {
        await conn.query(
          `UPDATE leads
              SET name=?, email=?, phone=?, status='new', hidden=0, deleted_at=NULL,
                  branch=?, branch_id=?, assigned_sales_id=?, assigned_sales_name=?,
                  assigned_cs_id=?, assigned_cs_name=?,
                  notes=COALESCE(NULLIF(?, ''), notes), updated_at=NOW()
            WHERE id=? AND tenant_id=?`,
          [
            sanitize(subscriber.name, 300), email || null, phone || null,
            branch, subscriber.branch_id || branchIdForBranch(branch),
            subscriber.assigned_sales_id || null, subscriber.assigned_sales_name || null,
            subscriber.assigned_cs_id || null, subscriber.assigned_cs_name || null,
            sanitize(subscriber.notes, 2000), leadId, tenantId,
          ]
        );
      } else {
        await conn.query(
          `INSERT INTO leads
             (id, tenant_id, client_code, name, email, phone, source, status, lead_type,
              branch, branch_id, interest_level, assigned_sales_id, assigned_sales_name,
              assigned_cs_id, assigned_cs_name, notes, hidden, crm_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'subscriber_reversal', 'new', 'COURSE',
                   ?, ?, 'MEDIUM', ?, ?, ?, ?, ?, 0, ?, NOW(), NOW())`,
          [
            leadId, tenantId, subscriber.client_code || null, sanitize(subscriber.name, 300),
            email || null, phone || null, branch, subscriber.branch_id || branchIdForBranch(branch),
            subscriber.assigned_sales_id || null, subscriber.assigned_sales_name || null,
            subscriber.assigned_cs_id || null, subscriber.assigned_cs_name || null,
            sanitize(subscriber.notes, 2000),
            JSON.stringify({ convertedBackFromSubscriberId: subscriberId, convertedBackAt: new Date().toISOString() }),
          ]
        );
      }

      await conn.query(
        `UPDATE subscribers
            SET is_active=0, deleted_at=NOW(), lead_id=?, updated_at=NOW()
          WHERE id=? AND tenant_id=?`,
        [leadId, subscriberId, tenantId]
      );
      await logLeadEvent(
        leadId,
        'subscriber_reverted',
        'تمت إعادة سجل مشترك بلا تاريخ مالي أو تعليمي إلى العملاء المحتملين',
        { subscriberId, actor: req.user?.email || 'admin' },
        tenantId,
        conn
      );

      await conn.commit();
      transactionStarted = false;
      res.json({ ok: true, leadId, subscriberId });
    } catch (error) {
      if (transactionStarted) await conn.rollback().catch(() => {});
      logger.error('[subscriber-convert-to-lead]', error.message);
      sendRouteError(res, error);
    } finally {
      conn.release();
    }
  }
);

// POST /api/admin/subscribers
router.post('/api/admin/subscribers', requireAuth, requireAdminOrStaff, requirePermission('manage_subscribers'), async (req, res) => {
  let conn;
  let transactionStarted = false;
  let identityToInvalidate = null;
  try {
    const tenantId = req.tenantId;
    const s = req.body;
    const id = s.id || uuidv4();
    // Extract base columns; store everything else in crm_json
    // NOTE: crm_json is explicitly excluded to prevent nested crm_json from being saved back
    // `let` for the base columns: a partial save (changedFields, below) takes the
    // ones it did not change from the row as it stands.
    let {
      name, email, phone, isActive, is_active, notes,
    } = s;
    // The client's second number is its own column (below), not crm_json's.
    const hasPhone2 = Object.prototype.hasOwnProperty.call(s, 'phone2');
    const {
      id: _id, name: _name, email: _email, phone: _phone, phone2: _phone2, isActive: _isActive, is_active: _isActiveRaw,
      firebaseUid, firebase_uid,
      notes: _notes, createdAt, created_at, clientCode, client_code, updatedAt: clientUpdatedAt,
      credentialUpdate,
      // What the screen actually changed, by field. See «partial» below.
      changedFields,
      crm_json: _nested_crm,
      // These projections belong to dedicated tables. Never copy a stale UI
      // snapshot back into crm_json when a staff member edits profile fields.
      paymentHistory: _paymentHistory,
      extraCertificateRequests: _certificateRequests,
      certificates: _courseCompletions,
      lectureProgress: _lectureProgress,
      // The agreed prices and «مدفوع قبل السيستم» are rows of client_item_money, changed through their own routes (lib/itemMoney.js); a screen's copy is never stored.
      customPrices: _customPrices,
      priorPaid: _priorPaid,
      ...crmData
    } = s;
    const staffRole = String(req.staffRecord?.role || '').toLowerCase();
    const canUpdateCredentials = Boolean(
      req.isSuperAdmin
      || FULL_ACCESS_ROLES.includes(staffRole)
      || staffRole === 'online_manager'
      || staffRole === 'support'
      || isInstituteOwner({ email: req.user?.email, uid: req.user?.uid, tenantId: req.tenantId })
    );
    if (credentialUpdate && !canUpdateCredentials) {
      return res.status(403).json({ error: 'Insufficient permissions to update login credentials' });
    }
    const requestedPassword = String(credentialUpdate?.newPassword || '');
    if (requestedPassword && requestedPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    // Hash before reserving a database connection. Holding a pool connection
    // during bcrypt caused login/profile updates to deadlock under concurrency.
    const requestedPasswordHash = requestedPassword ? await bcrypt.hash(requestedPassword, 12) : null;
    conn = await pool.getConnection();

    // Unwrap nested crm_json: if the payload includes a crm_json key (from old buggy code or stale loads),
    // merge it into the top-level crmData so clientStatus, transferAnswers etc. are properly saved.
    if (_nested_crm && typeof _nested_crm === 'object') {
      Object.assign(crmData, { ..._nested_crm, ...crmData });
    }
    delete crmData.paymentHistory;
    delete crmData.extraCertificateRequests;
    delete crmData.certificates;
    delete crmData.lectureProgress;
    const courseListSent = Array.isArray(crmData.enrolledCourseIds);
    const requestedCourseIds = courseListSent ? crmData.enrolledCourseIds.map(String) : [];
    const requestedCourseAccess = crmData.courseAccess || {};
    delete crmData.enrolledCourseIds;
    delete crmData.courseAccess;

    await conn.beginTransaction();
    transactionStarted = true;

    const [[foreignId]] = await conn.query('SELECT id FROM subscribers WHERE id=? AND tenant_id<>? LIMIT 1', [id, tenantId]);
    if (foreignId) return res.status(409).json({ error: 'Subscriber id is not available in this tenant' });

    // ── A partial save: only what the screen changed ─────────────────────────
    //
    // Every save used to carry the whole client as the screen last saw it, and
    // the version check refused it whenever anything had touched the row since —
    // a payment, a price, an assignment, another manager, or this screen's own
    // previous save (whose new version it dropped). «كل اكشن بعمله بيظهر خطا
    // تقريبا … الخطا بيكون اكبر لما بيشتغل من حساب مدير اخر». And had it gone
    // through, the stale copy would have overwritten those changes and re-synced
    // the course list it held — revoking a course granted meanwhile.
    //
    // With changedFields the row as it stands is the base, and only the fields
    // named are this request's. Callers that do not send it keep the old rule.
    const onlyFields = Array.isArray(changedFields) ? new Set(changedFields.map(String)) : null;
    let partial = null;
    if (onlyFields && s.id) {
      const [[currentRow]] = await conn.query(
        'SELECT name, email, phone, notes, is_active, crm_json FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
        [id, tenantId]);
      if (currentRow) partial = { row: currentRow, crm: parseCrm(currentRow.crm_json) };
    }
    const assignmentKeys = ['assignedCsId', 'assignedCsName', 'assignedCollectionId', 'assignedCollectionName', 'assignedSalesId', 'assignedSalesName'];
    // Who owns the client is its columns; a partial save moves them only when it changed them.
    const assignmentFrom = partial
      ? Object.fromEntries(assignmentKeys.filter(key => onlyFields.has(key) && key in crmData).map(key => [key, crmData[key]]))
      : crmData;
    if (partial) {
      const unchanged = key => !onlyFields.has(key);
      if (unchanged('name')) name = partial.row.name;
      if (unchanged('email')) email = partial.row.email;
      if (unchanged('phone')) phone = partial.row.phone;
      if (unchanged('notes')) notes = partial.row.notes;
      if (unchanged('isActive') && unchanged('is_active')) { isActive = Boolean(partial.row.is_active); is_active = undefined; }
      const incoming = { ...crmData };
      for (const key of Object.keys(crmData)) delete crmData[key];
      Object.assign(crmData, partial.crm);
      for (const key of onlyFields) {
        if (['name', 'email', 'phone', 'notes', 'isActive', 'is_active', 'enrolledCourseIds', 'courseAccess'].includes(key)) continue;
        if (key in incoming) crmData[key] = incoming[key];
        else delete crmData[key];
      }
      for (const key of ['paymentHistory', 'extraCertificateRequests', 'certificates', 'lectureProgress', 'enrolledCourseIds', 'courseAccess']) {
        delete crmData[key];
      }
    }
    // An existing client's name and numbers are customer service's and the administration's (lib/clientIdentityRight.js): sent different by anyone else, the save is refused;
    // sent the same, or not sent, what is on file stays and the rest of the save goes on.
    if (!canEditClientIdentity(req)) {
      const [[held]] = await conn.query('SELECT name, phone, phone2, branch FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [id, tenantId]);
      if (held) {
        const second = hasPhone2 && (!partial || onlyFields.has('phone2')) ? s.phone2 : undefined;
        if (changesIdentity(held, { name, phone, phone2: second })) return res.status(IDENTITY_LOCKED.status).json(IDENTITY_LOCKED.body);
        name = held.name; phone = held.phone;
      }
    }
    // Courses move only when the save is about courses — and names them. A save that carried no list (a name, a note, an access mode alone) was read as «no courses»
    // and closed every course the client had paid for (1 Dec 2026).
    const syncCourses = courseListSent && (!partial || onlyFields.has('enrolledCourseIds') || onlyFields.has('courseAccess'));

    // Optimistic Concurrency Check — if client sent updatedAt, verify it matches DB before overwriting.
    // A partial save is its own answer to a stale screen, so it is not refused.
    if (clientUpdatedAt && id && !partial) {
      try {
        const [[current]] = await conn.query('SELECT updated_at FROM subscribers WHERE id = ? AND tenant_id=? LIMIT 1 FOR UPDATE', [id, tenantId]);
        if (current) {
          const dbTs = safeIsoString(current.updated_at);
          const clientTs = String(clientUpdatedAt);
          // Compare truncated to seconds (DB might lose sub-second precision)
          if (dbTs.slice(0, 19) !== clientTs.slice(0, 19)) {
            return res.status(409).json({
              error: 'تعارض في البيانات — تم تعديل هذا المشترك من طرف آخر. يرجى إعادة التحميل.',
              conflict: true,
              serverUpdatedAt: dbTs,
            });
          }
        }
      } catch (_) { /* OCC check failure is non-fatal — proceed with save */ }
    }
    const active = isActive !== undefined ? isActive : (is_active !== undefined ? is_active : 1);
    // Sanitize text inputs at the system boundary
    const safeName  = sanitize(name,  300);
    const safeEmailRaw = (email || '').toLowerCase().trim().substring(0, 255);
    const safeEmail = safeEmailRaw || null; // use NULL (not '') so UNIQUE constraint allows multiple clients without email
    // Store the IDENTITY form, not the raw typing. Sanitising alone (which is
    // what this did) left '+20 10 63212089' and '01063212089' as two different
    // strings, so uq_subs_tenant_phone saw two people and the duplicate check
    // below never matched — 40 real duplicates got in that way. toIdentity()
    // collapses every spelling of one number onto a single comparable key.
    // A Saudi client's 05… gets its 966 (lib/phoneNumber.js completeForBranch).
    const safePhone = toIdentity(completeForBranch(phone, crmData.branch || s.branch)) || null; // NULL not '' so UNIQUE allows many blanks
    const safeNotes = sanitize(notes, 2000);

    // ── A new client needs a way to be reached ────────────────────────────────
    //
    // There was no check at all here, and nine subscribers on production have
    // neither a phone nor a usable email. They cannot sign in by either route,
    // cannot be sent an OTP, and cannot be contacted. One of them has no name
    // either.
    //
    // Worse than being unreachable: a contactless save used to be handed to
    // findLeadByContact, which searched `email = ''` and matched whichever lead
    // happened to have a blank email most recently — a stranger. It then marked
    // that stranger's lead converted. Fifty-six subscribers on production are
    // attached to somebody else's lead that way, and fifty-six leads are
    // recorded as converted because of it. The matcher no longer does this
    // (lib/leadMatching.js requires a real value on both sides), but nothing
    // stopped the contactless record being created in the first place.
    //
    // Enforced on creation only. The existing nine must stay editable, because
    // editing them is how the desk repairs them — a rule that locked them would
    // make the damage permanent.
    const [[existingRow]] = await conn.query(
      'SELECT id FROM subscribers WHERE id = ? AND tenant_id = ? LIMIT 1', [id, tenantId]);
    if (!existingRow) {
      // A new customer from a collection account waits for the manager to see
      // the money (routes/subscriber-payments.js keeps it as a request). This
      // route makes one outright, with no money at all.
      if (isCollectionJob(staffRole) && !req.isSuperAdmin) {
        return res.status(403).json({
          error: 'العميل الجديد من حساب التحصيل بيتسجل بحجز ودفعة، والمسئول بيراجع التحويل ويعتمده.',
          code: 'COLLECTION_BOOKING_REQUIRED',
        });
      }
      if (!safeName) {
        return res.status(400).json({ error: '\u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064a\u0644 \u0645\u0637\u0644\u0648\u0628.' });
      }
      // A phone typed for a new client has to be a number: the payment would refuse the client later (16 Nov 2026 full test).
      const badPhone = safePhone ? phoneProblem(phone, crmData.branch || s.branch) : null;
      if (badPhone) return res.status(400).json(badPhone);
      if (!safePhone && !safeEmail) {
        return res.status(400).json({ error: '\u0644\u0627 \u064a\u0645\u0643\u0646 \u062d\u0641\u0638 \u0639\u0645\u064a\u0644 \u0628\u062f\u0648\u0646 \u0631\u0642\u0645 \u0647\u0627\u062a\u0641 \u0648\u0628\u062f\u0648\u0646 \u0628\u0631\u064a\u062f \u0625\u0644\u0643\u062a\u0631\u0648\u0646\u064a. \u0644\u0627\u0632\u0645 \u0648\u0627\u062d\u062f \u0645\u0646\u0647\u0645 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644\u060c \u0648\u0625\u0644\u0627 \u0627\u0644\u0639\u0645\u064a\u0644 \u0645\u0634 \u0647\u064a\u0642\u062f\u0631 \u064a\u0633\u062c\u0651\u0644 \u062f\u062e\u0648\u0644 \u0648\u0644\u0627 \u064a\u0633\u062a\u0642\u0628\u0644 \u0623\u064a \u0631\u0633\u0627\u0644\u0629.' });
      }
    }

    // An address the desk typed without its @ or its dot (kenzymoamen944gmail.com, 2 Dec 2026) is nobody's mailbox. Saved, it became a second, dead login for the
    // client beside the one she made herself with the real address — one client under two names in «حسابات الموقع». A new or changed address must be one; an old
    // bad one already on file stays editable (that is how it is mended), but no login is made or given a password on it.
    // The same for a mistyped mailbox and an invented one (live, 2 Dec 2026: …@gmil.com beside …@gmail.com, …@mahad.com, …@lead.local — each became a second login).
    const unusable = address => !EMAIL_RE.test(address) || MISTYPED_OR_INVENTED_EMAIL.test(address);
    if ((safeEmail && unusable(safeEmail)) || requestedPassword) {
      const [[stored]] = existingRow
        ? await conn.query('SELECT LOWER(TRIM(email)) AS email FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [id, tenantId])
        : [[null]];
      const loginEmail = safeEmail || stored?.email || '';
      const changed = safeEmail && safeEmail !== (stored?.email || '');
      if ((changed && unusable(safeEmail)) || (requestedPassword && loginEmail && unusable(loginEmail))) {
        return res.status(400).json({ error: 'البريد الإلكتروني مش مكتوب صح — لازم يبقى إيميل حقيقي للعميل زي name@gmail.com (مش gmil ولا إيميل متألف)', code: 'EMAIL_INVALID' });
      }
    }

    // Auto-generate client_code if not provided — never allow a subscriber to be saved without one
    let code = clientCode || client_code || null;
    if (!code) {
      try { code = await getNextClientCode(conn, tenantId); } catch { /* handled by uniqueness validation below */ }
    }
    // ── Uniqueness checks ──────────────────────────────────────────────────────
    // Email uniqueness (subscribers table, excluding current record)
    if (safeEmail) {
      const [[emailRow]] = await conn.query(
        'SELECT id FROM subscribers WHERE tenant_id=? AND LOWER(TRIM(email))=? AND id != ? LIMIT 1', [tenantId, safeEmail, id]
      );
      if (emailRow) return res.status(409).json({
        error: `البريد الإلكتروني ${safeEmail} مسجل بالفعل لعميل آخر`,
        existingId: emailRow.id,
      });
    }
    // Phone uniqueness (excluding current record) — normalize digits before comparing
    // The second number: the same form, never the first, and never held by another client.
    const safePhone2 = hasPhone2 && (!partial || onlyFields.has('phone2'))
      ? (toIdentity(completeForBranch(s.phone2, crmData.branch || s.branch)) || null) : undefined;
    if (safePhone2 && safePhone2 === safePhone) {
      return res.status(400).json({ error: 'الرقم التاني هو نفس الرقم الأساسي — اكتب رقم مختلف أو سيبه فاضي.', code: 'PHONE2_SAME_AS_FIRST' });
    }
    // «العميل بيجيب صاحبه … نفس رقم التليفون لحسابين»: a NEW account may take a number another client holds only when a
    // member of staff names that client and says why (lib/phoneDuplicates.js sharedPhoneSlot); it is then linked.
    let sharing = null;
    const sharedAsked = s.sharedPhone && typeof s.sharedPhone === 'object' ? s.sharedPhone : null;
    if (sharedAsked && safePhone) {
      const [[already]] = await conn.query('SELECT id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [id, tenantId]);
      if (!already) {
        const verdict = await sharedPhoneSlot(conn, { tenantId, phone: safePhone, sharedWithId: String(sharedAsked.withId || ''), reason: sharedAsked.reason, relation: String(sharedAsked.relation || '') });
        if (!verdict.ok) return res.status(verdict.status).json(verdict.body);
        sharing = { ...verdict, reason: String(sharedAsked.reason).trim().slice(0, 300), relation: String(sharedAsked.relation) };
      }
    }
    // «لما بنعمل تعديل بيانات عميل بيقول الرقم مسجل قبل كدا … دا تعديل بيانات عميل»: only a number that is NEW to this file is
    // checked. A client whose number is already on their file — one of two accounts sharing a number on purpose, or an older
    // duplicate — is edited without being refused for the number they already hold.
    const [[storedNumbers]] = await conn.query('SELECT phone, phone2 FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [id, tenantId]);
    const alreadyHeld = new Set([storedNumbers?.phone, storedNumbers?.phone2].filter(Boolean).map(String));
    const numbersToCheck = (sharing ? [safePhone2] : [safePhone, safePhone2]).filter(number => number && !alreadyHeld.has(String(number)));
    const heldBy = numbersToCheck.length
      ? await clientHoldingPhone(conn, { tenantId, phones: numbersToCheck, exceptId: id })
      : null;
    if (heldBy) {
      const refusal = phoneInUse(heldBy);
      const clash = [safePhone, safePhone2].filter(Boolean).find(number => spellingsOf(number).some(spelling => spelling === heldBy.phone || spelling === heldBy.phone2)) || safePhone || safePhone2;
      return res.status(refusal.status).json({ ...refusal.body, error: `رقم الهاتف ${clash} متسجّل قبل كده للعميل ${heldBy.name || ''}${heldBy.client_code ? ` (${heldBy.client_code})` : ''} — مينفعش رقم واحد لعميلين.` });
    }
    // client_code uniqueness (excluding current record)
    if (code) {
      const [[codeRow]] = await conn.query(
        'SELECT id FROM subscribers WHERE tenant_id=? AND client_code=? AND id != ? LIMIT 1', [tenantId, code, id]
      );
      if (codeRow) {
        // Auto-generate a new unique code instead of rejecting
        try { code = await getNextClientCode(conn, tenantId); } catch { /* duplicate key will fail closed */ }
      }
    }
    // ───────────────────────────────────────────────────────────────────────────
    // Detect if this is a new insert (for auto-assign)
    const [[existingSub]] = await conn.query(
      'SELECT id, email, assigned_cs_id, branch, name, phone FROM subscribers WHERE id = ? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [id, tenantId]
    );
    const isNewSub = !existingSub;
    // Auto-assign to COLLECTION staff on new subscriber if not already assigned
    // The screens send the officer as assignedCsId — the name the lists read it
    // back under — and this read assignedCollectionId alone, so distributing
    // «محلي قديم» to collection, «تعيين مسئول» and the client page all said
    // done and changed nothing: the id went into crm_json, and the column the
    // lists read stayed empty.
    let csId   = assignmentFrom.assignedCollectionId   || assignmentFrom.assignedCsId   || null;
    let csName = assignmentFrom.assignedCollectionName || assignmentFrom.assignedCsName || null;
    if (isNewSub && !csId) {
      // By the rules on «التحصيل: التوزيع والشيتات». Nobody taking them
      // leaves them unassigned, for the distribute button to place.
      const rawMarketBranch = String(crmData.branch || '').toUpperCase().replace(/[-\s]/g, '_');
      const rep = await pickCollectionOfficer(conn, req.tenantId, {
        market: subscriberMarket({ market: crmData.market, branch: rawMarketBranch }), branch: rawMarketBranch, registeredBy: req.staffRecord?.id,
      });
      if (rep) { csId = rep.id; csName = rep.name; }
    }
    // Extract sales assignment and branch for dedicated DB columns
    const salesId   = assignmentFrom.assignedSalesId   || null;
    const salesName = assignmentFrom.assignedSalesName || null;

    // Whatever the stored copy still held (a partial save starts from it), the two maps are not the blob's.
    delete crmData.customPrices;
    delete crmData.priorPaid;
    const rawBranch = crmData.branch || null;
    const normBranch = rawBranch ? rawBranch.toUpperCase().replace(/[-\s]/g,'_') : null;
    const branchVal = (normBranch && VALID_BRANCHES.has(normBranch)) ? normBranch : null;
    // A switched-off branch takes no new clients (a client already there may still be edited, or moved away).
    if (await movesOntoDisabledBranch(branchVal, existingSub?.branch, req.tenantId, conn)) {
      return res.status(400).json({ error: DISABLED_BRANCH_MESSAGE, code: 'BRANCH_DISABLED' });
    }
    const branchIdVal = branchIdForBranch(branchVal || 'ONLINE_EGYPT');
    const VALID_CLIENT_TYPES = new Set([
      'ONLINE_LOCAL_NEW','ONLINE_LOCAL_OLD','ONLINE_SAUDI_NEW','ONLINE_SAUDI_OLD',
      'ONLINE_ABROAD','DAQQI_NEW','DAQQI_OLD','QATAMIYA',
      'LEAD_LOCAL_NEW','LEAD_LOCAL_OLD','LEAD_INTL_NEW','LEAD_INTL_OLD']);
    const rawClientType = crmData.clientType || s.client_type || null;
    const clientTypeVal = (rawClientType && VALID_CLIENT_TYPES.has(rawClientType.toUpperCase())) ? rawClientType.toUpperCase() : (rawClientType || null);
    // The client's status and market are columns, not part of the blob (lib/crmColumns.js): taken out of what is saved, and each written only when this save carried one.
    const owned = takeOwned(crmData);
    const statusCarried = Object.prototype.hasOwnProperty.call(owned.set, 'client_status');
    const marketCarried = Object.prototype.hasOwnProperty.call(owned.set, 'market');
    if (existingSub) {
      // COALESCE alone cannot express "unassign": a caller that omits the field
      // and one that explicitly sends null both arrive here as NULL, so the old
      // owner stuck forever and a subscriber left behind by a departed rep could
      // never be freed. Same defect that was just fixed on leads. Distinguish the
      // two — an explicitly present null clears, an absent key leaves it alone.
      const clearCs    = Object.prototype.hasOwnProperty.call(assignmentFrom, 'assignedCollectionId') && !assignmentFrom.assignedCollectionId;
      const clearSales = Object.prototype.hasOwnProperty.call(assignmentFrom, 'assignedSalesId') && !assignmentFrom.assignedSalesId;
      await conn.query(
        `UPDATE subscribers SET name=?, email=?, phone=?, firebase_uid=COALESCE(?,firebase_uid),
           client_code=COALESCE(client_code, ?), is_active=?, notes=COALESCE(?,notes),
           assigned_cs_id=IF(?,NULL,COALESCE(?,assigned_cs_id)),
           assigned_cs_name=IF(?,NULL,COALESCE(?,assigned_cs_name)),
           assigned_sales_id=IF(?,NULL,COALESCE(?,assigned_sales_id)),
           assigned_sales_name=IF(?,NULL,COALESCE(?,assigned_sales_name)),
           branch=COALESCE(?,branch), branch_id=COALESCE(NULLIF(?,''),branch_id),
           client_type=COALESCE(?,client_type), client_status=IF(?,?,client_status), market=IF(?,?,market), crm_json=?
         WHERE id=? AND tenant_id=?`,
        [safeName||'', safeEmail, safePhone, firebaseUid || firebase_uid || null, code, active?1:0,
         safeNotes||null,
         clearCs ? 1 : 0, csId, clearCs ? 1 : 0, csName,
         clearSales ? 1 : 0, salesId, clearSales ? 1 : 0, salesName,
         // The branch and its id move together: a save that carries no branch keeps both (it used to file a Dokki client's id under Online Egypt — 7 Dec 2026).
         branchVal, branchVal ? branchIdVal : null, clientTypeVal,
         statusCarried ? 1 : 0, owned.set.client_status ?? null, marketCarried ? 1 : 0, owned.set.market ?? null, JSON.stringify(owned.crm), id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO subscribers (id, tenant_id, firebase_uid, client_code, name, email, phone, phone_slot, phone_shared_with, is_active, notes,
           assigned_cs_id, assigned_cs_name, assigned_sales_id, assigned_sales_name, branch, branch_id, client_type, client_status, market, crm_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, tenantId, firebaseUid || firebase_uid || null, code, safeName||'', safeEmail, safePhone, sharing ? sharing.slot : 0, sharing ? sharing.primaryId : null, active?1:0,
         safeNotes||null, csId, csName, salesId, salesName, branchVal, branchIdVal, clientTypeVal, owned.set.client_status ?? null, owned.set.market ?? null, JSON.stringify(owned.crm)]
      );
      if (sharing) await recordSharedPhone(conn, { tenantId, newId: id, newName: safeName || '', sharing, actor: signerName(req) });
    }
    if (safePhone2 !== undefined) {
      await conn.query('UPDATE subscribers SET phone2=? WHERE id=? AND tenant_id=?', [safePhone2, id, tenantId]);
    }
    // Every copy of the name and the number, with the save (lib/clientIdentityCopies.js).
    if (existingSub) await followClientIdentity(conn, { tenantId, subscriberId: id, before: existingSub });
    if (credentialUpdate) {
      const currentLoginEmail = String(credentialUpdate.currentEmail || existingSub?.email || '').toLowerCase().trim();
      const nextLoginEmail = safeEmail || currentLoginEmail;
      // A customer's login is never given a staff member's address, nor taken
      // from one: staff are resolved by email alone, so doing either hands the
      // seat to whoever chose the password. See lib/staffEmailGuard.js.
      for (const address of new Set([currentLoginEmail, nextLoginEmail].filter(Boolean))) {
        if (await staffOwnsEmail(conn, tenantId, address, ADMIN_EMAILS)) {
          return res.status(STAFF_EMAIL_REFUSAL.status).json(STAFF_EMAIL_REFUSAL.body);
        }
      }
      const [[account]] = await conn.query(
        `SELECT id, email FROM users
         WHERE tenant_id=? AND (id=? OR email=?) LIMIT 1 FOR UPDATE`,
        [tenantId, id, currentLoginEmail]
      );
      if (account && nextLoginEmail && nextLoginEmail !== String(account.email || '').toLowerCase()) {
        const [[emailOwner]] = await conn.query(
          'SELECT id FROM users WHERE tenant_id=? AND email=? AND id<>? LIMIT 1',
          [tenantId, nextLoginEmail, account.id]
        );
        if (emailOwner) {
          return res.status(409).json({ error: `البريد الإلكتروني ${nextLoginEmail} مسجل بالفعل لمستخدم آخر` });
        }
      }
      if (account) {
        const credentialSets = [];
        const credentialParams = [];
        if (nextLoginEmail) {
          credentialSets.push('email=?');
          credentialParams.push(nextLoginEmail);
        }
        if (requestedPasswordHash) {
          credentialSets.push('password_hash=?');
          credentialParams.push(requestedPasswordHash);
        }
        if (credentialSets.length) {
          credentialSets.push('session_version=session_version+1');
          await conn.query(
            `UPDATE users SET ${credentialSets.join(', ')} WHERE tenant_id=? AND id=?`,
            [...credentialParams, tenantId, account.id]
          );
        }
        identityToInvalidate = { oldEmail: account.email, newEmail: nextLoginEmail };
      } else if (requestedPasswordHash && nextLoginEmail) {
        const claimedPhone = await claimWhatsAppIdentity(conn, { tenantId, phone: safePhone });
        await conn.query(
          // the client's own number from their file: proven (lib/autoLinkAccounts.js)
          `INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, phone_verified_at)
           VALUES (?, ?, ?, ?, ?, ?, 'client', IF(? IS NULL, NULL, NOW()))`,
          [id, tenantId, nextLoginEmail, claimedPhone, requestedPasswordHash, safeName || '', claimedPhone]
        );
        identityToInvalidate = { oldEmail: currentLoginEmail, newEmail: nextLoginEmail };
      }
    }
    if (syncCourses) await syncCourseEntitlements({
      tenantId,
      subscriberId: id,
      courses: requestedCourseIds.map(courseId => {
        const raw = requestedCourseAccess[courseId];
        return {
          courseId,
          accessType: typeof raw === 'object' ? raw?.mode : raw,
          lectureLimit: typeof raw === 'object' ? raw?.lectureLimit : null,
        };
      }),
      branchId: branchIdVal,
      source: 'subscriber_admin',
      actor: req.user?.email || req.staffRecord?.name || 'admin',
    }, conn);
    // Automation #3: Auto-link this subscriber to their matching lead (by phone or email)
    // Runs on both new AND existing subscribers without a lead_id — closes the "update" gap
    {
      const [[subCheck]] = await conn.query('SELECT lead_id FROM subscribers WHERE id = ? AND tenant_id=? LIMIT 1', [id, tenantId]);
      const needsLink = !subCheck?.lead_id;
      if (needsLink && (safePhone || safeEmail)) {
        // conn, not the pool: this runs inside the subscriber-save transaction
        // and must see its uncommitted rows. Matching looser than the number
        // itself marks a stranger's lead converted and adopts their id and
        // client_code — see lib/leadMatching.js.
        const matchedLead = await findLeadByContact(conn, {
          tenantId, phone: safePhone, email: safeEmail,
        });
        if (matchedLead) {
          await conn.query(
            "UPDATE subscribers SET lead_id=? WHERE id=? AND tenant_id=? AND lead_id IS NULL",
            [matchedLead.id, id, tenantId]
          );
          await followClientIdentity(conn, { tenantId, subscriberId: id });
          await transitionLead({
            tenantId, leadId: matchedLead.id, toStatus: 'converted', db: conn,
            actor: req.user?.email || req.staffRecord?.name || 'subscriber-save',
            reason: 'Subscriber linked and lead converted', metadata: { subscriberId: id },
          });
        }
      }
    }
    // Payments are never accepted through subscriber CRM JSON. Money moves only
    // through the transactional payment endpoints, which also post the journal,
    // enforce period locks and create entitlements atomically.
    // Return the server-side updatedAt so the frontend can update OCC state
    const [[savedRow]] = await conn.query('SELECT updated_at FROM subscribers WHERE id = ? AND tenant_id=? LIMIT 1', [id, tenantId]);
    const savedUpdatedAt = safeIsoString(savedRow?.updated_at) || new Date().toISOString();
    await conn.commit();
    transactionStarted = false;
    if (identityToInvalidate) {
      invalidateIdentity(tenantId, '', identityToInvalidate.oldEmail);
      invalidateIdentity(tenantId, '', identityToInvalidate.newEmail);
    }
    res.json({ ok: true, id, updatedAt: savedUpdatedAt, assignedCs: csId ? { id: csId, name: csName } : null });
    // The e-mail or number just saved may be the one an account already signs in with: they are one person (lib/autoLinkAccounts.js).
    if (safeEmail || safePhone) autoLinkAccounts(pool, { tenantId, subscriberIds: [id] }).catch(error => logger.warn('[auto-link-accounts]', error.message));
    // External notifications only start after the subscriber/enrollment transaction commits.
    if (isNewSub && safePhone) {
      setImmediate(async () => {
        try {
          const settings = await getTenantSetting('settings', { tenantId, fallback: {} });
          const welcomeMsg = settings.subscriberWelcomeMsg
            || `أهلاً ${safeName || ''} 🎉\nيسعدنا انضمامك لأسرة معهد الدراسات النفسية. سيتواصل معك فريقنا قريباً لتجهيز اشتراكك.`;
          // Queued, once per new subscriber.
          const recipient = require('../../lib/phoneNumber').toDialable(safePhone);
          if (recipient) {
            await require('../../lib/outbox').enqueue({
              channel: 'whatsapp', recipient, tenantId: req.tenantId, refType: 'subscriber', refId: id,
              dedupeKey: `subscriber-welcome:${id}`, payload: { message: welcomeMsg, category: 'welcome' },
            });
          }
        } catch (_) { /* welcome msg is best-effort */ }
      });
    }
    // Notify admins of new subscriber registration
    if (isNewSub) {
      createNotification('subscriber', '🎉 مشتركين جدد', `${safeName || 'مشترك جديد'} انضم للمنصة`, { subscriberId: id, lastName: safeName }, tenantId, null,
        { coalesceMinutes: 60, summarize: (count, data) => `${count} مشترك جديد انضموا — آخرهم ${data.lastName || 'مشترك'}` }).catch(() => {});
    }
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY' && e.message.includes('email')) {
      return res.status(409).json({ error: `البريد الإلكتروني ${req.body.email} مسجل بالفعل` });
    }
    logger.error('[route]', e.message); sendRouteError(res, e);
  } finally {
    if (transactionStarted && conn) { try { await conn.rollback(); } catch (_) {} }
    if (conn) conn.release();
  }
});

// POST /api/admin/leads
module.exports = router;
