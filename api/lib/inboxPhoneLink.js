'use strict';

/**
 * 29 Nov 2026, the owner: «اذا في رقم لازم تبحث في السيستم لو الرقم دا مسجل تربطه اتوماتك بالعميل دا». A customer who types a number in the conversation is tied to the
 * one client (else the one lead) that holds it. Only when exactly one does — two people on one number is for a person to decide — once per conversation, and said in
 * a note of the conversation, so a rep sees why and can untie it (routes/team-inbox.js).
 */

const { matchingSpellings, toIdentity } = require('./phoneNumber');
const { uuidv4 } = require('./id');

const NOTE = '🔗 اتربطت تلقائي';
const MOBILE = /^(?:(?:20|0)?1[0125]\d{8}|(?:966|0)?5\d{8})$/;

/** The phone numbers written in a message: Egyptian and Saudi mobiles, and any number written with its country code. */
function phonesIn(text) {
  const plain = String(text || '').replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660));
  const found = plain.match(/(?:\+|00)?\d(?:[ \-().]?\d){8,14}/g) || [];
  const isPhone = raw => {
    const digits = raw.replace(/\D/g, '');
    return /^(?:\+|00)/.test(raw) ? digits.length >= 10 : MOBILE.test(digits);
  };
  return [...new Set(found.filter(isPhone).map(raw => toIdentity(raw)).filter(Boolean))];
}

/** @returns {Promise<{kind: 'client'|'lead', id: string, name: string}|null>} who the conversation was tied to, or null */
async function linkThreadByPhone(db, { tenantId, threadId, texts }) {
  const phones = [...new Set([].concat(texts).flatMap(phonesIn))];
  // Two numbers in one conversation may be two people: a person decides.
  if (phones.length !== 1) return null;
  const spellings = [...new Set([phones[0], ...matchingSpellings(phones[0])])];
  const [[thread]] = await db.query('SELECT id, lead_id, subscriber_id FROM inbox_threads WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, threadId]);
  if (!thread || thread.subscriber_id) return null;
  // A conversation whose own lead somebody already works stays where it is.
  const [[own]] = thread.lead_id ? await db.query('SELECT hidden FROM leads WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, thread.lead_id]) : [[]];
  if (own && !Number(own.hidden)) return null;
  // Tied once already (and perhaps untied by a rep): never again behind their back.
  const [[done]] = await db.query('SELECT 1 AS yes FROM inbox_notes WHERE tenant_id=? AND thread_id=? AND body LIKE ? LIMIT 1', [tenantId, threadId, `${NOTE}%`]);
  if (done) return null;
  const [clients] = await db.query(
    'SELECT id, name FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (phone IN (?) OR phone2 IN (?)) LIMIT 2', [tenantId, spellings, spellings]);
  if (clients.length > 1) return null;
  let target = clients[0] ? { kind: 'client', ...clients[0] } : null;
  if (!target) {
    const [leads] = await db.query(
      'SELECT id, name FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND merged_into_lead_id IS NULL AND hidden=0 AND id<>? AND phone_digits IN (?) LIMIT 2',
      [tenantId, thread.lead_id || '', spellings]);
    if (leads.length !== 1) return null;
    target = { kind: 'lead', ...leads[0] };
  }
  const column = target.kind === 'client' ? 'subscriber_id' : 'lead_id';
  await db.query(`UPDATE inbox_threads SET ${column}=? WHERE tenant_id=? AND id=?`, [target.id, tenantId, threadId]);
  await db.query('INSERT INTO inbox_notes (id, tenant_id, thread_id, staff_id, body) VALUES (?,?,?,NULL,?)',
    [uuidv4(), tenantId, threadId, `${NOTE} بـ${target.kind === 'client' ? 'العميل' : 'الليد'} ${target.name} — الرقم مكتوب في المحادثة`]);
  return target;
}

module.exports = { NOTE, linkThreadByPhone, phonesIn };
