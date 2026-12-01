'use strict';

const { latestContacts } = require('./clientContacts');
/**
 * 29 Nov 2026, the owner: «كل زر ادوس عليه يتحفظ تاريخ التغير ومين نفذه». Every status a certificate is moved to — a request of the desk or a certificate of the warehouse
 * sheet — is one row of certificate_status_changes (migration 456): from what, to what, who and when. The desk shows the last change on the row and the whole list
 * on demand; and beside the client, the last contact the team logged with them («ملاحظات التواصل في صف العميل»).
 */
const { actorName } = require('./clientHistory');

const KINDS = new Set(['request', 'sheet', 'extra']);

/** One press, written on the caller's connection (inside its transaction). A move to the status it already has is not a change and writes nothing. */
async function recordStatusChange(db, { tenantId, kind, id, from, to, req }) {
  if (!KINDS.has(kind)) throw new Error(`unknown certificate kind ${kind}`);
  if (String(from || '').toUpperCase() === String(to || '').toUpperCase()) return;
  await db.query(
    `INSERT INTO certificate_status_changes (tenant_id, item_kind, item_id, from_status, to_status, actor_id, actor_name)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tenantId, kind, String(id), from ? String(from).toUpperCase() : null, String(to).toUpperCase(),
      req?.staffRecord?.id || req?.user?.id || null, (actorName(req) || '').slice(0, 160) || null]);
}

const shape = row => ({ status: String(row.to_status).toLowerCase(), from: row.from_status ? String(row.from_status).toLowerCase() : null, by: row.actor_name || '', at: row.changed_at });

/** The last change of each of these certificates: Map id → { status, from, by, at }. */
async function lastChanges(db, { tenantId, kind, ids }) {
  const list = [...new Set((ids || []).map(String))];
  const out = new Map();
  if (!list.length) return out;
  const [rows] = await db.query(
    `SELECT item_id, from_status, to_status, actor_name, changed_at FROM certificate_status_changes
      WHERE tenant_id = ? AND item_kind = ? AND item_id IN (${list.map(() => '?').join(',')})
      ORDER BY changed_at DESC, id DESC`, [tenantId, kind, ...list]);
  for (const row of rows) if (!out.has(String(row.item_id))) out.set(String(row.item_id), shape(row));
  return out;
}

/** Every change of one certificate, newest first. */
async function statusHistory(db, { tenantId, kind, id }) {
  const [rows] = await db.query(
    `SELECT from_status, to_status, actor_name, changed_at FROM certificate_status_changes
      WHERE tenant_id = ? AND item_kind = ? AND item_id = ? ORDER BY changed_at DESC, id DESC LIMIT 100`, [tenantId, kind, String(id)]);
  return rows.map(shape);
}

/** The last contact with each of these clients (lib/clientContacts.js): Map subscriberId → { notes, outcome, type, at, by }. */
async function lastContacts(db, { tenantId, subscriberIds }) {
  const list = [...new Set((subscriberIds || []).filter(Boolean).map(String))];
  if (!list.length) return new Map();
  const [rows] = await db.query('SELECT id, lead_id AS leadId FROM subscribers WHERE tenant_id = ? AND id IN (?)', [tenantId, list]);
  const found = await latestContacts(db, { tenantId, clients: rows });
  return new Map([...found].map(([id, contact]) => [id, { notes: contact.notes, outcome: contact.outcome || '', type: contact.type, at: contact.date, by: contact.staffName }]));
}

module.exports = { recordStatusChange, lastChanges, statusHistory, lastContacts };
