'use strict';

// «اي مسح لكورس او اي تحويل او اي حاجه بتحصل لازم تتسجل في هيستوري العميل
// ومين اللى نفذ المهمه». One row per act on a client's courses and money, in
// activity_logs under the client, read back by «رحلة العميل الموحّدة»
// (lib/customerTimeline.js) with the name of whoever did it.
//
// The lead timeline was the only other place, and a client imported from a
// sheet has no lead — 1,920 Dokki clients among them — so it could not be it.

const { requestStore } = require('./performanceMonitor');
const { uuidv4 } = require('./id');
const { signerName } = require('./staffNames');

const ENTITY = 'subscriber';

/** Inside the caller's transaction, so the act and its record commit together. */
async function logClientEvent(db, { tenantId, subscriberId, action, label, actor }) {
  await db.query(
    'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor) VALUES (?,?,?,?,?,?,?)',
    [uuidv4(), tenantId, String(action).slice(0, 50), ENTITY, subscriberId,
      String(label).slice(0, 2000), actor ? String(actor).slice(0, 255) : null],
  );
  // The request now has its line in words: the audit middleware writes no second, path-shaped one for it (7 Dec 2026, «كل دفعة بتتسجل سطرين في سجل النشاط»).
  const store = requestStore();
  if (store) store.readableLogged = true;
}

/** The name to write: the staff member's, never the account's email (8 Oct 2026). */
const actorName = req => signerName(req);

module.exports = { ENTITY, actorName, logClientEvent };
