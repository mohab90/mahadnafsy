'use strict';
/**
 * Shared "ensure a subscriber exists" step for every payment entry point.
 *
 * Root cause this closes: a customer can pay (Paymob, manual transfer proof,
 * installment) before ever having a `subscribers` row — registration only
 * creates a `users` + `leads` row (see api/routes/auth.js), and a subscriber
 * is otherwise only created when an admin manually converts a lead. Every
 * payment path used to handle this differently; payment-proofs.js got it
 * right (create-if-missing, linked to the matching lead when one exists),
 * public-orders.js's Paymob path did not (silently skipped enrollment when
 * no subscriber was found — see the LMS-01 issue backlog entry). This
 * extracts the proven logic into one function so every entry point behaves
 * the same way.
 */
const { uuidv4 } = require('./id');
const { getNextClientCode } = require('./mappers');
const { toIdentity } = require('./phoneNumber');
const { phoneVariants } = require('./subscriberIdentity');
const { findLeadByContact } = require('./leadMatching');
const { spellingsOf } = require('./phoneDuplicates');
const { isBranchDisabled } = require('./enabledBranches');
const logger = require('./logger');

// Must run inside an existing transaction on `conn` (uses FOR UPDATE locks).
// Returns { id, lead_id, branch, branch_id } — either the existing subscriber
// row or a newly-created one linked to a matching lead when found.
//
// The customer is known by an email, by their account (uid), by the client an
// order already names (subscriberId) or by their number. An email used to be
// required — and signup has asked for a number alone since WhatsApp sign-in, so
// every new customer, and every client imported from the sheets, had none:
// from 8 Sep 2026 not one order was placed on the site (19 attempts, 19 refused).
async function ensureSubscriberForOrder(conn, {
  tenantId, uid = null, subscriberId = null, email, name, phone = '', fallbackBranch = 'ONLINE_EGYPT', fallbackBranchId = null,
}) {
  const normalizedEmail = String(email || '').toLowerCase().trim();
  if (!normalizedEmail && !uid && !subscriberId && !toIdentity(phone)) {
    throw new Error('ensureSubscriberForOrder requires an identity: an email, an account, a client or a number');
  }

  // A client taken off the books (deleted_at) is still this person: their
  // number and email stay theirs in the unique keys, so looking past them made
  // a new record collide — the card capture failing after the money was taken —
  // or the payment land on a record nobody sees. They are found, and brought
  // back below. Active records first.
  const COLUMNS = 'id, lead_id, branch, branch_id, assigned_sales_id, tenant_id, deleted_at';
  let sub = null;
  if (subscriberId) {
    [[sub]] = await conn.query(
      `SELECT ${COLUMNS} FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [subscriberId, tenantId]
    );
  }
  if (!sub && normalizedEmail) {
    [[sub]] = await conn.query(
      `SELECT ${COLUMNS} FROM subscribers WHERE tenant_id=? AND (firebase_uid=? OR LOWER(TRIM(email))=?)
        ORDER BY deleted_at IS NULL DESC LIMIT 1 FOR UPDATE`,
      [tenantId, uid || '', normalizedEmail]
    );
  } else if (!sub && uid) {
    // No email: never matched on a blank one, which every email-less client shares.
    [[sub]] = await conn.query(
      `SELECT ${COLUMNS} FROM subscribers WHERE tenant_id=? AND firebase_uid=? ORDER BY deleted_at IS NULL DESC LIMIT 1 FOR UPDATE`,
      [tenantId, uid]
    );
  }
  // The number is the identity too — as it is at sign-in (lib/subscriberIdentity.js) — in every spelling it may be stored under,
  // as the client's first or second number. With an email, the client on the number is this customer when that client has no
  // email or the same one: «98% of leads have none», and a Dokki client kept as 01… who paid by card with an email used to become
  // a second client with a new code, the money and the course landing on the copy (13 Dec 2026 review). A client on the number
  // under ANOTHER email is somebody else on a shared (family) number, and is left alone below.
  const spellings = [...new Set([...phoneVariants(toIdentity(phone)), ...spellingsOf(phone)])];
  if (!sub && spellings.length) {
    const [onNumber] = await conn.query(
      `SELECT ${COLUMNS}, email FROM subscribers
        WHERE tenant_id=? AND (phone IN (?) OR phone2 IN (?))
        ORDER BY deleted_at IS NULL DESC, created_at DESC LIMIT 5 FOR UPDATE`,
      [tenantId, spellings, spellings]
    );
    const theirs = row => String(row.email || '').toLowerCase().trim();
    const match = onNumber.find(row => !normalizedEmail || !theirs(row) || theirs(row) === normalizedEmail);
    if (match) {
      const { email: held, ...found } = match;
      sub = found;
      if (normalizedEmail && !String(held || '').trim()) {
        await conn.query("UPDATE subscribers SET email=? WHERE id=? AND tenant_id=? AND (email IS NULL OR email='')", [normalizedEmail, found.id, tenantId]);
      }
    }
  }
  if (sub?.deleted_at) {
    // Paying again brings them back onto the books.
    await conn.query('UPDATE subscribers SET deleted_at=NULL, is_active=1, updated_at=NOW() WHERE id=? AND tenant_id=?', [sub.id, tenantId]);
    logger.info('[subscriber-provisioning] a deleted client paid and is back', { tenantId, subscriberId: sub.id });
    sub = { ...sub, deleted_at: null };
  }
  if (sub) {
    if (uid) await conn.query('UPDATE subscribers SET firebase_uid=COALESCE(firebase_uid,?) WHERE id=? AND tenant_id=?', [uid, sub.id, tenantId]);
    return sub;
  }

  const LEAD_COLUMNS = 'id, client_code, branch, branch_id, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name';
  let lead = null;
  if (normalizedEmail) {
    [[lead]] = await conn.query(
      `SELECT ${LEAD_COLUMNS} FROM leads WHERE tenant_id=? AND LOWER(TRIM(email))=? AND hidden=0 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [tenantId, normalizedEmail]
    );
  }
  // A lead known by its number alone — most Facebook and sheet leads carry no
  // email — is the payer's too (HIGH-06 of the 7 Oct 2026 audit): matched by
  // email only, it stayed unconverted and its rep earned nothing. A lead under
  // another address is somebody else on the same (family) number: left alone.
  if (!lead) {
    const byNumber = await findLeadByContact(conn, { tenantId, phone });
    if (byNumber) {
      const [[candidate]] = await conn.query(`SELECT ${LEAD_COLUMNS}, email FROM leads WHERE id=? LIMIT 1 FOR UPDATE`, [byNumber.id]);
      const theirs = String(candidate?.email || '').toLowerCase().trim();
      if (candidate && (!normalizedEmail || !theirs || theirs === normalizedEmail)) lead = candidate;
    }
  }
  // subscribers has UNIQUE (tenant_id, phone). This used to insert `phone || ''`
  // with the number exactly as typed, so a payment could not be recorded when
  //   * the customer gave no phone: '' is a value, and production already holds
  //     one subscriber with phone '' — every later blank collided with it; or
  //   * the number already belonged to another subscriber under a different
  //     email — the returning customer who signed up again.
  // Either way the insert failed, the transaction that marks the order paid and
  // opens the course rolled back with it, and the webhook still answered 200, so
  // Paymob never retried: money taken, nothing recorded. Found on staging by
  // signing a second capture for a phone the first had used.
  //
  // So: the identity form, NULL when there is none (NULLs never collide), and a
  // number someone else already holds is left off this record with a note for
  // staff rather than attaching the purchase to whoever owns the number — that
  // could be a different person, and the payer signed in with this email.
  const phoneKey = toIdentity(phone) || null;
  let phoneForRow = phoneKey;
  let reviewNote = null;
  if (phoneKey) {
    // Held in any spelling, as first or second number (the lookup above found it under another email).
    const [[holder]] = await conn.query(
      'SELECT id, client_code FROM subscribers WHERE tenant_id=? AND (phone IN (?) OR phone2 IN (?)) LIMIT 1 FOR UPDATE',
      [tenantId, spellings.length ? spellings : [phoneKey], spellings.length ? spellings : [phoneKey]]
    );
    if (holder) {
      phoneForRow = null;
      reviewNote = `رقم الهاتف ${phoneKey} مسجّل بالفعل للعميل ${holder.client_code || holder.id} — تم تسجيل الدفعة على هذا الحساب بدون الرقم؛ راجِع الحسابين للدمج.`;
      logger.warn('[subscriber-provisioning] phone already held by another subscriber — created without it', {
        tenantId, holderId: holder.id,
      });
    }
  }

  const newId = uuidv4();
  // The lead's own code goes on with them, as at the desk's conversion (routes/admin/leads/convert.js): one person, one code.
  let clientCode = null;
  if (lead?.client_code) {
    const [[taken]] = await conn.query('SELECT id FROM subscribers WHERE tenant_id=? AND client_code=? LIMIT 1', [tenantId, lead.client_code]);
    if (!taken) clientCode = lead.client_code;
  }
  if (!clientCode) clientCode = await getNextClientCode(conn, tenantId);
  // A lead may keep a stopped branch (lib/enabledBranches.js); a client may not be made there.
  const leadBranchOpen = lead?.branch && !(await isBranchDisabled(lead.branch, tenantId, conn));
  const branch = leadBranchOpen ? lead.branch : fallbackBranch;
  const branchId = leadBranchOpen ? (lead.branch_id || fallbackBranchId || null) : (fallbackBranchId || null);
  const insert = (phoneValue, note) => conn.query(
    `INSERT INTO subscribers
       (id, firebase_uid, client_code, lead_id, name, email, phone, branch, branch_id,
        assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name,
        notes, is_active, tenant_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,NOW())`,
    // NULL, never '': email is unique per tenant, and a second blank would collide.
    [newId, uid || null, clientCode, lead?.id || null, name || normalizedEmail.split('@')[0] || 'عميل',
     normalizedEmail || null, phoneValue, branch, branchId,
     lead?.assigned_sales_id || null, lead?.assigned_sales_name || null,
     lead?.assigned_cs_id || null, lead?.assigned_cs_name || null, note, tenantId]
  );
  try {
    await insert(phoneForRow, reviewNote);
  } catch (error) {
    // Two first-time payers with the same new number can both pass the lookup
    // above. A failed statement does not end a MySQL transaction, so the second
    // is recorded without the number instead of losing the payment.
    if (!(error && error.code === 'ER_DUP_ENTRY' && /uq_subs_tenant_phone/.test(error.message) && phoneForRow)) throw error;
    logger.warn('[subscriber-provisioning] phone taken between check and insert — created without it', { tenantId });
    await insert(null, `رقم الهاتف ${phoneForRow} سُجّل لعميل آخر في نفس اللحظة — تم تسجيل الدفعة بدون الرقم؛ راجِع للدمج.`);
  }
  return {
    id: newId,
    lead_id: lead?.id || null,
    branch,
    branch_id: branchId,
    assigned_sales_id: lead?.assigned_sales_id || null,
    tenant_id: tenantId,
  };
}

module.exports = { ensureSubscriberForOrder };
