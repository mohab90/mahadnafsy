'use strict';

/**
 * A client's name and number are the client's row (subscribers). 2 Dec 2026, the owner: «اسم العميل لو غيرته كل مكان يتغير فيه». Nine other tables carry a copy of them — the
 * lead the client was, the site account, the orders, the consultations, the inbox, the tickets, the round seats, the name on a certificate — and no edit moved any. Every route
 * that writes a client's name or number calls followClientIdentity in its own transaction, after the write; nothing else writes these copies for a linked client.
 *
 * Not followed on purpose: numbered invoices and the audit log (what was said on the day), and the paper sheet of the warehouse (as it was written on paper).
 * `before` is the row as it was: { name, phone }. A certificate's Arabic name and the sign-in number follow only where they still hold the old value, so one typed apart stands.
 */
const { matchingSpellings, toIdentity, storedPhone } = require('./phoneNumber');

/** [table, the column that names the client, name column, phone column, e-mail column] — also what tools/sync-client-identity.cjs compares. */
const COPIES = Object.freeze([
  ['orders', 'subscriber_id', 'customer_name', 'customer_phone', 'customer_email'],
  ['consultations', 'subscriber_id', 'client_name', 'client_phone', 'client_email'],
  ['inbox_threads', 'subscriber_id', 'contact_name', null, null],
  ['inbox_conversations', 'linked_subscriber_id', 'contact_name', null, null],
  ['support_tickets', 'subscriber_id', 'subscriber_name', null, 'subscriber_email'],
  ['daqqi_attendees', 'subscriber_id', 'name', 'phone', null],
  ['nps_responses', 'subscriber_id', null, null, 'subscriber_email'],
]);

const present = value => String(value ?? '').trim() !== '';

async function followClientIdentity(db, { tenantId, subscriberId, before = {} }) {
  const [[client]] = await db.query('SELECT id, name, name_ar, phone, email, lead_id, firebase_uid FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, tenantId]);
  if (!client || !present(client.name)) return;
  const nameChanged = before.name === undefined || String(before.name ?? '') !== String(client.name);
  const phoneChanged = before.phone === undefined || String(before.phone ?? '') !== String(client.phone ?? '');
  // The e-mail too (2 Dec 2026, the linkage tree): an order, a consultation, a ticket kept the one the client had on the day. An empty one never blanks a copy.
  const emailChanged = present(client.email) && (before.email === undefined || String(before.email ?? '').toLowerCase() !== String(client.email).toLowerCase());
  if (!nameChanged && !phoneChanged && !emailChanged) return;

  for (const [table, owner, nameColumn, phoneColumn, emailColumn] of COPIES) {
    const sets = []; const params = [];
    if (nameChanged && nameColumn) { sets.push(`${nameColumn}=?`); params.push(client.name); }
    if (phoneChanged && phoneColumn && present(client.phone)) { sets.push(`${phoneColumn}=?`); params.push(client.phone); }
    if (emailChanged && emailColumn) { sets.push(`${emailColumn}=?`); params.push(String(client.email).trim().toLowerCase()); }
    if (!sets.length) continue;
    await db.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE tenant_id=? AND ${owner}=?`, [...params, tenantId, client.id]);
  }
  if (client.lead_id) {
    if (nameChanged) {
      await db.query('UPDATE leads SET name=? WHERE id=? AND tenant_id=?', [client.name, client.lead_id, tenantId]);
      await db.query('UPDATE inbox_threads SET contact_name=? WHERE tenant_id=? AND lead_id=?', [client.name, tenantId, client.lead_id]);
    }
    // One number is one lead (uq_leads_tenant_phone): a number another lead holds stays with it, for the duplicates screen.
    // Held is asked by every spelling (10 Dec 2026): the client's «2010…» did not equal another lead's «10…», so the lead took a number a second lead
    // already had — 16 pairs on live. The lead keeps the number in the shape leads are stored in (storedPhone), not the client's.
    if (emailChanged) await db.query('UPDATE leads SET email=? WHERE id=? AND tenant_id=?', [String(client.email).trim().toLowerCase(), client.lead_id, tenantId]);
    if (phoneChanged && present(client.phone)) {
      const leadPhone = storedPhone(client.phone, client.branch);
      const spellings = [...new Set([leadPhone, ...matchingSpellings(client.phone)].map(value => String(value).replace(/\D/g, '')).filter(Boolean))];
      const [[holder]] = await db.query(
        'SELECT id FROM leads WHERE tenant_id=? AND id<>? AND (phone=? OR phone_digits IN (?)) LIMIT 1',
        [tenantId, client.lead_id, leadPhone, spellings.length ? spellings : ['']]);
      if (!holder) await db.query('UPDATE leads SET phone=? WHERE id=? AND tenant_id=?', [leadPhone, client.lead_id, tenantId]);
    }
  }
  if (nameChanged && present(before.name)) {
    await db.query('UPDATE subscribers SET name_ar=?, updated_at=updated_at WHERE id=? AND tenant_id=? AND name_ar=?', [client.name, client.id, tenantId, before.name]);
    await db.query('UPDATE certificate_requests SET name_ar=? WHERE tenant_id=? AND subscriber_id=? AND name_ar=?', [client.name, tenantId, client.id, before.name]);
  }
  if (!client.firebase_uid) {
    // An account the row does not point at is still the one the site opens for them, found by the e-mail (lib/subscriberLookup): its greeting kept the
    // old name (9 Dec 2026 report, item 35). Only where it holds exactly the old one — a family shares an address.
    const address = String(before.email || client.email || '').trim();
    if (nameChanged && present(before.name) && address) {
      await db.query("UPDATE users SET name=? WHERE tenant_id=? AND email=? AND name=? AND role IN ('user','client','student','customer')", [client.name, tenantId, address, before.name]);
    }
    return;
  }
  // The site account, when it is a customer's (an employee who is also a client keeps the name of their staff record).
  if (nameChanged) await db.query("UPDATE users SET name=? WHERE id=? AND tenant_id=? AND role IN ('user','client','student','customer')", [client.name, client.firebase_uid, tenantId]);
  if (phoneChanged && present(client.phone) && present(before.phone)) {
    const next = toIdentity(client.phone);
    const [[taken]] = await db.query('SELECT id FROM users WHERE tenant_id=? AND phone IN (?) AND id<>? LIMIT 1', [tenantId, [...new Set([next, ...matchingSpellings(client.phone)])], client.firebase_uid]);
    // Signing in with the number: the old one stops, the new one starts, and has to be proven again.
    if (!taken) {
      await db.query("UPDATE users SET phone=?, phone_verified_at=NULL WHERE id=? AND tenant_id=? AND role IN ('user','client','student','customer') AND phone IN (?)",
        [next, client.firebase_uid, tenantId, [...new Set([toIdentity(before.phone), ...matchingSpellings(before.phone)])]]);
    }
  }
}

/** The client a lead became, or null: their name and number are the client's to change, wherever the lead's card is edited. */
async function clientOfLead(db, { tenantId, leadId }) {
  const [[client]] = await db.query('SELECT id, name, phone, branch FROM subscribers WHERE tenant_id=? AND lead_id=? AND deleted_at IS NULL ORDER BY created_at LIMIT 1', [tenantId, leadId]);
  return client || null;
}

/** Gives a client who has no number the number just learned (an account opened for them, a message they wrote), and every copy with it. One who has a number keeps it. */
async function fillClientPhone(db, { tenantId, where, params, phone }) {
  const [[client]] = await db.query(`SELECT id, name, phone FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (phone IS NULL OR phone='') AND ${where} LIMIT 1`, [tenantId, ...params]);
  if (!client) return null;
  // A number another client carries is not given to a second one: two cards of one number are for the duplicates screen.
  const [[holder]] = await db.query('SELECT id FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND id<>? AND phone_digits IN (?) LIMIT 1', [tenantId, client.id, [...new Set([phone, ...matchingSpellings(phone)].map(value => String(value).replace(/\D/g, '')))]]);
  if (holder) return null;
  const [filled] = await db.query("UPDATE subscribers SET phone=? WHERE id=? AND tenant_id=? AND (phone IS NULL OR phone='')", [toIdentity(phone) || phone, client.id, tenantId]);
  if (!filled.affectedRows) return null;
  await followClientIdentity(db, { tenantId, subscriberId: client.id, before: { name: client.name, phone: client.phone } });
  return client.id;
}

module.exports = { COPIES, clientOfLead, fillClientPhone, followClientIdentity };
