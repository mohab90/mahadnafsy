'use strict';
/**
 * The team inbox: one conversation per person per platform.
 *
 * The company has one WhatsApp number, one Facebook page and one Instagram
 * account, and every sales rep answers from them. What the reps need from the
 * system is the thing a shared phone cannot give them: who is answering whom.
 * A conversation belongs to one rep at a time (assigned_staff_id); the rest
 * see it is taken. A new person is the lead's own rep's, or nobody's until a
 * rep takes it — and whoever answers an unowned conversation takes it.
 *
 * The messages stay in `communications`, the timeline the CRM and the client
 * page read; a thread only says which conversation each one is part of and
 * what state that conversation is in.
 */
const { pool } = require('./db');
const { uuidv4 } = require('./id');

const PLATFORMS = ['whatsapp', 'messenger', 'instagram'];
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const HUMAN_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Meta lets a business answer in plain text for 24 h after the customer's last message. */
function isWindowOpen(lastInboundAt, now = Date.now()) {
  if (!lastInboundAt) return false;
  const at = new Date(lastInboundAt).getTime();
  return Number.isFinite(at) && now - at < REPLY_WINDOW_MS;
}

/**
 * How a reply to this conversation may go out now:
 *   text         inside 24 hours of the customer's last message — a plain reply
 *   human_agent  Messenger / Instagram, 24 hours to 7 days — a person's reply, sent as MESSAGE_TAG / HUMAN_AGENT
 *   template     WhatsApp after 24 hours — only an approved template
 *   closed       Messenger / Instagram after 7 days — Meta takes nothing until the customer writes again
 */
function replyMode(platform, lastInboundAt, now = Date.now()) {
  if (isWindowOpen(lastInboundAt, now)) return 'text';
  if (platform === 'whatsapp') return 'template';
  const at = new Date(lastInboundAt).getTime();
  return lastInboundAt && Number.isFinite(at) && now - at < HUMAN_AGENT_WINDOW_MS ? 'human_agent' : 'closed';
}

/**
 * The conversation with this person on this platform, made on first contact.
 * A later message fills in what the first one did not know (who the lead is).
 *
 * @returns {Promise<{id: string, assigned_staff_id: string|null}>}
 */
async function upsertThread(db, {
  tenantId, platform, contactKey, channelId = null,
  leadId = null, subscriberId = null, contactName = null, ownerStaffId = null,
}) {
  if (!PLATFORMS.includes(platform)) throw new Error(`unknown platform ${platform}`);
  const key = String(contactKey || '').slice(0, 64);
  if (!key) throw new Error('contact key is required');
  // The lead's or client's own rep keeps their conversation only when they are an inbox agent (26 Nov 2026): a rep without «صندوق الرسائل»,
  // or a supervisor, would hold a conversation no agent can see — it goes to the distribution below instead.
  if (ownerStaffId && !(await inboxStaff(db, tenantId).catch(() => [])).some(row => row.id === ownerStaffId)) ownerStaffId = null;
  await db.query(
    `INSERT INTO inbox_threads
       (id, tenant_id, platform, contact_key, channel_id, lead_id, subscriber_id, contact_name,
        assigned_staff_id, assigned_at)
     VALUES (?,?,?,?,?,?,?,?,?, IF(? IS NULL, NULL, NOW()))
     ON DUPLICATE KEY UPDATE
       channel_id    = COALESCE(VALUES(channel_id), channel_id),
       lead_id       = COALESCE(lead_id, VALUES(lead_id)),
       subscriber_id = COALESCE(subscriber_id, VALUES(subscriber_id)),
       contact_name  = COALESCE(VALUES(contact_name), contact_name),
       -- assigned_at first: the assignments run in order and each sees the ones before it.
       assigned_at   = IF(assigned_staff_id IS NULL AND VALUES(assigned_staff_id) IS NOT NULL, NOW(), assigned_at),
       assigned_staff_id = COALESCE(assigned_staff_id, VALUES(assigned_staff_id))`,
    [uuidv4(), tenantId, platform, key, channelId, leadId, subscriberId,
      contactName ? String(contactName).slice(0, 255) : null, ownerStaffId, ownerStaffId]);
  const [[thread]] = await db.query(
    'SELECT id, assigned_staff_id FROM inbox_threads WHERE tenant_id=? AND platform=? AND contact_key=? LIMIT 1',
    [tenantId, platform, key]);
  // A conversation nobody owns is handed to an agent at once (26 Nov 2026): an agent sees only what she holds, so one left unassigned would
  // reach no agent at all.
  if (thread && !thread.assigned_staff_id) {
    const rep = await assignUnowned(db, tenantId, thread.id);
    if (rep) {
      thread.assigned_staff_id = rep.id;
      require('./notification').createNotification('inbox', 'محادثة جديدة ليكي', `محادثة جديدة على ${PLATFORM_LABEL[platform] || platform}`, { threadId: thread.id }, tenantId, rep.id).catch(() => {});
    }
  }
  return thread;
}

const PLATFORM_LABEL = { whatsapp: 'واتساب', messenger: 'ماسنجر', instagram: 'انستجرام' };

/** The active staff who may open the shared inbox (the «صندوق الرسائل» permission, 26 Nov 2026), each with the open conversations they hold. */
async function inboxStaff(db, tenantId) {
  const { canUseChannel } = require('../constants/permissions');
  const [rows] = await db.query(
    `SELECT s.id, s.name, s.role, s.permissions_json,
            (SELECT COUNT(*) FROM inbox_threads t WHERE t.tenant_id = s.tenant_id AND t.assigned_staff_id = s.id AND t.status = 'open') AS open_threads
       FROM staff s WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL`, [tenantId]);
  // Supervisors (owner, admin, manager — Hazem) watch every conversation and are never handed one.
  const { isInboxSupervisor } = require('./inboxAccess');
  return rows.filter(row => canUseChannel(row, 'inbox') && !isInboxSupervisor(row));
}

/**
 * Give a conversation nobody has to whoever holds the fewest open ones among the staff who may open the inbox. It went by the sales
 * round-robin, which handed conversations to reps who cannot open the inbox since it became a permission of its own (26 Nov 2026).
 * Null when nobody may.
 */
async function assignUnowned(db, tenantId, threadId) {
  const settings = await require('./teamInboxSettings').teamInboxSettings(tenantId, db).catch(() => null);
  const kept = new Set(settings?.noAutoAssignStaffIds || []);
  const people = (await inboxStaff(db, tenantId).catch(() => [])).filter(row => !kept.has(row.id));
  const rep = people.sort((a, b) => Number(a.open_threads) - Number(b.open_threads) || String(a.id).localeCompare(String(b.id)))[0] || null;
  if (!rep) return null;
  const [taken] = await db.query(
    'UPDATE inbox_threads SET assigned_staff_id=?, assigned_at=NOW() WHERE tenant_id=? AND id=? AND assigned_staff_id IS NULL',
    [rep.id, tenantId, threadId]);
  return taken.affectedRows ? rep : null;
}

/** The open conversations nobody owns, given out now — when the automatic distribution is switched on. */
async function distributeWaiting(db, tenantId, limit = 500) {
  const [rows] = await db.query(
    "SELECT id FROM inbox_threads WHERE tenant_id=? AND status='open' AND assigned_staff_id IS NULL ORDER BY last_message_at DESC LIMIT ?",
    [tenantId, limit]);
  let given = 0;
  for (const row of rows) {
    if (!await assignUnowned(db, tenantId, row.id)) break;
    given += 1;
  }
  return given;
}

/**
 * File a message under its conversation and move the conversation's state:
 * a message in reopens it and waits for an answer; a message out answers it.
 */
async function recordOnThread(db, { tenantId, threadId, communicationId, direction, text, at = new Date() }) {
  const inbound = direction === 'IN';
  await db.query(
    `UPDATE inbox_threads
        SET last_message_at = GREATEST(COALESCE(last_message_at, ?), ?),
            last_direction  = IF(last_message_at IS NULL OR ? >= last_message_at, ?, last_direction),
            last_preview    = IF(last_message_at IS NULL OR ? >= last_message_at, ?, last_preview),
            last_inbound_at = IF(?, GREATEST(COALESCE(last_inbound_at, ?), ?), last_inbound_at),
            unread_count    = IF(?, unread_count + 1, 0),
            status          = IF(?, 'open', status)
      WHERE tenant_id=? AND id=?`,
    [at, at, at, direction, at, String(text || '').replace(/\s+/g, ' ').slice(0, 200),
      inbound, at, at, inbound, inbound, tenantId, threadId]);
  if (communicationId) {
    await db.query('UPDATE communications SET thread_id=? WHERE tenant_id=? AND id=?',
      [threadId, tenantId, communicationId]);
  }
}

module.exports = { PLATFORMS, REPLY_WINDOW_MS, HUMAN_AGENT_WINDOW_MS, isWindowOpen, replyMode, upsertThread, recordOnThread, assignUnowned, distributeWaiting, inboxStaff };
