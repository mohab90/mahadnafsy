'use strict';

/**
 * A person who signs up belongs in the client base.
 *
 * Registration used to write a login row and nothing else, so the account
 * appeared under «التسجيلات» and nowhere the desk works. Measured on
 * production: 238 of 1,764 login accounts were in neither the client database
 * nor the leads, and were not staff — people who had signed up that same day
 * among them. Nobody was going to call them, because nobody could see them.
 *
 * A signup is a potential client — a lead — until they book and pay, and that
 * is what this writes. The one routine serves both callers: the signup itself,
 * and «التسجيلات» when somebody converts a registration by hand. Two copies of
 * this would drift, and the one that drifts is the automatic one nobody reads.
 *
 * It never writes a second record for somebody already known: the shared
 * contact matcher decides that, because a phone stored as 01006627192 and one
 * typed as +201006627192 are the same person, and the campaign that found them
 * first must keep the record.
 */

const { uuidv4 } = require('./id');
const { bringBackReturningLead } = require('./leadReturn');
const { findLeadByContact } = require('./leadMatching');
const { getNextClientCode } = require('./mappers');
const { getNextSalesRep } = require('./leadAssignment');
const { branchIdForBranch, defaultDigitalBranch } = require('./branches');
const { toIdentity, matchingSpellings } = require('./phoneNumber');
const { attributionValues, fillAttributionSql } = require('./visitAttribution');

/**
 * @param {import('mysql2/promise').Connection} conn  inside the caller's transaction
 * @param {{ tenantId: string, user: { id?: string, name?: string, email?: string, phone?: string }, branch?: string }} input
 * @returns {Promise<{ created: boolean, leadId: string|null, reason?: string }>}
 */
async function ensureLeadForUser(conn, { tenantId, user, branch, attribution = null } = {}) {
  const phone = toIdentity(user?.phone) || null;
  const email = String(user?.email || '').trim().toLowerCase() || null;
  if (!phone && !email) return { created: false, leadId: null, reason: 'no contact' };

  // Already a client? Then they are not a new lead — they are further along.
  //
  // By every spelling the number is stored in (subscribers.phone_digits), not by `phone = <identity>`: 7,114 of the 14,241 clients on
  // production hold 01XXXXXXXXX and only 4,957 the bare 1XXXXXXXXX this compared with, so a client who signed in for the first time
  // was a stranger to this check and was filed a second time as a new lead «تسجيل دخول» (2 Nov 2026: «اي عميل بيعمل تسجيل دخول السيستم
  // بيحسبه كأنه عميل جديد وبيظهر كأنه مكرر»). The email is compared as typed, case and spaces aside.
  const spellings = matchingSpellings(user?.phone).filter(Boolean);
  const terms = [];
  const clientParams = [tenantId];
  if (spellings.length) { terms.push(`phone_digits IN (${spellings.map(() => '?').join(',')})`); clientParams.push(...spellings); }
  if (email) { terms.push('LOWER(TRIM(email))=?'); clientParams.push(email); }
  const [[client]] = terms.length
    ? await conn.query(`SELECT id FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (${terms.join(' OR ')}) LIMIT 1`, clientParams)
    : [[null]];
  if (client) return { created: false, leadId: null, reason: 'already a client' };

  // Hidden and archived leads count: they keep the number, and the unique key on it refused a second row, so the signup's
  // lead failed (best-effort at signup) and «تحويل إلى ليد» answered 500 for a person the desk already has.
  const existing = await findLeadByContact(conn, { tenantId, phone: user?.phone, email: user?.email, includeHidden: true });
  if (existing) {
    // The ad that brought them to sign up, on a lead that has none yet.
    if (existing.id && attribution && Object.keys(attribution).length) {
      await conn.query(`UPDATE leads SET ${fillAttributionSql()} WHERE id=? AND tenant_id=?`,
        [...attributionValues(attribution), existing.id, tenantId]);
    }
    // Signing up again with a hidden or closed lead behind the number brings it back to its rep (lib/leadReturn.js).
    const returned = await bringBackReturningLead(conn, {
      tenantId, lead: { ...existing, name: user?.name }, via: 'تسجيل حساب',
      pickRep: () => getNextSalesRep(tenantId, conn, { branch: defaultDigitalBranch(branch), lead: { source: 'تسجيل دخول', courseIds: [] } }).catch(() => null),
    });
    return { created: false, leadId: existing.id || null, reason: 'already a lead', reopened: returned.reopened };
  }

  const resolvedBranch = defaultDigitalBranch(branch);
  const leadId = uuidv4();
  const clientCode = await getNextClientCode(conn, tenantId);
  const salesRep = await getNextSalesRep(tenantId, conn, {
    branch: resolvedBranch, lead: { source: 'تسجيل دخول', courseIds: [] },
  }).catch(() => null);
  await conn.query(
    `INSERT INTO leads
       (id, tenant_id, client_code, name, email, phone, source, status, hidden,
        branch, branch_id, assigned_sales_id, assigned_sales_name,
        utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid, created_at)
     VALUES (?,?,?,?,?,?,'تسجيل دخول','new',0,?,?,?,?,?,?,?,?,?,?,?,NOW())`,
    [
      leadId, tenantId, clientCode,
      String(user?.name || '').trim() || String(user?.phone || '').trim() || 'عميل جديد',
      email, phone, resolvedBranch, branchIdForBranch(resolvedBranch),
      salesRep?.id || null, salesRep?.name || null, ...attributionValues(attribution),
    ],
  );
  void require('./metaCapi').trackSystemLead({ tenantId, leadId, name: user?.name, email, phone, channel: 'signup' });
  return { created: true, leadId };
}

/**
 * Which of these emails already belong to a lead or a client of the tenant, lowercased. The same rule as the signup above: an email is the
 * person in any letter case, a merged lead counts through the one it was merged into, and a deleted client is no longer someone known.
 * The lead import uses it so nobody comes in twice.
 */
async function knownLeadOrClientEmails(db, tenantId, emails) {
  const wanted = [...new Set((emails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
  if (!wanted.length) return new Set();
  const [rows] = await db.query(
    `SELECT LOWER(TRIM(email)) AS e FROM leads WHERE tenant_id=? AND merged_into_lead_id IS NULL AND LOWER(TRIM(email)) IN (?)
     UNION SELECT LOWER(TRIM(email)) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND LOWER(TRIM(email)) IN (?)`,
    [tenantId, wanted, tenantId, wanted]);
  return new Set(rows.map(r => r.e));
}

module.exports = { ensureLeadForUser, knownLeadOrClientEmails };
