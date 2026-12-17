'use strict';
// Who a line in «سجل النظام» is by — one rule for every writer (17 Dec 2026, the owner: «ليه اسم الموظف مش بيظهر في سجل النشاط … وليه مدير الدقي
// مش موجود في سجل النشاط نهائيا؟»). Lines written in words (lib/clientHistory.js and a few routes) stored the employee's NAME as the actor and no
// name or department: 3,287 lines in thirty days that no employee could be matched to, and the log's «who» filter, which compared names, found
// nothing for anyone whose stored name differed from the staff record's (the Dokki manager among them).
//
// The actor is the account (its email, else its id) of the request being served (middleware/adminAudit.js keeps it in the request's store), its
// name and department are the staff record's; outside a request (a job) the actor given is kept as it is.

const { requestStore } = require('./performanceMonitor');
const { departmentOf } = require('./activityDescribe');

/** The request being served, kept by the audit middleware; null in a job. */
const currentRequest = () => requestStore()?.auditReq || null;

/** { actor, actorName, department } for a line written now; `fallback` is what a job names itself (or the name a caller used to pass). */
function activityIdentity(fallback = null, req = currentRequest()) {
  const account = req?.user?.email || req?.user?.uid || null;
  if (!account) return { actor: fallback ? String(fallback).slice(0, 255) : null, actorName: null, department: null };
  const owner = Boolean(req.isSuperAdmin && !req.staffRecord);
  return {
    actor: String(account).slice(0, 255),
    actorName: (req.staffRecord?.name || req.user?.name || (owner ? 'المالك' : null) || (fallback && !/@/.test(String(fallback)) ? String(fallback) : null)),
    department: departmentOf({ role: req.staffRecord?.role, isOwner: owner }),
  };
}

/** One line in the log, by whoever is being served (or `actor` in a job). Inside the caller's transaction when `db` is its connection. */
async function writeActivity(db, { tenantId, action, entity, entityId = null, label, actor = null, details = null }) {
  const who = activityIdentity(actor);
  const { uuidv4 } = require('./id');
  await db.query(
    'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor, actor_name, department, details) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [uuidv4(), tenantId, String(action).slice(0, 50), String(entity).slice(0, 100), entityId ? String(entityId).slice(0, 36) : null,
      String(label).slice(0, 2000), who.actor, who.actorName ? String(who.actorName).slice(0, 255) : null, who.department, details]);
}

/** The name a screen shows for a line's «who»: the staff record's (one source), else the name kept on the line, else the account. `a` is the activity_logs alias. */
const activityActorNameSql = a => `COALESCE((SELECT s.name FROM staff s WHERE s.tenant_id=${a}.tenant_id AND s.email=${a}.actor LIMIT 1), NULLIF(${a}.actor_name,''), ${a}.actor)`;

module.exports = { activityIdentity, activityActorNameSql, currentRequest, writeActivity };
