'use strict';

// Who may see which conversation in the team inbox, and who is told of a new message (26 Nov 2026, replacing the lead-scope rule of
// 11 Nov): the supervisors (owner, admin, manager) see every conversation; an agent — anyone else holding «صندوق الرسائل» — sees only
// the conversations handed to her, on WhatsApp, Messenger and Instagram alike. New conversations are handed to the agents
// (lib/inboxThreads.js assignUnowned), never to a supervisor.

const { pool } = require('./db');
const { teamInboxSettings } = require('./teamInboxSettings');
const { canUseChannel, FULL_ACCESS_ROLES, holdsEverything } = require('../constants/permissions');

/**
 * 26 Nov 2026, the owner: «حازم مدير مش هياخد رسايل لكن هيشوفهم كلهم … واللى خد رسايل التاني ميشوفهاش سواء واتس او ماسنجر او انستجرام».
 * A supervisor — the owner, the admin role, a manager (Hazem) — sees every conversation and is never handed one. Everyone else who holds
 * «صندوق الرسائل» is an agent: she is given conversations and sees only those, on every platform.
 */
function isInboxSupervisor(staffRecord, isSuperAdmin = false) {
  if (isSuperAdmin) return true;
  if (!staffRecord) return false;
  return holdsEverything(staffRecord) || FULL_ACCESS_ROLES.includes(String(staffRecord.role || '').toLowerCase());
}

/** What this caller's data scope lets them see in the inbox. `wide`: they oversee others' conversations (everything, or a branch). */
async function inboxAccess(req, db = pool) {
  const settings = await teamInboxSettings(req.tenantId, db);
  const me = req.staffRecord?.id || null;
  const all = isInboxSupervisor(req.staffRecord, req.isSuperAdmin);
  return { settings, me, all, wide: all, triage: all, req };
}

/**
 * An SQL condition to AND into any query over `inbox_threads t LEFT JOIN leads l … LEFT JOIN subscribers s …`, and its parameters.
 * Empty for «everything».
 */
function threadScopeSql(access) {
  if (access.all) return { sql: '', params: [] };
  // An agent sees the conversations handed to her, and nothing else — not a colleague's, whoever the lead belongs to (26 Nov 2026).
  return { sql: 't.assigned_staff_id = ?', params: [access.me || ''] };
}

/** Who hears of a conversation nobody holds yet: the supervisors who may open the inbox. */
async function triageStaff(tenantId, db = pool) {
  const [rows] = await db.query(
    'SELECT id, role, data_scope, permissions_json FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL', [tenantId]);
  return rows.filter(row => isInboxSupervisor(row) && canUseChannel(row, 'inbox')).map(row => row.id);
}

/**
 * Who to tell about a message on a conversation: its assigned rep, else the rep who owns the lead (or the client), else the triagers.
 * Never a broadcast — a notification with no recipient reaches every account of its audience.
 */
async function inboxRecipients(tenantId, { assignedStaffId = null }, db = pool) {
  // The agent who holds it, else the supervisors — never the lead's sales rep, who cannot open the inbox (26 Nov 2026).
  if (assignedStaffId) return [assignedStaffId];
  return triageStaff(tenantId, db);
}

/** createNotification to each of the people who may see the conversation, one notice each. */
async function notifyInbox({ type, title, message, data = {}, tenantId, thread }, db = pool) {
  const { createNotification } = require('./notification');
  const to = await inboxRecipients(tenantId, thread, db);
  await Promise.all(to.map(staffId => createNotification(type, title, message, data, tenantId, staffId)));
  return to;
}

module.exports = { inboxAccess, inboxRecipients, isInboxSupervisor, notifyInbox, threadScopeSql, triageStaff };
