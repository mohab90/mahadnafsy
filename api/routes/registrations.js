'use strict';
const { isCollectionJob, isSalesJob } = require('../constants/permissions');
/**
 * "التسجيلات" (Registrations) — accounts created by self-service signup
 * (/api/user/signup) that staff haven't triaged yet.
 *
 * Registration used to auto-create a lead for every signup, so a self-
 * registered customer was immediately a "potential client" whether or not
 * they ever meant to be one. This gives staff a real third bucket — neither
 * a lead nor an online client — with two explicit outcomes: promote to a
 * paying-track online client (subscriber), or send to the CRM as a lead.
 * A signup now creates a lead through lib/registrationLead.js — the same
 * routine the convert button below uses — so this queue is what is left to
 * triage rather than the only place a self-registration exists.
 */
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { getNextClientCode } = require('../lib/mappers');
const { phoneIdentityClause, findLeadByContact } = require('../lib/leadMatching');
const { transitionLead } = require('../lib/leadState');
const { ensureLeadForUser } = require('../lib/registrationLead');
const { branchIdForBranch } = require('../lib/branches');
const { normalizeBranch, isBranch } = require('../constants/branches');
const { isBranchDisabled, DISABLED_BRANCH_MESSAGE } = require('../lib/enabledBranches');
const { toIdentity } = require('../lib/phoneNumber');

/**
 * The branch a registration is being converted into, validated against the enum.
 *
 * Both conversion routes took whatever string the body carried straight into the
 * insert and into branchIdForBranch. subscribers.branch is an enum, so a typo
 * either errored as an opaque 500 or landed empty — and an empty branch is
 * invisible: العملاء الأونلاين and the الدقي round picker both select on branch,
 * so the conversion would report success and the customer would appear on
 * neither screen.
 *
 * It is also the field that decides which screen a converted client belongs to,
 * which is what makes DAQQI a legitimate destination here and not only online.
 * Returns null when the caller named a branch that does not exist, so the route
 * can say so instead of writing it.
 */
function requestedBranch(body) {
  if (!namedBranch(body)) return 'ONLINE_EGYPT';
  const branch = normalizeBranch(body.branch);
  return branch && isBranch(branch) ? branch : null;
}
const namedBranch = body => !(body?.branch === undefined || body?.branch === null || body?.branch === '');

/** The online branch a phone number points to when the desk named none (QA 58): an Egyptian mobile is ONLINE_EGYPT, a Saudi one ONLINE_SAUDI,
 *  any other ONLINE_ABROAD. This was ONLINE_EGYPT for everyone, a Saudi client included, from «قاعدة العملاء»'s buttons. */
function onlineBranchForPhone(phone) {
  const origin = originForPhone(phone);
  if (!origin || origin === 'محلي') return 'ONLINE_EGYPT';
  return /^966/.test(toIdentity(phone)) ? 'ONLINE_SAUDI' : 'ONLINE_ABROAD';
}

const normEmail = (v) => (v || '').toString().trim().toLowerCase() || null;
const normPhone = (v) => (v || '').toString().replace(/[^0-9]/g, '') || null;

// Same pattern lib/phoneNumber.js strips the Egyptian country code against —
// a bare 10-digit local mobile means "registered from Egypt"; anything else
// (a number that kept its own country code) means abroad. Best-effort only:
// a VPN or a Saudi-based Egyptian expat typing their EG number will read as
// "محلي" either way, since a phone number is the only signal a self-
// registration carries. Good enough to pre-sort which branch bucket
// (ONLINE_EGYPT vs ONLINE_ABROAD/ONLINE_SAUDI) staff should default to.
const EG_MOBILE_NATIONAL = /^1[0125]\d{8}$/;
function originForPhone(phone) {
  const identity = toIdentity(phone);
  if (!identity) return null;
  return EG_MOBILE_NATIONAL.test(identity) ? 'محلي' : 'دولي';
}

// A registration is "untriaged" as long as nothing links this account to
// either an online client (subscribers) or a CRM lead (leads) yet — by
// whichever identity it actually has, since a self-registered account may
// carry an email, a phone, or both.
//
// This used to be one query with two correlated NOT EXISTS subqueries, each
// comparing LOWER(TRIM(...)) / REGEXP_REPLACE(...) against an indexed
// column — wrapping an indexed column in a function defeats the index, so
// every row of `users` drove a near-full scan of `leads` and `subscribers`
// (6.6s against a users table of only ~1,500 rows). Loading the claimed
// identifiers once as JS Sets and filtering in memory turns that into three
// flat, fully-indexed queries — the actual matching cost is now O(1) per
// user instead of O(leads + subscribers) per user.
// Every account is read (MED-15): the newest 2,000 were, then the first 500
// unclaimed shown — a quiet cut once the site passed 2,000 accounts (1,726 on
// 7 Oct 2026). The rows are four short columns; the leads and clients beside
// them were always read whole.
// The leads are not read whole any more: this asked for the email and phone of EVERY lead (600,000 rows, tens of megabytes
// through Node) on each open of «التسجيلات», to learn about the few hundred accounts still unclaimed. The accounts' own numbers
// and addresses are looked up instead, on idx_leads_tenant_phone_digits and the email index, in chunks of 500.
const LEAD_LOOKUP_CHUNK = 500;
async function leadIdentitiesAmong(tenantId, phones, emails) {
  const found = { phones: new Set(), emails: new Set() };
  for (let i = 0; i < phones.length; i += LEAD_LOOKUP_CHUNK) {
    const [rows] = await pool.query(
      'SELECT phone_digits FROM leads WHERE tenant_id=? AND phone_digits IN (?)', [tenantId, phones.slice(i, i + LEAD_LOOKUP_CHUNK)]);
    for (const row of rows) found.phones.add(String(row.phone_digits));
  }
  for (let i = 0; i < emails.length; i += LEAD_LOOKUP_CHUNK) {
    const [rows] = await pool.query(
      'SELECT email FROM leads WHERE tenant_id=? AND email IN (?)', [tenantId, emails.slice(i, i + LEAD_LOOKUP_CHUNK)]);
    for (const row of rows) found.emails.add(normEmail(row.email));
  }
  return found;
}

router.get('/api/admin/registrations', requireAuth, requireAdminOrStaff, requirePermission('view_registrations'), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const [usersResult, subsResult, staffResult] = await Promise.all([
      pool.query(
        `SELECT id, email, phone, name, created_at FROM users
          WHERE tenant_id=? AND is_active=1 ORDER BY created_at DESC`,
        [tenantId]
      ),
      pool.query(
        `SELECT firebase_uid, email, phone FROM subscribers WHERE tenant_id=?`,
        [tenantId]
      ),
      // Employees are users too — a staff login is a users row like any other,
      // so every manager, rep and collection officer sat in this queue as an
      // untriaged registration, beside the buttons that convert a registration
      // into an online client or delete it outright. Fifteen of them, including
      // all three managers.
      pool.query(
        `SELECT email, phone FROM staff WHERE tenant_id=? AND deleted_at IS NULL`,
        [tenantId]
      ),
    ]);
    const [users] = usersResult;
    const [subs] = subsResult;
    const [staffRows] = staffResult;

    const claimedUids = new Set(subs.map(s => s.firebase_uid).filter(Boolean));
    const claimedEmails = new Set([
      ...subs.map(s => normEmail(s.email)).filter(Boolean),
      ...staffRows.map(s => normEmail(s.email)).filter(Boolean),
    ]);
    const claimedPhones = new Set([
      ...subs.map(s => normPhone(s.phone)).filter(Boolean),
      ...staffRows.map(s => normPhone(s.phone)).filter(Boolean),
    ]);
    const claimedByClientOrStaff = u => {
      if (claimedUids.has(u.id)) return true;
      const email = normEmail(u.email);
      if (email && claimedEmails.has(email)) return true;
      const phone = normPhone(u.phone);
      return Boolean(phone && claimedPhones.has(phone));
    };
    const open = users.filter(u => !claimedByClientOrStaff(u));

    // Archived leads count as known too (no hidden filter). Matching only hidden=0 put every
    // registration whose lead had been archived back at the top of this
    // queue as if it were new: 202 rows where 94 needed action, so 108 were
    // dismissed work reappearing, and converting one would have created a
    // second lead for someone a colleague had deliberately archived.
    //
    // lib/reconcileChecks.js settled this question already — its own comment
    // records the same hidden=0 comparison inflating its count from 53 to
    // 173 — and this is the same question, so it gets the same answer.
    const leadHas = await leadIdentitiesAmong(
      tenantId,
      [...new Set(open.map(u => normPhone(u.phone)).filter(Boolean))],
      [...new Set(open.map(u => normEmail(u.email)).filter(Boolean))],
    );
    const rows = open.filter(u => {
      const email = normEmail(u.email);
      if (email && leadHas.emails.has(email)) return false;
      const phone = normPhone(u.phone);
      if (phone && leadHas.phones.has(phone)) return false;
      return true;
    }).map(u => ({ ...u, origin: originForPhone(u.phone) }));

    res.json(rows);
  } catch (error) {
    logger.error('[registrations/list]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/api/admin/registrations/:userId/convert-online', requireAuth, requireAdminOrStaff, requirePermission('manage_registrations'), async (req, res) => {
  // A customer added from a collection account waits for the manager to see
  // the money (lib/subscriberRequests.js); this makes one with none.
  if (isCollectionJob(req.staffRecord?.role)) {
    return res.status(403).json({ error: 'العميل الجديد من حساب التحصيل بيتسجل بحجز ودفعة بيراجعها المسئول', code: 'COLLECTION_BOOKING_REQUIRED' });
  }
  const conn = await pool.getConnection();
  try {
    const tenantId = req.tenantId;
    const { userId } = req.params;
    const asked = namedBranch(req.body) ? requestedBranch(req.body) : undefined;
    if (asked === null) return res.status(400).json({ error: 'فرع غير معروف' });
    await conn.beginTransaction();
    const [[user]] = await conn.query(
      'SELECT id, email, phone, name FROM users WHERE id=? AND tenant_id=? AND is_active=1 LIMIT 1 FOR UPDATE',
      [userId, tenantId]
    );
    if (!user) { await conn.rollback(); return res.status(404).json({ error: 'Registration not found' }); }
    // Same comparison as the lead side, for the same reason. This one was worse:
    // `phone=?` compared the stored string with the account's string, so any
    // difference in how the number was written — a country code, a space —
    // meant an existing client was not found and a second record was created.
    // The NULL-guard on email let one empty address match another besides.
    const phoneClause = phoneIdentityClause(user.phone);
    const cleanEmail = String(user.email || '').trim();
    const terms = ['firebase_uid=?'];
    const values = [userId];
    if (cleanEmail) { terms.push('LOWER(TRIM(email))=LOWER(?)'); values.push(cleanEmail.toLowerCase()); }
    if (phoneClause) { terms.push(phoneClause.sql); values.push(...phoneClause.params); }
    const [[existing]] = await conn.query(
      `SELECT id FROM subscribers WHERE tenant_id=? AND (${terms.join(' OR ')}) LIMIT 1`,
      [tenantId, ...values]
    );
    if (existing) { await conn.rollback(); return res.status(409).json({ error: 'Already an online client' }); }
    const subscriberId = uuidv4();
    // The person's lead, by their number (any spelling) or email: the client takes its code when no client holds it,
    // is linked to it, and the lead is converted (as at the desk's conversion, routes/admin/leads/convert.js). This
    // opened the client with a new code and left the lead open and unlinked (13 Dec 2026, the owner: one person, one
    // code, linked across the system).
    const theirLead = await findLeadByContact(conn, { tenantId, phone: user.phone, email: cleanEmail, includeHidden: true });
    let clientCode = null;
    let leadRow = null;
    if (theirLead?.id) {
      [[leadRow]] = await conn.query(
        'SELECT client_code, branch, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name FROM leads WHERE tenant_id=? AND id=?', [tenantId, theirLead.id]);
      if (leadRow?.client_code) {
        const [[taken]] = await conn.query('SELECT id FROM subscribers WHERE tenant_id=? AND client_code=? LIMIT 1', [tenantId, leadRow.client_code]);
        if (!taken) clientCode = leadRow.client_code;
      }
    }
    if (!clientCode) clientCode = await getNextClientCode(conn, tenantId);
    // The branch the desk chose; else the lead's own; else the one the number points to (QA 58).
    const leadBranch = leadRow?.branch ? normalizeBranch(leadRow.branch) : null;
    const branch = asked || (leadBranch && isBranch(leadBranch) ? leadBranch : onlineBranchForPhone(user.phone));
    if (await isBranchDisabled(branch, tenantId, conn)) {
      await conn.rollback();
      return res.status(400).json({ error: DISABLED_BRANCH_MESSAGE, code: 'BRANCH_DISABLED' });
    }
    // Its owner: the lead's rep (as at the desk's conversion, routes/admin/leads/convert.js); with none, the sales rep converting it. A client
    // with no owner fell outside the rep's own list, so «تعذّر فتح العميل» and the client was gone from the rep who had just opened it (QA 58).
    const converter = isSalesJob(req.staffRecord?.role) && req.staffRecord?.id ? req.staffRecord : null;
    const salesId = leadRow?.assigned_sales_id || converter?.id || null;
    const salesName = leadRow?.assigned_sales_id ? (leadRow.assigned_sales_name || null) : (converter?.name || null);
    // is_active=1. This used to insert 0, and the online-clients list drops
    // anything inactive (`if (s.isActive === false) return false`) — so the
    // conversion reported success and the customer then appeared nowhere.
    // Converting is already a deliberate staff action; there is nothing left to
    // gate behind an inactive flag.
    //
    // client_status='active' for the same reason: the view tabs in
    // OnlineClientsTab switch on it, and a row with no status falls through
    // every named tab. (A column since 5 Nov 2026, not a key of the blob.)
    await conn.query(
      `INSERT INTO subscribers
         (id, firebase_uid, client_code, lead_id, name, email, phone, branch, branch_id, is_active, tenant_id, created_at, client_status, crm_json, source,
          assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name)
       VALUES (?,?,?,?,?,?,?,?,?,1,?,NOW(),'active',?,?,?,?,?,?)`,
      // NULL, never '': uq_subs_tenant_phone lets any number of NULLs through
       // and exactly one ''. With one blank already stored, every registration
       // without a phone failed here — six times in the August logs.
       [subscriberId, userId, clientCode, theirLead?.id || null, (user.name || '').trim() || null, user.email, toIdentity(user.phone) || null,
       branch, branchIdForBranch(branch), tenantId,
       JSON.stringify({ convertedFromRegistrationId: userId, convertedAt: new Date().toISOString() }),
       'تسجيل موقع', salesId, salesName, leadRow?.assigned_cs_id || null, leadRow?.assigned_cs_name || null]
    );
    if (theirLead?.id && theirLead.status !== 'converted') {
      await transitionLead({
        tenantId, leadId: theirLead.id, toStatus: 'converted', db: conn,
        actor: req.user?.email || 'admin',
        reason: `Site registration converted to online client: ${clientCode}`,
        metadata: { subscriberId, fromRegistration: userId },
      });
    }
    await conn.commit();
    logger.info(`[registrations] converted ${userId} to online client ${subscriberId}`);
    res.json({ ok: true, subscriberId });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[registrations/convert-online]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
  }
});

router.post('/api/admin/registrations/:userId/convert-lead', requireAuth, requireAdminOrStaff, requirePermission('manage_registrations'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const tenantId = req.tenantId;
    const { userId } = req.params;
    const branch = requestedBranch(req.body);
    if (!branch) return res.status(400).json({ error: 'فرع غير معروف' });
    await conn.beginTransaction();
    const [[user]] = await conn.query(
      'SELECT id, email, phone, name FROM users WHERE id=? AND tenant_id=? AND is_active=1 LIMIT 1 FOR UPDATE',
      [userId, tenantId]
    );
    if (!user) { await conn.rollback(); return res.status(404).json({ error: 'Registration not found' }); }
    // The shared matcher, not a second attempt at the same comparison.
    //
    // This used to strip non-digits from the stored phone and compare it with
    // the account's phone exactly as typed, so 01006627192 never met
    // +201006627192 and the same person was written down twice: once by the
    // campaign that found them, once by their own signup. Six live pairs — the
    // marketing lead sitting at "new" beside a "converted" duplicate. Its
    // NULL-guard on email also let one empty address match another, which is
    // the bug already documented at routes/admin/subscribers.js:606.
    // The same routine the signup itself uses — see lib/registrationLead.js.
    // Converting by hand and converting on signup were two copies of this, and
    // the copy nobody reads is the one that drifts.
    const outcome = await ensureLeadForUser(conn, { tenantId, user, branch });
    // A lead that was hidden or closed and has now come back is a change worth keeping: it is committed, not rolled back.
    if (!outcome.created && outcome.reopened) {
      await conn.commit();
      return res.json({ ok: true, leadId: outcome.leadId, reopened: true });
    }
    if (!outcome.created) {
      await conn.rollback();
      return res.status(409).json({ error: outcome.reason === 'already a client' ? 'Already a client' : 'Already a lead' });
    }
    const leadId = outcome.leadId;
    await conn.commit();
    logger.info(`[registrations] converted ${userId} to lead ${leadId}`);
    res.json({ ok: true, leadId });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[registrations/convert-lead]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
  }
});

// DELETE /api/admin/registrations/:userId — discard a registration outright
// (spam signups, wrong numbers, duplicates typed twice). Re-checks it is
// still untriaged under the same rules as the list query before deleting —
// never delete a users row that a lead or subscriber now depends on.
router.delete('/api/admin/registrations/:userId', requireAuth, requireAdminOrStaff, requirePermission('manage_registrations'), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const { userId } = req.params;
    const [[user]] = await pool.query(
      'SELECT id, email, phone FROM users WHERE id=? AND tenant_id=? LIMIT 1',
      [userId, tenantId]
    );
    if (!user) return res.status(404).json({ error: 'Registration not found' });
    const [[claimed]] = await pool.query(
      `SELECT
         (SELECT 1 FROM subscribers s WHERE s.tenant_id=? AND (s.firebase_uid=?
            OR (? IS NOT NULL AND LOWER(TRIM(s.email))=LOWER(TRIM(?)))
            OR (? IS NOT NULL AND s.phone=?)) LIMIT 1) AS has_subscriber,
         (SELECT 1 FROM leads l WHERE l.tenant_id=?
            AND ((? IS NOT NULL AND LOWER(TRIM(l.email))=LOWER(TRIM(?)))
              OR (? IS NOT NULL AND REGEXP_REPLACE(l.phone,'[^0-9]','')=?)) LIMIT 1) AS has_lead`,
      [tenantId, userId, user.email, user.email, user.phone, user.phone,
       tenantId, user.email, user.email, user.phone, user.phone]
    );
    // An archived lead counts as claimed here too: the person is known, and a
    // login belonging to someone a colleague already triaged is not this
    // route's to delete. The listing above uses the same definition.
    if (claimed.has_subscriber || claimed.has_lead) {
      return res.status(409).json({ error: 'الحساب ده اتحوّل بالفعل، مينفعش يتحذف من هنا' });
    }
    await pool.query('DELETE FROM users WHERE id=? AND tenant_id=?', [userId, tenantId]);
    logger.info(`[registrations] deleted untriaged registration ${userId}`);
    res.json({ ok: true });
  } catch (error) {
    logger.error('[registrations/delete]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
