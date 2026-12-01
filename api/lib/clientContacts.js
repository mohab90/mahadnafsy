'use strict';

/**
 * «آخر تواصل» with a client — the one reading (1 Dec 2026): the newest contact a person of the institute made, whether it was logged on the client, on the lead they were,
 * or sent from the inbox. The lists read a copy kept inside crm_json, which one route alone writes, so a call logged on the lead or a reply from the inbox showed nowhere.
 * Messages the system sends by itself (no employee) are not a contact.
 */
async function latestContacts(db, { tenantId, clients }) {
  const out = new Map();
  const byId = new Map(clients.filter(client => client?.id).map(client => [String(client.id), client]));
  if (!byId.size) return out;
  const ofLead = new Map();
  for (const [id, client] of byId) if (client.leadId) ofLead.set(String(client.leadId), id);
  const newest = (column, ids) => db.query(
    `SELECT c.id, c.${column} AS owner, c.type, c.date, c.notes, c.outcome, c.next_follow_up, c.staff_id, st.name AS staff_name
       FROM (SELECT ${column}, MAX(date) AS at FROM communications WHERE tenant_id=? AND ${column} IN (?) AND direction='OUT' AND staff_id IS NOT NULL GROUP BY ${column}) l
       JOIN communications c ON c.${column}=l.${column} AND c.date=l.at AND c.tenant_id=? AND c.direction='OUT' AND c.staff_id IS NOT NULL
       LEFT JOIN staff st ON st.id=c.staff_id AND st.tenant_id=c.tenant_id`, [tenantId, ids, tenantId]);
  const [[onClient], [onLead]] = await Promise.all([
    newest('subscriber_id', [...byId.keys()]), ofLead.size ? newest('lead_id', [...ofLead.keys()]) : [[]],
  ]);
  const take = (id, row) => {
    const at = row.date instanceof Date ? row.date.toISOString() : String(row.date || '');
    if (out.has(id) && out.get(id).date >= at) return;
    out.set(id, {
      id: row.id, type: String(row.type || '').toLowerCase(), date: at, notes: row.notes || '', outcome: row.outcome || undefined,
      nextFollowUp: row.next_follow_up ? new Date(row.next_follow_up).toISOString().slice(0, 10) : undefined, staffId: row.staff_id, staffName: row.staff_name || '',
    });
  };
  for (const row of onClient) take(String(row.owner), row);
  for (const row of onLead) take(ofLead.get(String(row.owner)), row);
  return out;
}

/** The contacts a row carries, with the newest one first seen here when it is not among them. */
const withLatest = (list, latest) => {
  const held = Array.isArray(list) ? list : [];
  return !latest || held.some(entry => entry?.id === latest.id) ? held : [...held, latest];
};

module.exports = { latestContacts, withLatest };
