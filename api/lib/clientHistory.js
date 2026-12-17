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
const { writeActivity } = require('./activityIdentity');

const ENTITY = 'subscriber';

/** Inside the caller's transaction, so the act and its record commit together. */
async function logClientEvent(db, { tenantId, subscriberId, action, label, actor }) {
  // By the account being served, its name and department (lib/activityIdentity.js); `actor` is kept only outside a request.
  await writeActivity(db, { tenantId, action, entity: ENTITY, entityId: subscriberId, label, actor });
  // The request now has its line in words: the audit middleware writes no second, path-shaped one for it (7 Dec 2026, «كل دفعة بتتسجل سطرين في سجل النشاط»).
  const store = requestStore();
  if (store) store.readableLogged = true;
}

/** The name to write: the staff member's, never the account's email (8 Oct 2026). */
const actorName = req => signerName(req);

module.exports = { ENTITY, actorName, logClientEvent };
