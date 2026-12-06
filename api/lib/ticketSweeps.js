'use strict';
// The tickets' timers: the first-response (SLA) alert and escalation, the auto-resolve of an answered ticket the client left, and the «مهم جدا» escalation of a
// problem open for a week. Started by lib/routeJobs.js in the process that owns the jobs (A1, 6 Dec 2026: they lived in routes/support.js).
const logger = require('./logger');
const { pool } = require('./db');
const { createNotification } = require('./notification');
const { pickAssignee, logTicketEvent } = require('./ticketRouting');

// ── SLA + ESCALATION WORKER ──────────────────────────────────────────────────
// Periodic sweep: any open ticket past its SLA with no first response gets a
// one-time breach alert (guarded by a ticket_events note); if it stays unanswered
// well past due it auto-escalates to management. Self-scheduled (unref'd), so it
// never keeps the process alive and is a no-op until the DB is reachable.
async function slaSweep() {
  try {
    const [rows] = await pool.query(
      `SELECT id, tenant_id, assigned_to, sla_due_at, subject
         FROM support_tickets
        WHERE deleted_at IS NULL AND status IN ('open','in_progress') AND first_response_at IS NULL
          AND sla_due_at IS NOT NULL AND sla_due_at < NOW() AND escalated_at IS NULL
        ORDER BY sla_due_at ASC LIMIT 200`);
    for (const t of rows) {
      const breachMs = Date.now() - new Date(t.sla_due_at).getTime();
      const [[flag]] = await pool.query(
        "SELECT COUNT(*) AS n FROM ticket_events WHERE ticket_id=? AND tenant_id=? AND event_type='note' AND to_value='sla_breach'",
        [t.id, t.tenant_id]).catch(() => [[{ n: 1 }]]);
      if (!flag || !flag.n) {
        await logTicketEvent(pool, { tenantId: t.tenant_id, ticketId: t.id, type: 'note', to: 'sla_breach', detail: 'تجاوز زمن الاستجابة (SLA)' });
         createNotification('ticket', '⏰ تجاوز زمن الاستجابة', `تذكرة لم يُرد عليها ضمن المهلة: ${t.subject || ''}`, { ticketId: t.id }, t.tenant_id, t.assigned_to || null).catch(() => {});
      }
      if (breachMs > 6 * 3600 * 1000) { // >6h past due → escalate: management is told
        // The ticket stays with its department and its owner. Moving it to
        // management took it out of customer service's list — and management
        // does not answer tickets — so escalated tickets were answered by no one.
        const assignee = await pickAssignee(pool, t.tenant_id, 'management');
        await pool.query(
          "UPDATE support_tickets SET priority='high', escalated_at=NOW(), updated_at=NOW() WHERE id=? AND tenant_id=? AND escalated_at IS NULL",
          [t.id, t.tenant_id]);
        await logTicketEvent(pool, { tenantId: t.tenant_id, ticketId: t.id, type: 'escalated', actorName: 'النظام', to: assignee?.name || 'الإدارة', detail: 'تصعيد تلقائي (تجاوز SLA)' });
        // Alert the manager it was escalated to (in-app + WhatsApp if we have a phone).
         createNotification('ticket', '⚠️ تصعيد تلقائي (SLA)', `تذكرة تجاوزت المهلة وصُعّدت للإدارة: ${t.subject || ''}`, { ticketId: t.id, department: 'management' }, t.tenant_id, assignee?.id || null).catch(() => {});
        if (assignee?.id) {
          try {
            const [[mgr]] = await pool.query('SELECT phone FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [assignee.id, t.tenant_id]);
            // Queued like the other timers' messages (retried, paced, once per ticket), not sent from the loop.
            if (mgr?.phone) require('./adminShared').queueReminderWhatsApp({ tenantId: t.tenant_id, phone: mgr.phone, category: 'staff_alert',
              message: `⚠️ تذكرة دعم تجاوزت زمن الاستجابة وتم تصعيدها إليك: ${t.subject || ''}`, dedupeKey: `ticket-sla-escalated:${t.id}` });
          } catch { /* whatsapp best-effort */ }
        }
      }
    }
  } catch (e) { logger.warn('[cs/slaSweep]', e.message); }
}
// «ولا تذكرة دعم اتقفلت». A ticket the team answered, where the client has
// said nothing for seven days since, is resolved: the answer stood. Recorded on
// the ticket's timeline, and its owner is told; the client can reopen it by
// replying, as ever.
const AUTO_RESOLVE_DAYS = 7;
async function autoResolveSweep() {
  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.tenant_id, t.assigned_to, t.subject
         FROM support_tickets t
        WHERE t.deleted_at IS NULL AND t.status='in_progress' AND t.first_response_at IS NOT NULL
          AND (SELECT MAX(tr.created_at) FROM ticket_replies tr
                WHERE tr.ticket_id=t.id AND tr.tenant_id=t.tenant_id AND UPPER(tr.author_type)='STAFF')
              < DATE_SUB(NOW(), INTERVAL ? DAY)
          AND NOT EXISTS (SELECT 1 FROM ticket_replies tr
                WHERE tr.ticket_id=t.id AND tr.tenant_id=t.tenant_id AND UPPER(tr.author_type)<>'STAFF'
                  AND tr.created_at > (SELECT MAX(s.created_at) FROM ticket_replies s
                                        WHERE s.ticket_id=t.id AND s.tenant_id=t.tenant_id AND UPPER(s.author_type)='STAFF'))
        LIMIT 100`, [AUTO_RESOLVE_DAYS]);
    for (const t of rows) {
      const [result] = await pool.query(
        "UPDATE support_tickets SET status='resolved', resolved_at=NOW(), updated_at=NOW() WHERE id=? AND tenant_id=? AND status='in_progress'",
        [t.id, t.tenant_id]);
      if (!result.affectedRows) continue;
      await logTicketEvent(pool, {
        tenantId: t.tenant_id, ticketId: t.id, type: 'status', actorName: 'النظام', to: 'resolved',
        detail: `اتقفلت تلقائياً — الفريق رد ومفيش رد من العميل ${AUTO_RESOLVE_DAYS} أيام`,
      });
      createNotification('ticket', 'تذكرة اتقفلت تلقائياً', `مفيش رد من العميل ${AUTO_RESOLVE_DAYS} أيام بعد ردكم: ${t.subject || ''}`,
        { ticketId: t.id }, t.tenant_id, t.assigned_to || null).catch(() => {});
    }
  } catch (e) { logger.warn('[cs/autoResolveSweep]', e.message); }
}

// «مشكلة مفتوحة من 29 يوم ومحدش شافها» (2 Dec 2026 live test). The sweep above sees only a ticket nobody has
// answered yet; one that had a first reply and then sat — or never had an SLA — stayed open for weeks with no
// one told. A problem still open STALE_DAYS after it came in is escalated once (escalated_at is the guard), and
// the administration gets it as an urgent «🚨 مهم جدا» on the bell. Nothing about the ticket's owner changes.
const STALE_DAYS = 7;
async function staleSweep(db = pool) {
  const [rows] = await db.query(
    `SELECT id, tenant_id, subject, subscriber_name, subscriber_email, DATEDIFF(NOW(), created_at) AS days
       FROM support_tickets
      -- Once as «مهم جدا»: an earlier escalation of another kind (the first-response timer marks escalated_at and raises it to high) does not stand
      -- in for it — the 29-day problem of the 2 Dec live test had one from its second day, and so never reached the administration (3 Dec 2026).
      WHERE deleted_at IS NULL AND status IN ('open','in_progress') AND COALESCE(escalation_kind, '') <> 'critical'
        AND created_at < NOW() - INTERVAL ? DAY
      ORDER BY created_at ASC LIMIT 200`, [STALE_DAYS]);
  let escalated = 0;
  for (const t of rows) {
    const [result] = await db.query(
      "UPDATE support_tickets SET priority='urgent', escalation_kind='critical', escalated_at=NOW(), updated_at=NOW() WHERE id=? AND tenant_id=? AND COALESCE(escalation_kind, '') <> 'critical'",
      [t.id, t.tenant_id]);
    if (!result.affectedRows) continue;
    escalated += 1;
    await logTicketEvent(db, { tenantId: t.tenant_id, ticketId: t.id, type: 'escalated', actorName: 'النظام', to: 'الإدارة', detail: `تصعيد تلقائي — مفتوحة من ${t.days} يوم` });
    await createNotification('escalation_critical', `🚨 مهم جدا — مشكلة مفتوحة من ${t.days} يوم`,
      `${t.subscriber_name || t.subscriber_email || 'عميل'}: ${t.subject || 'تذكرة'}`, { ticketId: t.id, days: Number(t.days) }, t.tenant_id, null).catch(() => {});
  }
  return { escalated };
}

function scheduleSlaSweep() {
  const iv = setInterval(() => { slaSweep().catch(() => {}); autoResolveSweep().catch(() => {}); staleSweep().catch(error => logger.warn('[cs/staleSweep]', error.message)); }, 10 * 60 * 1000); // every 10 min
  if (iv.unref) iv.unref();
  return iv;
}

module.exports = { slaSweep, autoResolveSweep, staleSweep, scheduleSlaSweep };
