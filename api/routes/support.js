'use strict';
// ═══════════════════════════════════════════════════════════════════════════
// Customer-Service Hub — cohesive ticketing module.
// Unifies the previously-scattered ticket routes (were in campaigns.js) and adds
// cross-department ROUTING, SLA tracking, a full TIMELINE, and contact→ticket
// CONVERSION. This is the single home for how a customer problem enters the
// system (website / dashboard / phone / whatsapp) and moves between departments.
// ═══════════════════════════════════════════════════════════════════════════
const { signerName } = require('../lib/staffNames');
const logger = require('../lib/logger');
const { createHash, randomBytes } = require('crypto');
const { Router } = require('express');
const router = Router();
const { pool, getStaffIdByEmail } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const outbox = require('../lib/outbox');
const { createNotification, insertNotification } = require('../lib/notification');
const { clientChatState, markConversationOpen } = require('../lib/ticketChat');
const { notifyClientMessage } = require('../lib/ticketAlerts');
const { checkTicketImage, attachTicketImage, ticketAttachmentList, ticketAttachmentImage, discardObject } = require('../lib/ticketAttachments');
const { KINDS: ESCALATION_KINDS, repeatsOf, kindOf, notificationFor } = require('../lib/ticketEscalation');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../middleware/auth');
const { hasPermission, PERMISSIONS } = require('../constants/permissions');
const { publicLimiter } = require('../middleware/rateLimits');
const { findSubscriberForIdentity } = require('../lib/privacyService');
const { writeAuditEvent } = require('../lib/auditTrail');
const { phoneIdentityClause } = require('../lib/leadMatching');
const { logClientEvent } = require('../lib/clientHistory');
const { branchForId, branchIdForBranch, normalizeBranch } = require('../lib/branches');
const { isRepStaff, otherRepsClientSql } = require('../lib/repClients');
const { DEPARTMENT_BRANCH, branchDepartment, branchQueueOf, routeToBranch, staffBranch } = require('../lib/ticketBranchQueue');
// Where a client writes on the site: the contact form, the enquiry box, their dashboard, the assistant.
const WEBSITE_CHANNELS = ['web', 'web_contact', 'user_dashboard', 'ai_assistant'];
// «مشكلة رفعها موظف» vs «مشكلة العميل»: an employee opened it (from a client's row, or a call taken by phone) —
// an internal case worked by staff — or the client wrote it themself (the site, their dashboard, the assistant, a rating).
const STAFF_ORIGIN_SQL = "(t.created_by_id IS NOT NULL OR t.channel IN ('internal','phone'))";
const {
  CATEGORY_META, DEPARTMENT_LABEL, DEPARTMENT_ROLES, resolveDepartment, defaultPriority,
  computeSlaDue, pickAssignee, logTicketEvent, reopenTicketSql,
} = require('../lib/ticketRouting');

const CLOSED_STATUSES = ['resolved', 'closed'];
const OPEN_STATUSES = ['open', 'in_progress'];
const { escapeHtml } = require('../lib/html');
const { scalarFields } = require('../lib/inputFields');

/** A ticket's code: T and the first eight characters of its id (migration 464 coded the tickets before the same way). */
const ticketCodeOf = id => `T${String(id).slice(0, 8).toUpperCase()}`;
const hashCsatToken = token => createHash('sha256').update(String(token || '')).digest('hex');
const TEXT_LIMITS = Object.freeze({ subject: 500, body: 20000, reason: 1000 });
const VALID_PRIORITIES = new Set(['urgent', 'high', 'medium', 'low']);
const cleanText = (value, max) => String(value ?? '').trim().slice(0, max);
const normalizedEmail = value => String(value || '').trim().toLowerCase();
const ownsTicket = (ticket, subscriber, email) => Boolean(ticket && (
  (subscriber?.id && ticket.subscriber_id === subscriber.id)
  || (email && normalizedEmail(ticket.subscriber_email) === email)
));
const departmentsForRole = role => Object.entries(DEPARTMENT_ROLES)
  .filter(([, roles]) => roles.includes(String(role || '').toLowerCase()))
  .map(([department]) => department);
// A member of a branch's staff also answers the branch's own queue
// (lib/ticketBranchQueue.js), whatever their role.
const departmentsForStaff = staff => {
  const departments = departmentsForRole(staff?.role);
  const branch = staffBranch(staff);
  return branch && !departments.includes(branchDepartment(branch)) ? [...departments, branchDepartment(branch)] : departments;
};
// What a list of tickets may be narrowed by, all in SQL: the page a screen holds is never the thing it filters or counts.
const ACTIVE_SQL = "t.status IN ('open','in_progress')";
const CLOSED_SQL = "t.status IN ('resolved','closed')";
const UNANSWERED_OPEN = `(NOT ${CLOSED_SQL} AND t.first_response_at IS NULL)`;
// The same five states as slaFlag(), for the rows the database filters and counts.
const SLA_SQL = {
  closed: CLOSED_SQL,
  answered: `(NOT ${CLOSED_SQL} AND t.first_response_at IS NOT NULL)`,
  overdue: `(${UNANSWERED_OPEN} AND t.sla_due_at IS NOT NULL AND t.sla_due_at < NOW())`,
  due_soon: `(${UNANSWERED_OPEN} AND t.sla_due_at >= NOW() AND t.sla_due_at < NOW() + INTERVAL 2 HOUR)`,
  ontime: `(${UNANSWERED_OPEN} AND (t.sla_due_at IS NULL OR t.sla_due_at >= NOW() + INTERVAL 2 HOUR))`,
};
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
/** A page: no more than 100 rows at a time. */
const pageOf = (query, fallback = 50) => ({
  limit: Math.min(100, Math.max(1, parseInt(query.limit, 10) || fallback)),
  offset: Math.max(0, parseInt(query.offset, 10) || 0),
});
/** The filters a ticket list takes: category, priority, assignee (an id, «mine» or «none»), the words typed, the SLA state and a creation date range. */
function ticketListFilters(req) {
  const { category, priority, assignee, q, sla, since, until } = req.query;
  const where = []; const params = [];
  if (category) { where.push('t.category = ?'); params.push(String(category)); }
  if (priority) { where.push('t.priority = ?'); params.push(String(priority)); }
  if (assignee === 'none') where.push("(t.assigned_to IS NULL OR t.assigned_to = '')");
  else if (assignee) { where.push('t.assigned_to = ?'); params.push(assignee === 'mine' ? (req.staffRecord?.id || '') : String(assignee)); }
  if (SLA_SQL[sla]) where.push(SLA_SQL[sla]);
  if (DAY_TEXT.test(String(since || ''))) { where.push('t.created_at >= ?'); params.push(since); }
  if (DAY_TEXT.test(String(until || ''))) { where.push('t.created_at < ? + INTERVAL 1 DAY'); params.push(until); }
  const text = String(q || '').trim();
  if (text) {
    // A complete email address is unambiguous, so match it exactly and let the index serve it. Anything else (subject text, part of a name,
    // a phone, a client code, a word of the message) stays a contains-scan — there is no safe way to guess an identifier from it.
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) {
      where.push('t.subscriber_email = ?');
      params.push(text);
    } else {
      where.push(`(t.subject LIKE ? OR t.subscriber_name LIKE ? OR t.subscriber_email LIKE ? OR t.body LIKE ?
        OR t.subscriber_id IN (SELECT sb2.id FROM subscribers sb2 WHERE sb2.tenant_id = t.tenant_id AND (sb2.phone LIKE ? OR sb2.client_code LIKE ?)))`);
      params.push(`%${text}%`, `%${text}%`, `%${text}%`, `%${text}%`, `%${text}%`, `${text}%`);
    }
  }
  return { where, params };
}

// The categories each department owns (lib/ticketRouting.js), so a ticket the
// SLA sweep escalated is still its department's to answer.
const categoriesOf = departments => Object.entries(CATEGORY_META)
  .filter(([, meta]) => departments.includes(meta.department)).map(([category]) => category);
const ticketScope = (req, alias = 't') => {
  if (req.isSuperAdmin || ['manager', 'admin'].includes(String(req.staffRecord?.role || '').toLowerCase())) {
    return { sql: '1=1', params: [] };
  }
  // A sales, collection or reception rep (22 Nov 2026): the problems of the clients assigned to them and of clients assigned to nobody (or no client at all),
  // and whatever they hold or opened; a client assigned to another rep is that rep's (lib/repClients.js).
  if (isRepStaff(req)) {
    const me = req.staffRecord?.id || '';
    const other = otherRepsClientSql('sb_scope', me);
    return {
      sql: `(${alias}.assigned_to=? OR ${alias}.created_by_id=? OR NOT EXISTS (SELECT 1 FROM subscribers sb_scope WHERE sb_scope.id=${alias}.subscriber_id AND sb_scope.tenant_id=${alias}.tenant_id AND ${other.sql}))`,
      params: [me, me, ...other.params],
    };
  }
  const departments = departmentsForStaff(req.staffRecord);
  if (!departments.length) return { sql: '1=0', params: [] };
  // 16 tickets had no department (made before routing existed) and 13 had been
  // escalated to management, which moved them out of customer service's list —
  // 29 of the 41 open tickets were in no employee's queue at all.
  const categories = categoriesOf(departments);
  const unrouted = departments.includes('support') ? ` OR ${alias}.department IS NULL` : '';
  const escalated = categories.length
    ? ` OR (${alias}.escalated_at IS NOT NULL AND ${alias}.category IN (${categories.map(() => '?').join(',')}))` : '';
  return {
    // The employee who opened a ticket keeps it in their list wherever it is routed (16 Nov 2026 full test: a refund problem went to the accounts and vanished from its opener's).
    sql: `(${alias}.department IN (${departments.map(() => '?').join(',')}) OR ${alias}.assigned_to=? OR ${alias}.created_by_id=?${unrouted}${escalated})`,
    params: [...departments, req.staffRecord?.id || '', req.staffRecord?.id || '', ...categories],
  };
};
// `ticket` is the row as the route read it, and it must carry department, assigned_to, category and
// escalated_at: a route that selected fewer refused the tickets a colleague had escalated — which the list
// shows — with «Not found» (the «تعليق على اتصال» error, 25 Oct 2026). tests/aTicketCommentOnACall.test.js
// pins every call site.
const canAccessTicket = (req, ticket) => {
  if (!ticket) return false;
  if (req.isSuperAdmin || ['manager', 'admin'].includes(String(req.staffRecord?.role || '').toLowerCase())) return true;
  const departments = departmentsForStaff(req.staffRecord);
  return ticket.assigned_to === req.staffRecord?.id
    || (!!ticket.created_by_id && ticket.created_by_id === req.staffRecord?.id)
    || departments.includes(ticket.department)
    || (!ticket.department && departments.includes('support'))
    || (!!ticket.escalated_at && categoriesOf(departments).includes(ticket.category));
};

// The guard every route that opens one ticket asks. A rep's rule is about the ticket's client, so it is read from the database with the same SQL the list uses;
// everyone else's is the row's own department, holder and category (canAccessTicket).
async function canReachTicket(req, ticket) {
  if (!ticket) return false;
  if (!isRepStaff(req)) return canAccessTicket(req, ticket);
  const scope = ticketScope(req);
  const [rows] = await pool.query(`SELECT 1 FROM support_tickets t WHERE t.id=? AND t.tenant_id=? AND ${scope.sql} LIMIT 1`, [ticket.id || req.params.id, req.tenantId, ...scope.params]);
  return rows.length > 0;
}

async function actorOf(req) {
  const name = signerName(req);
  let id = req.staffRecord?.id || null;
  if (!id && req.user?.email) { try { id = await getStaffIdByEmail(req.user.email, req.tenantId); } catch { /* ignore */ } }
  return { id, name };
}

function slaFlag(t) {
  if (CLOSED_STATUSES.includes(String(t.status || '').toLowerCase())) return 'closed';
  if (t.first_response_at) return 'answered';
  if (!t.sla_due_at) return 'ontime';
  const due = new Date(t.sla_due_at).getTime();
  const now = Date.now();
  if (now > due) return 'overdue';
  if (due - now < 2 * 3600 * 1000) return 'due_soon';
  return 'ontime';
}

// Create a ticket with full routing + SLA. Returns the inserted row id.
async function createRoutedTicket(conn, {
  tenantId, subscriberId, email, name, subject, body, category, priority, channel,
  sourceType, sourceId, actor, raisedBy = null, branch = null,
}) {
  subject = cleanText(subject, TEXT_LIMITS.subject);
  body = cleanText(body, TEXT_LIMITS.body);
  if (!subject || !body) throw new Error('Ticket subject and body are required');
  const cat = CATEGORY_META[category] ? category : 'general';
  let dept = resolveDepartment(cat);
  const prio = VALID_PRIORITIES.has(String(priority || '').toLowerCase())
    ? String(priority).toLowerCase()
    : defaultPriority(cat);
  const slaDue = computeSlaDue(prio);
  // Which branch it is for: the client's, else the branch of the employee who
  // raised it (10 Oct 2026: «تبع فرع ايه … مين المسئول في الفرع اللى رفعتها»).
  let ticketBranch = branch;
  if (subscriberId) {
    const [[client]] = await conn.query('SELECT branch FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, tenantId]);
    ticketBranch = client?.branch || ticketBranch;
  }
  // A Dokki (or any branch's) client's problem goes to that branch's queue,
  // when the branch has someone who can open it (lib/ticketBranchQueue.js).
  const queueBranch = branchQueueOf({ branch: ticketBranch, category: cat });
  const branchRoute = queueBranch ? await routeToBranch(conn, { tenantId, branch: queueBranch }) : null;
  if (branchRoute) dept = branchRoute.department;
  const assignee = branchRoute ? branchRoute.assignee : await pickAssignee(conn, tenantId, dept);
  const normalizedTicketBranch = ticketBranch ? normalizeBranch(ticketBranch, null) : null;
  const id = uuidv4();
  await conn.query(
    `INSERT INTO support_tickets
       (id, tenant_id, ticket_code, subscriber_id, subscriber_email, subscriber_name, subject, body,
        status, priority, category, department, channel, source_type, source_id,
        assigned_to, sla_due_at, created_by_id, created_by_name, branch, branch_id, raised_by_staff)
     VALUES (?,?,?,?,?,?,?,?, 'open', ?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    // Every ticket has a code from its first moment (2 Dec 2026: none ever had one, so a refund converted from it showed none — migration 464 codes the old ones).
    [id, tenantId, ticketCodeOf(id), subscriberId || null, email || null, name || null, subject, body,
     prio, cat, dept, channel || 'system', sourceType || null, sourceId || null,
     assignee?.id || null, slaDue, raisedBy?.id || null, raisedBy?.name || null,
     ticketBranch ? String(normalizedTicketBranch || ticketBranch).toUpperCase().slice(0, 16) : null,
     normalizedTicketBranch ? branchIdForBranch(normalizedTicketBranch) : null, raisedBy ? 1 : 0]
  );
  await logTicketEvent(conn, { tenantId, ticketId: id, type: 'created', actorId: actor?.id, actorName: actor?.name, to: cat, detail: subject });
  await logTicketEvent(conn, { tenantId, ticketId: id, type: 'routed', actorId: actor?.id, actorName: actor?.name, to: `${DEPARTMENT_LABEL[dept] || dept}${assignee ? ' → ' + assignee.name : ''}` });
  if (assignee?.id) {
    await insertNotification(
      conn, 'ticket', 'تذكرة جديدة موجّهة إليك',
      `${name || email || 'عميل'}: ${subject}`,
      { ticketId: id, department: dept }, tenantId, assignee.id
    );
  }
  // The branch's managers hear of every problem in their queue.
  for (const manager of branchRoute?.managers || []) {
    if (manager.id === assignee?.id) continue;
    await insertNotification(
      conn, 'ticket', `${cat === 'complaint' ? 'شكوى' : 'مشكلة'} جديدة في فرع ${DEPARTMENT_LABEL[dept] || queueBranch}`,
      `${name || email || 'عميل'}: ${subject}${assignee ? ` — مع ${assignee.name}` : ' — لسه محدش استلمها'}`,
      { ticketId: id, department: dept, branch: queueBranch }, tenantId, manager.id
    );
  }
  return { id, department: dept, priority: prio, assignee, slaDue, branch: branchRoute ? queueBranch : null };
}

// ── UNIFIED INBOX ────────────────────────────────────────────────────────────
// Tickets + not-yet-converted contact messages, with routing + SLA, filterable.
/**
 * GET /api/admin/cx-performance — how the service team is doing, in numbers.
 *
 * خدمة العملاء had no team screen at all: every tab in the section is a
 * customer's problem in detail — the inbox, the tickets, the refunds, the
 * consultations. There was nothing to grant somebody who should see how the
 * team is doing without reading what the customers wrote.
 *
 * The figures are what a ticket already records: who it went to, when it was
 * first answered, whether it beat its SLA, and what the customer scored the
 * outcome. No subject, no body, no customer name leaves here.
 */
router.get('/api/admin/cx-performance', requireAuth, requireAdminOrStaff,
  requireAnyPermission(PERMISSIONS.MANAGE_INBOX, PERMISSIONS.VIEW_PERF_CX), async (req, res) => {
    try {
      const tenant = [req.tenantId];
      // TIMESTAMPDIFF in minutes: a first response is a customer-visible
      // promise, and hours would round the SLA question away.
      const AGENT_FIGURES = `
        SELECT COALESCE(NULLIF(TRIM(t.assigned_to_name),''), s.name, '—') name,
               t.assigned_to_id id,
               COUNT(*) tickets,
               SUM(CASE WHEN t.status IN ('open','pending','in_progress') THEN 1 ELSE 0 END) open_tickets,
               SUM(CASE WHEN t.resolved_at IS NOT NULL THEN 1 ELSE 0 END) resolved,
               SUM(CASE WHEN t.sla_breached=1 THEN 1 ELSE 0 END) sla_breached,
               ROUND(AVG(CASE WHEN t.first_response_at IS NOT NULL
                              THEN TIMESTAMPDIFF(MINUTE, t.created_at, t.first_response_at) END)) avg_first_response_minutes,
               ROUND(AVG(t.csat_score), 2) avg_csat,
               COUNT(t.csat_score) csat_answers
          FROM support_tickets t
          LEFT JOIN staff s ON s.id=t.assigned_to_id AND s.tenant_id=t.tenant_id
         WHERE t.tenant_id=? AND t.deleted_at IS NULL
         GROUP BY t.assigned_to_id, name
         ORDER BY tickets DESC`;

      const [[byAgent], [[totals]], [byStatus], [conversations]] = await Promise.all([
        pool.query(AGENT_FIGURES, tenant),
        pool.query(
          `SELECT COUNT(*) tickets,
                  SUM(CASE WHEN status IN ('open','pending','in_progress') THEN 1 ELSE 0 END) open_tickets,
                  SUM(CASE WHEN resolved_at IS NOT NULL THEN 1 ELSE 0 END) resolved,
                  SUM(CASE WHEN sla_breached=1 THEN 1 ELSE 0 END) sla_breached,
                  ROUND(AVG(CASE WHEN first_response_at IS NOT NULL
                                 THEN TIMESTAMPDIFF(MINUTE, created_at, first_response_at) END)) avg_first_response_minutes,
                  ROUND(AVG(csat_score), 2) avg_csat,
                  COUNT(csat_score) csat_answers,
                  SUM(CASE WHEN assigned_to_id IS NULL THEN 1 ELSE 0 END) unassigned
             FROM support_tickets WHERE tenant_id=? AND deleted_at IS NULL`, tenant),
        pool.query(
          `SELECT status, COUNT(*) n FROM support_tickets
            WHERE tenant_id=? AND deleted_at IS NULL GROUP BY status ORDER BY n DESC`, tenant),
        // The shared inbox, by whoever is carrying it.
        pool.query(
          `SELECT COALESCE(NULLIF(TRIM(assigned_to_staff_name),''), '—') name,
                  assigned_to_staff_id id, COUNT(*) conversations,
                  COALESCE(SUM(unread_count),0) unread
             FROM inbox_conversations WHERE tenant_id=?
            GROUP BY assigned_to_staff_id, name ORDER BY conversations DESC`, tenant),
      ]);

      const number = value => (value === null || value === undefined ? null : Number(value));
      res.json({
        totals: {
          tickets: Number(totals?.tickets || 0),
          open: Number(totals?.open_tickets || 0),
          resolved: Number(totals?.resolved || 0),
          slaBreached: Number(totals?.sla_breached || 0),
          unassigned: Number(totals?.unassigned || 0),
          avgFirstResponseMinutes: number(totals?.avg_first_response_minutes),
          avgCsat: number(totals?.avg_csat),
          csatAnswers: Number(totals?.csat_answers || 0),
        },
        byStatus: byStatus.map(row => ({ status: String(row.status || '').toLowerCase(), count: Number(row.n || 0) })),
        byAgent: byAgent.map(row => ({
          id: row.id, name: row.name,
          tickets: Number(row.tickets || 0),
          open: Number(row.open_tickets || 0),
          resolved: Number(row.resolved || 0),
          slaBreached: Number(row.sla_breached || 0),
          avgFirstResponseMinutes: number(row.avg_first_response_minutes),
          avgCsat: number(row.avg_csat),
          csatAnswers: Number(row.csat_answers || 0),
        })),
        inbox: conversations.map(row => ({
          id: row.id, name: row.name,
          conversations: Number(row.conversations || 0),
          unread: Number(row.unread || 0),
        })),
        // Whether this caller may also open the tickets themselves.
        canSeeDetail: Boolean(req.isSuperAdmin) || hasPermission(req.staffRecord, PERMISSIONS.MANAGE_INBOX),
      });
    } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
  });

router.get('/api/admin/cs/inbox', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const { department, status } = req.query;
    // «الفرع»: a branch's clients' problems (DAQQI, TAGAMOA, …), or «المركزي» —
    // everything not in a branch's own queue.
    const branchFilter = String(req.query.branch || '').trim().toUpperCase();
    // «اي مشكله قديمه بتتحل المفروض بتتمسح من الشاشه الرئيسية لكن لازم يكون في تاب داخلي لكل المشاكل القديمه ومتتمسحش»:
    // the screen shows the work in hand (open, under follow-up); every solved or closed problem is in the archive,
    // paged and searchable, with no cap of 300 — nothing is deleted, only moved out of the way.
    const archive = String(req.query.archive || '') === '1';
    // Both lists are paged by the server (a hundred at the most) and filtered by it: the work in hand by its tile (`view`: waiting, overdue, under follow-up),
    // category, priority, owner and the words typed, the archive by the same. The figures over the tabs come from `counts`, over every ticket in the scope.
    const { limit, offset } = pageOf(req.query);
    const view = ['overdue', 'pending'].includes(String(req.query.view || '')) ? String(req.query.view) : 'waiting';
    const where = ['t.tenant_id = ?', 't.deleted_at IS NULL'];
    const params = [req.tenantId];
    const scope = ticketScope(req);
    where.push(scope.sql);
    params.push(...scope.params);
    // «المفروض يكون متخصص فقط لمشاكل السايت والسيسيتم»: whoever sees every
    // department — the administration — gets the support queue here, not sales'
    // questions or the accounts' refunds (each has its page). Department staff
    // keep their own queue: collection reads its billing tickets here.
    // Since tickets and the inbox became one page (8 Oct 2026), «كل الأقسام»
    // is a choice, and what was escalated to the administration stays in view.
    const unscoped = scope.sql === '1=1';
    if (department && department !== 'all') { where.push('t.department = ?'); params.push(department); }
    // A client's complaint goes to the administration (9 Oct 2026), so it is here too.
    // And whatever a client wrote on the site — the contact form, their dashboard,
    // the assistant — whichever department it went to: «اتاكد ان اي تواصل من
    // العملاء من السايت بيسمع في الصفحه دي» (10 Oct 2026).
    // A branch's own queue (lib/ticketBranchQueue.js) is in view as well.
    else if (!department && unscoped) {
      const queues = ['support', 'management', ...Object.keys(DEPARTMENT_BRANCH)];
      where.push(`(t.department IN (${queues.map(() => '?').join(',')}) OR t.escalated_at IS NOT NULL OR t.channel IN (${WEBSITE_CHANNELS.map(() => '?').join(',')}))`);
      params.push(...queues, ...WEBSITE_CHANNELS);
    }
    if (branchFilter === 'CENTRAL') {
      where.push(`(t.department IS NULL OR t.department NOT IN (${Object.keys(DEPARTMENT_BRANCH).map(() => '?').join(',')}))`);
      params.push(...Object.keys(DEPARTMENT_BRANCH));
    } else if (branchFilter && branchFilter !== 'ALL') {
      const wanted = normalizeBranch(branchFilter, null);
      if (!wanted) return res.status(400).json({ error: 'Unknown branch' });
      where.push('(t.branch = ? OR (t.branch IS NULL AND t.subscriber_id IN (SELECT id FROM subscribers WHERE tenant_id=t.tenant_id AND branch=?)))');
      params.push(wanted, wanted);
    }
    // Which kind: the clients' own problems, or the internal cases the staff raised (none: both).
    const origin = ['staff', 'client'].includes(String(req.query.origin || '')) ? String(req.query.origin) : '';
    const originClause = origin ? [origin === 'staff' ? STAFF_ORIGIN_SQL : `NOT ${STAFF_ORIGIN_SQL}`] : [];
    const statusParams = [];
    let statusClause = `t.status IN ('open','in_progress')`;
    if (archive) statusClause = `t.status IN ('resolved','closed')`;
    else if (status && status !== 'open') { statusClause = 't.status = ?'; statusParams.push(status); }
    else if (view === 'pending') statusClause = `t.status = 'in_progress'`;
    else if (view === 'overdue') statusClause = SLA_SQL.overdue;
    const filters = ticketListFilters(req);
    const listWhere = [...where, ...originClause, ...filters.where, statusClause];
    const listParams = [...params, ...filters.params, ...statusParams];
    // «رسائل الموقع» only: no tickets, so the page and the total are the messages' alone.
    if (req.query.source === 'contact') listWhere.push('1=0');
    // Every un-triaged website contact message (not converted to a ticket yet) counts with the work in hand — and the archive
    // with its answered ones. Only the «technical» ones showed; the rest waited in «رسائل التواصل» and the
    // service team never saw them. A course or price question is a lead as well (routes/public.js).
    const contactsApply = origin !== 'staff' && (!department || department === 'all') && ['', 'ALL', 'CENTRAL'].includes(branchFilter);
    const contactState = "LOWER(COALESCE(status,'new'))";
    const WAITING_CONTACTS = "('new','read','pending','unread')";
    const ANSWERED_CONTACTS = "('replied','done','closed','resolved')";
    const contactStates = archive ? ANSWERED_CONTACTS : WAITING_CONTACTS;
    const countedContacts = contactsApply
      ? pool.query(
        `SELECT SUM(${contactState} IN ${WAITING_CONTACTS}) AS waiting, SUM(${contactState} IN ('read','pending')) AS pending,
                SUM(${contactState} IN ${WAITING_CONTACTS} AND created_at < NOW() - INTERVAL 24 HOUR) AS overdue,
                TIMESTAMPDIFF(MINUTE, MIN(CASE WHEN ${contactState} IN ${WAITING_CONTACTS} THEN created_at END), NOW()) AS oldest_minutes,
                SUM(${contactState} IN ${ANSWERED_CONTACTS}) AS answered
           FROM contact_messages WHERE tenant_id = ? AND converted_ticket_id IS NULL`, [req.tenantId])
      : Promise.resolve([[{}]]);
    // The messages list itself comes with the first page, narrowed by the same words, priority and tile.
    const contactNarrow = [];
    const contactParams = [req.tenantId];
    const wantsContacts = contactsApply && offset === 0 && req.query.source !== 'ticket' && !req.query.category && !req.query.sla && (!req.query.assignee || req.query.assignee === 'none')
      && (!status || status === 'open');
    if (req.query.priority) { contactNarrow.push('priority = ?'); contactParams.push(String(req.query.priority)); }
    if (!archive && view === 'pending') contactNarrow.push(`${contactState} IN ('read','pending')`);
    if (!archive && view === 'overdue') contactNarrow.push('created_at < NOW() - INTERVAL 24 HOUR');
    const words = String(req.query.q || '').trim();
    if (words) {
      contactNarrow.push('(subject LIKE ? OR name LIKE ? OR email LIKE ? OR phone LIKE ? OR message LIKE ?)');
      contactParams.push(...Array(5).fill(`%${words}%`));
    }
    const [[rows], [[{ total }]], [byOrigin], [owners], [categoryRows], [[contactCounts]], [contactRows]] = await Promise.all([
      pool.query(
        `SELECT t.id, t.subject, t.subscriber_name, t.subscriber_email, t.status, t.priority,
                t.category, t.department, t.channel, t.assigned_to, t.sla_due_at,
                t.first_response_at, t.escalated_at, t.escalation_kind, t.root_cause, t.next_contact_at, t.created_at, t.resolved_at,
                LEFT(t.body, 400) AS body, t.resolution_note, t.subscriber_id, t.refund_request_id,
                -- The refund it became, and where that stands: a ticket closed into a refund still waiting is not a problem solved (2 Dec 2026).
                (SELECT rr.status FROM refund_requests rr WHERE rr.id = t.refund_request_id AND rr.tenant_id = t.tenant_id) AS refund_status,
                sb.phone AS subscriber_phone, sb.client_code,
                IF(${STAFF_ORIGIN_SQL}, 'staff', 'client') AS origin,
                s.name AS assignee_name,
                COALESCE(t.branch, sb.branch) AS branch,
                -- Who opened it: the employee, or (older tickets) the «created» event's actor.
                COALESCE(t.created_by_name, (SELECT te.actor_name FROM ticket_events te
                   WHERE te.ticket_id = t.id AND te.tenant_id = t.tenant_id AND te.event_type = 'created' AND te.actor_id IS NOT NULL
                   ORDER BY te.created_at LIMIT 1)) AS raised_by_name,
                (SELECT COUNT(*) FROM ticket_replies tr WHERE tr.ticket_id = t.id AND tr.tenant_id=t.tenant_id) AS reply_count
           FROM support_tickets t
           LEFT JOIN staff s ON s.id = t.assigned_to AND s.tenant_id=t.tenant_id
           LEFT JOIN subscribers sb ON sb.id = t.subscriber_id AND sb.tenant_id=t.tenant_id
          WHERE ${listWhere.join(' AND ')}
          ORDER BY ${archive ? 'COALESCE(t.resolved_at, t.updated_at) DESC' : 't.created_at ASC'}, t.id ASC
          LIMIT ${limit} OFFSET ${offset}`, listParams),
      pool.query(`SELECT COUNT(*) AS total FROM support_tickets t WHERE t.tenant_id = ? AND ${listWhere.slice(1).join(' AND ')}`, listParams),
      // The tabs' figures, from the database in the same scope: each kind's work in hand, what waits longest, what is late, what is under
      // follow-up, and its archive (the archive tab's badge) — over every ticket, never over the page.
      pool.query(
        `SELECT IF(${STAFF_ORIGIN_SQL}, 'staff', 'client') AS origin,
                SUM(${ACTIVE_SQL}) AS active, SUM(${CLOSED_SQL}) AS archived, SUM(t.status = 'in_progress') AS pending,
                SUM(${SLA_SQL.overdue} AND ${ACTIVE_SQL}) AS overdue,
                TIMESTAMPDIFF(MINUTE, MIN(CASE WHEN ${ACTIVE_SQL} THEN t.created_at END), NOW()) AS oldest_minutes
           FROM support_tickets t WHERE t.tenant_id = ? AND ${where.slice(1).join(' AND ')} GROUP BY 1`, params),
      // The choices of the owner and type filters: whoever holds a ticket in view, and the types in view.
      pool.query(
        `SELECT DISTINCT t.assigned_to AS id, s.name FROM support_tickets t JOIN staff s ON s.id = t.assigned_to AND s.tenant_id = t.tenant_id
          WHERE ${[...where, ...originClause, statusClause].join(' AND ')}`, [...params, ...statusParams]),
      pool.query(
        `SELECT DISTINCT t.category FROM support_tickets t WHERE t.tenant_id = ? AND ${[...where.slice(1), ...originClause, statusClause].join(' AND ')}`, [...params, ...statusParams]),
      countedContacts,
      wantsContacts
        ? pool.query(
          `SELECT id, name, email, phone, subject, message, status, priority, created_at
             FROM contact_messages WHERE tenant_id = ? AND converted_ticket_id IS NULL
               AND LOWER(COALESCE(status,'new')) IN ${contactStates}${contactNarrow.map(c => ` AND ${c}`).join('')}
            ORDER BY created_at DESC LIMIT 100`, contactParams)
        : Promise.resolve([[]]),
    ]);
    const tickets = rows.map(r => ({ ...r, kind: 'ticket', sla: slaFlag(r) }));
    const originCounts = { client: { active: 0, archived: 0 }, staff: { active: 0, archived: 0 } };
    const counts = { waiting: 0, pending: 0, overdue: 0, oldestHours: 0 };
    let oldestMinutes = 0;
    for (const row of byOrigin) {
      originCounts[row.origin] = { active: Number(row.active) || 0, archived: Number(row.archived) || 0 };
      if (origin && row.origin !== origin) continue;
      counts.waiting += Number(row.active) || 0;
      counts.pending += Number(row.pending) || 0;
      counts.overdue += Number(row.overdue) || 0;
      oldestMinutes = Math.max(oldestMinutes, Number(row.oldest_minutes) || 0);
    }
    if (contactsApply) {
      counts.waiting += Number(contactCounts.waiting) || 0;
      counts.pending += Number(contactCounts.pending) || 0;
      counts.overdue += Number(contactCounts.overdue) || 0;
      oldestMinutes = Math.max(oldestMinutes, Number(contactCounts.oldest_minutes) || 0);
    }
    counts.oldestHours = Math.round(oldestMinutes / 60);
    const archiveCount = origin ? originCounts[origin].archived : originCounts.client.archived + originCounts.staff.archived;

    const contacts = contactRows.map(r => ({
      id: r.id, kind: 'contact', subject: r.subject || 'رسالة تواصل',
      subscriber_name: r.name, subscriber_email: r.email, phone: r.phone,
      preview: String(r.message || '').slice(0, 140), status: String(r.status || 'new').toLowerCase(),
      priority: r.priority || 'medium', created_at: r.created_at, sla: 'untriaged',
    }));
    const [[{ contactsTotal }]] = wantsContacts
      ? await pool.query(`SELECT COUNT(*) AS contactsTotal FROM contact_messages WHERE tenant_id = ? AND converted_ticket_id IS NULL
               AND LOWER(COALESCE(status,'new')) IN ${contactStates}${contactNarrow.map(c => ` AND ${c}`).join('')}`, contactParams)
      : [[{ contactsTotal: 0 }]];
    res.json({
      tickets, contacts, contactsTotal: Number(contactsTotal) || 0,
      websiteMessages: { active: contactsApply ? Number(contactCounts.waiting) || 0 : 0, archived: contactsApply ? Number(contactCounts.answered) || 0 : 0 }, total: Number(total) || 0, limit, offset,
      archiveCount, originCounts, counts,
      filterOptions: { owners: owners.map(o => ({ id: o.id, name: o.name })), categories: categoryRows.map(c => c.category).filter(Boolean) },
      categories: CATEGORY_META, departments: DEPARTMENT_LABEL, branchQueues: Object.values(DEPARTMENT_BRANCH),
    });
  } catch (e) { logger.error('[cs/inbox]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── CONVERT TO A REFUND ─────────────────────────────────────────────────────
//
// POST /api/admin/tickets/:id/convert-to-refund   { payment_id? | course_item?, amount, currency?, refund_method?, reason? }
//
// «لازم يكون في زر تحويل لاسترداد لو العميل مشكلته متحلتش وهنا بيتشال خالص بيروح قسم الاسترداد ولكن بيروح معاه كل
// التفاصيل اللي حصلت قبل كدا في المشكلة». The refund request is opened by the same code and checks as any other
// (routes/admin-utils.js createRefundByAdmin) — without the permission to decide refunds, since only a request is made
// and its approval stays with the refunds desk — then it takes the ticket's history with it, and the ticket is closed
// and points at the refund. Nothing is deleted: the ticket sits in the archive, the refund shows where it came from.
router.post('/api/admin/tickets/:id/convert-to-refund', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const [[ticket]] = await pool.query('SELECT * FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [req.params.id, req.tenantId]);
    if (!ticket || !await canReachTicket(req, ticket)) return res.status(404).json({ error: 'Not found' });
    if (ticket.refund_request_id) return res.status(409).json({ error: 'المشكلة دي اتحوّلت لاسترداد قبل كده', code: 'ALREADY_REFUND', refundId: ticket.refund_request_id });
    if (CLOSED_STATUSES.includes(String(ticket.status || '').toLowerCase())) {
      return res.status(409).json({ error: 'المشكلة دي اتقفلت — افتحها الأول لو لسه عايز تحوّلها لاسترداد', code: 'TICKET_CLOSED' });
    }
    if (!ticket.subscriber_id) return res.status(400).json({ error: 'المشكلة دي مش مربوطة بعميل — اربطها بملف العميل الأول', code: 'NO_CLIENT' });

    const [replies] = await pool.query('SELECT id, ticket_id, author_type, author_name, body, created_at FROM ticket_replies WHERE ticket_id=? AND tenant_id=? ORDER BY created_at ASC', [ticket.id, req.tenantId]);
    const [timeline] = await pool.query('SELECT event_type, actor_name, from_value, to_value, detail, created_at FROM ticket_events WHERE ticket_id=? AND tenant_id=? ORDER BY created_at ASC', [ticket.id, req.tenantId]);
    const history = require('../lib/ticketHistory').buildTicketHistory({ ticket, replies, timeline });

    const body = req.body || {};
    const reason = cleanText(body.reason, 600) || cleanText(ticket.subject, 300) || 'مشكلة متحلتش';
    const createRefund = require('./admin-utils').createRefundByAdmin;
    const captured = { statusCode: 200, body: null };
    const fakeRes = { status(code) { captured.statusCode = code; return this; }, json(payload) { captured.body = payload; return this; }, set() { return this; } };
    const asRefund = Object.create(req);
    asRefund.body = {
      subscriber_id: ticket.subscriber_id, payment_id: body.payment_id || null, course_item: body.course_item || null,
      amount: body.amount, currency: body.currency || 'EGP', refund_method: body.refund_method || null,
      reason: `من مشكلة #${ticket.ticket_code || ticket.id.slice(0, 8)}: ${reason}`,
    };
    await createRefund(asRefund, fakeRes);
    if (captured.statusCode >= 400 || !captured.body?.id) {
      return res.status(captured.statusCode >= 400 ? captured.statusCode : 500).json(captured.body || { error: 'تعذر فتح طلب الاسترداد' });
    }
    const refundId = captured.body.id;
    const actor = await actorOf(req);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      // The history rides on the refund (unless an older request for the same payment was reused and already has one).
      await conn.query(
        'UPDATE refund_requests SET ticket_id=?, ticket_code=?, ticket_history=? WHERE id=? AND tenant_id=? AND ticket_id IS NULL',
        [ticket.id, ticket.ticket_code || ticketCodeOf(ticket.id), history, refundId, req.tenantId]);
      await conn.query(
        `UPDATE support_tickets SET status='closed', closed_reason=?, refund_request_id=?, resolved_at=COALESCE(resolved_at, NOW()), updated_at=NOW()
          WHERE id=? AND tenant_id=?`, ['اتحوّلت لطلب استرداد', refundId, ticket.id, req.tenantId]);
      await logTicketEvent(conn, {
        tenantId: req.tenantId, ticketId: ticket.id, type: 'status_changed', actorId: actor.id, actorName: actor.name,
        from: ticket.status, to: 'closed', detail: `اتحوّلت لطلب استرداد #${String(refundId).slice(0, 8)}`,
      });
      await conn.commit();
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally { conn.release(); }
    await logClientEvent(pool, {
      tenantId: req.tenantId, subscriberId: ticket.subscriber_id, action: 'ticket_to_refund', actor: actor.name,
      label: `المشكلة «${String(ticket.subject || '').slice(0, 120)}» اتحوّلت لطلب استرداد`,
    }).catch(() => {});
    res.json({ ok: true, refundId, skipped: Boolean(captured.body.skipped) });
  } catch (e) { logger.error('[cs/convert-to-refund]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── STATS + AGENT WORKLOAD ───────────────────────────────────────────────────
router.get('/api/admin/cs/stats', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const scope = ticketScope(req);
    const [[counts]] = await pool.query(
      `SELECT
         SUM(status='open') AS open,
         SUM(status='in_progress') AS in_progress,
         SUM(status IN ('resolved','closed')) AS closed,
         SUM(status IN ('open','in_progress') AND sla_due_at IS NOT NULL AND sla_due_at < NOW() AND first_response_at IS NULL) AS overdue,
         AVG(CASE WHEN first_response_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, created_at, first_response_at) END) AS avg_first_response_min
       FROM support_tickets t WHERE t.tenant_id=? AND t.deleted_at IS NULL AND ${scope.sql}`,
      [req.tenantId, ...scope.params]);
    const [byDept] = await pool.query(
      `SELECT COALESCE(department,'—') AS department, COUNT(*) AS total,
              SUM(status IN ('open','in_progress')) AS open
         FROM support_tickets t
        WHERE t.tenant_id=? AND t.deleted_at IS NULL AND ${scope.sql}
        GROUP BY department`, [req.tenantId, ...scope.params]);
    const [workload] = await pool.query(
      `SELECT s.id, s.name, s.role,
              SUM(t.status IN ('open','in_progress')) AS open_tickets,
              SUM(t.status IN ('resolved','closed')) AS closed_tickets
         FROM staff s JOIN support_tickets t ON t.assigned_to = s.id AND t.tenant_id=s.tenant_id
         WHERE s.tenant_id=? AND t.deleted_at IS NULL AND ${scope.sql}
        GROUP BY s.id ORDER BY open_tickets DESC LIMIT 30`,
      [req.tenantId, ...scope.params]);
    res.json({ counts, byDept, workload });
  } catch (e) { logger.error('[cs/stats]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── LIST + DETAIL ────────────────────────────────────────────────────────────
// The columns a ticket list shows. Never the whole row: the body, the CSAT token and the tags stay in the one ticket's own read.
const TICKET_LIST_COLUMNS = `t.id, t.ticket_code, t.subject, t.subscriber_id, t.subscriber_name, t.subscriber_email, t.status, t.priority, t.category, t.department, t.channel,
              t.assigned_to, t.sla_due_at, t.first_response_at, t.escalated_at, t.created_at, t.updated_at, t.resolved_at, t.branch`;
const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
router.get('/api/admin/tickets', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    // One page of the tickets the caller may see, filtered in SQL, and — apart from the page — the figures over ALL of them
    // (per status, per kind, mine, overdue): a screen reads its counters from `counts`, never from the rows it holds.
    const status = String(req.query.status || '');
    if (status && status !== 'active' && !TICKET_STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status' });
    const kind = String(req.query.kind || '');
    if (kind && !['client', 'staff'].includes(kind)) return res.status(400).json({ error: 'Unknown kind' });
    const scope = ticketScope(req);
    const base = ['t.tenant_id = ?', 't.deleted_at IS NULL', scope.sql];
    const baseParams = [req.tenantId, ...scope.params];
    const filters = ticketListFilters(req);
    const listWhere = [...base, ...filters.where];
    const listParams = [...baseParams, ...filters.params];
    if (status === 'active') listWhere.push(ACTIVE_SQL);
    else if (status) { listWhere.push('t.status = ?'); listParams.push(status); }
    if (kind) listWhere.push(kind === 'staff' ? STAFF_ORIGIN_SQL : `NOT ${STAFF_ORIGIN_SQL}`);
    const { limit, offset } = pageOf(req.query);
    const [[rows], [[{ total }]], [grouped]] = await Promise.all([
      pool.query(
        `SELECT ${TICKET_LIST_COLUMNS}, s.name AS assignee_name, IF(${STAFF_ORIGIN_SQL}, 'staff', 'client') AS origin,
                (SELECT COUNT(*) FROM ticket_replies tr WHERE tr.ticket_id=t.id AND tr.tenant_id=t.tenant_id) AS reply_count
           FROM support_tickets t LEFT JOIN staff s ON s.id=t.assigned_to AND s.tenant_id=t.tenant_id
          WHERE ${listWhere.join(' AND ')}
          ORDER BY (t.status IN ('resolved','closed')) ASC, t.created_at DESC, t.id ASC LIMIT ${limit} OFFSET ${offset}`, listParams),
      pool.query(`SELECT COUNT(*) AS total FROM support_tickets t WHERE t.tenant_id = ? AND ${listWhere.slice(1).join(' AND ')}`, listParams),
      pool.query(
        `SELECT t.status, IF(${STAFF_ORIGIN_SQL}, 'staff', 'client') AS kind, COUNT(*) AS n,
                SUM(t.assigned_to = ?) AS mine, SUM(${SLA_SQL.overdue}) AS overdue
           FROM support_tickets t WHERE t.tenant_id = ? AND ${base.slice(1).join(' AND ')} GROUP BY 1, 2`, [req.staffRecord?.id || '', ...baseParams]),
    ]);
    const counts = { all: 0, byStatus: {}, byKind: { client: 0, staff: 0 }, mine: 0, overdue: 0 };
    for (const row of grouped) {
      const n = Number(row.n) || 0;
      counts.all += n;
      counts.byStatus[row.status] = (counts.byStatus[row.status] || 0) + n;
      counts.byKind[row.kind] += n;
      counts.mine += Number(row.mine) || 0;
      counts.overdue += Number(row.overdue) || 0;
    }
    res.json({ tickets: rows.map(r => ({ ...r, sla: slaFlag(r) })), total: Number(total) || 0, limit, offset, counts });
  } catch (e) { logger.error('[cs/list]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/api/admin/tickets/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const [[t]] = await pool.query('SELECT * FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [req.params.id, req.tenantId]);
    if (!await canReachTicket(req, t)) return res.status(404).json({ error: 'Not found' });
    const [replies] = await pool.query('SELECT id, ticket_id, author_type, author_name, body, is_internal, created_at FROM ticket_replies WHERE ticket_id=? AND tenant_id=? ORDER BY created_at ASC', [req.params.id, req.tenantId]);
    const [timeline] = await pool.query('SELECT event_type, actor_name, from_value, to_value, detail, created_at FROM ticket_events WHERE ticket_id=? AND tenant_id=? ORDER BY created_at ASC', [req.params.id, req.tenantId]);
    // Linked origin entity (what the ticket is actually about).
    let linked = null;
    try {
      if (t.subscriber_id) {
        const [[sub]] = await pool.query('SELECT id, name, email, phone, client_code, branch FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [t.subscriber_id, req.tenantId]);
        if (sub) linked = { type: 'subscriber', ...sub };
      }
      if (t.source_type === 'payment' && t.source_id) {
        const [[p]] = await pool.query('SELECT id, amount, currency, payment_type, status, `date` FROM payments WHERE id=? AND tenant_id=? LIMIT 1', [t.source_id, req.tenantId]);
        if (p) linked = { type: 'payment', ...p, subscriber: linked };
      }
    } catch (error) {
      logger.warn('[cs/detail-linked]', { ticketId: req.params.id, error: error.message });
    }
    // Whether the client has the chat open right now: staff write in it only then (lib/ticketChat.js).
    const chat = await clientChatState(pool, req.tenantId, t).catch(() => ({ open: false, lastSeen: null }));
    // What a refund could come out of, for «تحويل لاسترداد»: the client's paid payments, newest first.
    let refundablePayments = [];
    if (t.subscriber_id) {
      const [paid] = await pool.query(
        `SELECT p.id, p.amount, p.currency, p.payment_method, p.\`date\`, p.course_id, p.bundle_id, COALESCE(c.title, b.title, p.item_title) AS title
           FROM payments p LEFT JOIN courses c ON c.id=p.course_id AND c.tenant_id=p.tenant_id LEFT JOIN bundles b ON b.id=p.bundle_id AND b.tenant_id=p.tenant_id
          WHERE p.tenant_id=? AND p.subscriber_id=? AND p.status='paid' AND p.deleted_at IS NULL AND p.amount > 0
          ORDER BY p.\`date\` DESC LIMIT 30`, [req.tenantId, t.subscriber_id]).catch(() => [[]]);
      refundablePayments = (paid || []).map(row => ({
        id: row.id, amount: Number(row.amount) || 0, currency: row.currency || 'EGP', method: row.payment_method || null,
        title: row.title || '', date: row.date, courseItem: row.bundle_id ? `bundle:${row.bundle_id}` : (row.course_id || ''),
      }));
    }
    const attachments = await ticketAttachmentList(pool, { tenantId: req.tenantId, ticketId: t.id });
    const origin = t.created_by_id || ['internal', 'phone'].includes(t.channel) ? 'staff' : 'client';
    res.json({ ...t, origin, sla: slaFlag(t), replies, timeline, linked, chat, refundablePayments, attachments });
  } catch (e) { logger.error('[cs/detail]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The picture a client attached, for the inbox drawer (asked on click, never in a list).
router.get('/api/admin/tickets/:id/attachments/:attachmentId', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const [[t]] = await pool.query('SELECT * FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1', [req.params.id, req.tenantId]);
    if (!await canReachTicket(req, t)) return res.status(404).json({ error: 'Not found' });
    const image = await ticketAttachmentImage(pool, { tenantId: req.tenantId, ticketId: t.id, attachmentId: req.params.attachmentId });
    if (!image) return res.status(404).json({ error: 'الصورة مش موجودة' });
    res.json({ image });
  } catch (e) { logger.error('[cs/attachment]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── CREATE (staff, e.g. phone/whatsapp intake) ───────────────────────────────
router.post('/api/admin/cs/tickets', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const { category, priority, channel } = req.body;
    // «الفرع اللي بينقل مشكلة لازم هو يحدد درجة الأولوية» — a problem passed on from a
    // client's row carries the priority its sender chose, never one made up for it.
    if (channel === 'internal' && !VALID_PRIORITIES.has(String(priority || '').toLowerCase())) {
      return res.status(400).json({ error: 'حدّد أولوية المشكلة قبل ما تبعتها', code: 'PRIORITY_REQUIRED' });
    }
    let subscriber_id = req.body.subscriber_id || null;
    let email = cleanText(req.body.email, 320) || null;
    let name = cleanText(req.body.name, 255) || null;
    const subject = cleanText(req.body.subject, TEXT_LIMITS.subject);
    const body = cleanText(req.body.body, TEXT_LIMITS.body);
    if (!subject || !body) return res.status(400).json({ error: 'subject and body required' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    // A call taken by phone: the number finds the client, so the ticket and
    // its resolution land on their file like one opened from their row.
    const phoneClause = !subscriber_id && phoneIdentityClause(req.body.phone);
    if (phoneClause) {
      const [[byPhone]] = await conn.query(
        `SELECT id FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND ${phoneClause.sql} LIMIT 1`,
        [req.tenantId, ...phoneClause.params]);
      subscriber_id = byPhone?.id || null;
    }
    if (subscriber_id) {
      const [[subscriber]] = await conn.query(
        'SELECT id,email,name FROM subscribers WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
        [subscriber_id, req.tenantId]
      );
      if (!subscriber) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Subscriber not found' }); }
      email = subscriber.email || email;
      name = subscriber.name || name;
    }
    const actor = await actorOf(req);
    const r = await createRoutedTicket(conn, {
      tenantId: req.tenantId, subscriberId: subscriber_id, email, name, subject, body,
      category, priority, channel: channel || 'phone', actor,
      raisedBy: actor, branch: req.staffRecord?.branch_id ? branchForId(req.staffRecord.branch_id, '') || null : null,
    });
    // On the client's file: the problem, who raised it, and where it went.
    if (subscriber_id) {
      await logClientEvent(conn, {
        tenantId: req.tenantId, subscriberId: subscriber_id, action: 'problem_ticket_opened', actor: actor.name,
        label: `${category === 'complaint' ? 'شكوى' : 'فتح تيكت مشكلة'} لـ${DEPARTMENT_LABEL[r.department] || 'خدمة العملاء'}${r.assignee ? ` (${r.assignee.name})` : ''}: «${subject}» — ${body.slice(0, 500)}`,
      });
    }
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, ...r });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[cs/create]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── CONVERT a website contact message → routed ticket ────────────────────────
router.post('/api/admin/cs/contact/:id/convert', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[c]] = await conn.query('SELECT * FROM contact_messages WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!c) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (c.converted_ticket_id) { await conn.rollback(); conn.release(); conn = null; return res.status(409).json({ error: 'Already converted', ticketId: c.converted_ticket_id }); }
    // Link to an existing subscriber by email/phone if we can.
    let subId = null;
    const contactEmail = String(c.email || '').toLowerCase().trim();
    const contactPhone = String(c.phone || '').trim();
    if (contactEmail || contactPhone) {
      const conditions = [];
      const identityParams = [req.tenantId];
      if (contactEmail) {
        conditions.push('(email IS NOT NULL AND LOWER(TRIM(email))=?)');
        identityParams.push(contactEmail);
      }
      if (contactPhone) {
        conditions.push('(phone IS NOT NULL AND TRIM(phone)=?)');
        identityParams.push(contactPhone);
      }
      const [[sub]] = await conn.query(
        `SELECT id FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL AND (${conditions.join(' OR ')})
          LIMIT 1`,
        identityParams
      );
      subId = sub?.id || null;
    }
    const actor = await actorOf(req);
    const r = await createRoutedTicket(conn, {
      tenantId: req.tenantId, subscriberId: subId, email: c.email, name: c.name,
      subject: c.subject || 'رسالة من نموذج التواصل', body: c.message,
      category: req.body.category, priority: req.body.priority, channel: 'web_contact',
      sourceType: 'contact_message', sourceId: c.id, actor,
    });
    await conn.query("UPDATE contact_messages SET status='REPLIED', converted_ticket_id=? WHERE id=? AND tenant_id=?", [r.id, c.id, req.tenantId]);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: r.id, type: 'converted', actorId: actor.id, actorName: actor.name, from: 'contact_message', detail: c.subject || null });
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, ...r });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[cs/convert]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── RE-ROUTE (change category → recompute dept + reassign) ───────────────────
router.put('/api/admin/tickets/:id/route', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const { category, priority } = req.body;
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[t]] = await conn.query('SELECT category,department,priority,assigned_to,escalated_at,created_by_id FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!t) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (!await canReachTicket(req, t)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const cat = CATEGORY_META[category] ? category : t.category;
    const dept = resolveDepartment(cat);
    const prio = VALID_PRIORITIES.has(String(priority || '').toLowerCase())
      ? String(priority).toLowerCase()
      : t.priority;
    const assignee = await pickAssignee(conn, req.tenantId, dept);
    await conn.query('UPDATE support_tickets SET category=?, department=?, priority=?, assigned_to=?, updated_at=NOW() WHERE id=? AND tenant_id=?',
      [cat, dept, prio, assignee?.id || null, req.params.id, req.tenantId]);
    const actor = await actorOf(req);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: req.params.id, type: 'routed', actorId: actor.id, actorName: actor.name, from: `${DEPARTMENT_LABEL[t.department] || t.department || '—'}`, to: `${DEPARTMENT_LABEL[dept] || dept}${assignee ? ' → ' + assignee.name : ''}` });
    await conn.commit(); conn.release(); conn = null;
    if (assignee?.id) createNotification('ticket', 'تذكرة موجّهة إليك', `تم تحويل تذكرة إلى قسمك`, { ticketId: req.params.id }, req.tenantId, assignee.id).catch(() => {});
    res.json({ ok: true, department: dept, assignee });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cs/route]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/cs/contact/:id/status', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  if (!['NEW', 'READ', 'REPLIED'].includes(status)) {
    return res.status(400).json({ error: 'Invalid contact status' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[contact]] = await conn.query(
      'SELECT id,status FROM contact_messages WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!contact) {
      await conn.rollback();
      return res.status(404).json({ error: 'Contact message not found' });
    }
    const transitions = {
      NEW: new Set(['NEW', 'READ', 'REPLIED']),
      READ: new Set(['READ', 'NEW', 'REPLIED']),
      REPLIED: new Set(['REPLIED', 'READ']),
    };
    if (!transitions[contact.status]?.has(status)) {
      await conn.rollback();
      return res.status(409).json({ error: `Invalid contact transition: ${contact.status} -> ${status}` });
    }
    await conn.query(
      'UPDATE contact_messages SET status=? WHERE id=? AND tenant_id=?',
      [status, req.params.id, req.tenantId]
    );
    await writeAuditEvent({
      action: 'CONTACT_MESSAGE_STATUS_CHANGED',
      entityType: 'CONTACT_MESSAGE',
      entityId: req.params.id,
      metadata: { from: contact.status, to: status },
      req,
      db: conn,
    });
    await conn.commit();
    res.json({ ok: true, status });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[cs/contact-status]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn.release();
  }
});

// ── ASSIGN (manual) ──────────────────────────────────────────────────────────
router.put('/api/admin/tickets/:id/assign', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const { staff_id } = req.body;
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[ticket]] = await conn.query('SELECT id,department,assigned_to,category,escalated_at,created_by_id FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!ticket) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (!await canReachTicket(req, ticket)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const [[st]] = staff_id ? await conn.query('SELECT id,name,role,data_scope,branch_id FROM staff WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1', [staff_id, req.tenantId]) : [[null]];
    if (staff_id && !st) { await conn.rollback(); conn.release(); conn = null; return res.status(400).json({ error: 'Invalid staff member' }); }
    // The department's roles, or — for a branch's queue — anyone of the branch's staff.
    if (st && !['manager', 'admin'].includes(String(st.role || '').toLowerCase())
      && !departmentsForStaff(st).includes(ticket.department)) {
      await conn.rollback(); conn.release(); conn = null;
      return res.status(400).json({ error: 'Staff role is not compatible with the ticket department' });
    }
    await conn.query('UPDATE support_tickets SET assigned_to=?, updated_at=NOW() WHERE id=? AND tenant_id=?', [st?.id || null, req.params.id, req.tenantId]);
    const actor = await actorOf(req);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: req.params.id, type: 'assigned', actorId: actor.id, actorName: actor.name, to: st?.name || 'إلغاء الإسناد' });
    await conn.commit(); conn.release(); conn = null;
    if (st?.id) createNotification('ticket', 'تذكرة أُسندت إليك', `تم إسناد تذكرة إليك`, { ticketId: req.params.id }, req.tenantId, st.id).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cs/assign]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// The notifications row of a client's own (shown on the site, never to staff): staff lists match `recipient_staff_id` to a member of staff, and this is nobody's id.
const CLIENT_ONLY = '__client__';

// ── REPLY (records first response for SLA) ───────────────────────────────────
router.post('/api/admin/tickets/:id/reply', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const body = cleanText(req.body.body, TEXT_LIMITS.body);
    if (!body) return res.status(400).json({ error: 'body required' });
    const actor = await actorOf(req);
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[t]] = await conn.query(
      'SELECT id,status,department,assigned_to,category,escalated_at,created_by_id,subject,subscriber_id,subscriber_email,subscriber_name,raised_by_staff FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!t) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (!await canReachTicket(req, t)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (t.status === 'closed') {
      await conn.rollback(); conn.release(); conn = null;
      return res.status(409).json({ error: 'Reopen the closed ticket before replying' });
    }
    // A reply is always kept (16 Nov 2026 full test: it was refused while the client was away, though they read it on their next visit). The client is told — in the site's own
    // notifications below, and by e-mail and WhatsApp — so it does not wait for them to open the page.
    const replyId = uuidv4();
    // An internal note (a case an employee raised is worked in notes, not in a chat): kept on the ticket for the staff,
    // never shown to the client and never sent to them.
    const internal = req.body.internal === true;
    await conn.query('INSERT INTO ticket_replies (id, tenant_id, ticket_id, author_type, author_name, body, is_internal) VALUES (?,?,?,?,?,?,?)',
      [replyId, req.tenantId, req.params.id, 'STAFF', actor.name, String(body), internal ? 1 : 0]);
    // First response closes the SLA clock; move open→in_progress.
    await conn.query(
      `UPDATE support_tickets
          SET status = IF(status IN ('open','resolved'),'in_progress',status),
              first_response_at = COALESCE(first_response_at, NOW()),
              first_response_by = COALESCE(first_response_by, ?),
              updated_at = NOW()
        WHERE id=? AND tenant_id=?`, [actor.id, req.params.id, req.tenantId]);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: req.params.id, type: internal ? 'note' : 'replied', actorId: actor.id, actorName: actor.name, detail: String(body).slice(0, 200) });
    if (internal) {
      await conn.commit(); conn.release(); conn = null;
      return res.json({ ok: true, reply: { id: replyId, body, author_type: 'staff', author_name: actor.name, is_internal: 1, created_at: new Date().toISOString() } });
    }
    // A problem an employee raised about the client is not the client's to see (22 Nov 2026): the reply is kept on the ticket and no one tells the client.
    if (t.raised_by_staff) {
      await conn.commit(); conn.release(); conn = null;
      return res.json({ ok: true, reply: { id: replyId, body, author_type: 'staff', author_name: actor.name, created_at: new Date().toISOString() } });
    }
    if (t?.subscriber_email) {
      await outbox.enqueue({
        channel: 'email', recipient: t.subscriber_email, subject: `رد جديد على تذكرتك — ${t.subject || 'دعم'}`,
        payload: { html: `<div dir="rtl"><h2>مرحباً ${escapeHtml(t.subscriber_name || 'عزيزنا')}</h2><p>تم الرد على تذكرتك: <strong>${escapeHtml(t.subject)}</strong></p><div>${escapeHtml(body).replace(/\n/g, '<br>')}</div><p><a href="${escapeHtml(process.env.CLIENT_URL || 'https://mahadnafsy.com')}/dashboard">افتح لوحة التحكم</a></p></div>` },
        tenantId: req.tenantId, dedupeKey: `ticket-reply:${req.tenantId}:${replyId}`, refType: 'support_ticket', refId: req.params.id,
      }, conn);
    }
    if (t.subscriber_id) {
      await conn.query(
        `INSERT INTO notifications (id, tenant_id, subscriber_id, recipient_staff_id, type, title, message, data_json) VALUES (?,?,?,?,?,?,?,?)`,
        [uuidv4(), req.tenantId, t.subscriber_id, CLIENT_ONLY, 'client_ticket_reply', `رد جديد على تذكرتك — ${t.subject || 'الدعم'}`,
          String(body).slice(0, 300), JSON.stringify({ ticketId: req.params.id, replyId })]);
    }
    let phone = null;
    if (t.subscriber_id) { const [[subscriber]] = await conn.query('SELECT phone FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [t.subscriber_id, req.tenantId]); phone = subscriber?.phone || null; }
    if (!phone && t.subscriber_email) { const [[subscriber]] = await conn.query('SELECT phone FROM subscribers WHERE tenant_id=? AND LOWER(TRIM(email))=? LIMIT 1', [req.tenantId, String(t.subscriber_email).toLowerCase().trim()]); phone = subscriber?.phone || null; }
    if (phone) await outbox.enqueue({
      channel: 'whatsapp', recipient: phone,
      // A reply to a request the client opened — the inbox's own kind of message.
      payload: { message: `رد جديد على تذكرتك "${t.subject || ''}":\n\n${String(body)}\n\nتابع المحادثة من لوحة التحكم.`, category: 'inbox_reply' },
      tenantId: req.tenantId, dedupeKey: `ticket-reply-wa:${req.tenantId}:${replyId}`, refType: 'support_ticket', refId: req.params.id,
    }, conn);
    await conn.commit(); conn.release(); conn = null;
    res.json({
      ok: true,
      reply: { id: replyId, body, author_type: 'staff', author_name: actor.name, created_at: new Date().toISOString() },
    });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[cs/reply]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── STATUS change (+ closed reason) ──────────────────────────────────────────
router.put('/api/admin/tickets/:id/status', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const { status } = req.body;
    const closedReason = cleanText(req.body.closed_reason, TEXT_LIMITS.reason);
    const valid = ['open', 'in_progress', 'resolved', 'closed'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'invalid status' });
    if (status === 'closed' && !closedReason) return res.status(400).json({ error: 'closed_reason required when closing a ticket' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[prev]] = await conn.query(
      'SELECT status,department,assigned_to,category,escalated_at,created_by_id,subject,subscriber_id,subscriber_email,subscriber_name,csat_requested_at,raised_by_staff FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]);
    if (!prev) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (!await canReachTicket(req, prev)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const transitions = {
      open: new Set(['in_progress', 'resolved', 'closed']),
      in_progress: new Set(['open', 'resolved', 'closed']),
      resolved: new Set(['open', 'in_progress', 'closed']),
      closed: new Set(['open', 'in_progress']),
    };
    if (status !== prev.status && !transitions[prev.status]?.has(status)) {
      await conn.rollback(); conn.release(); conn = null;
      return res.status(409).json({ error: `Invalid status transition: ${prev.status} -> ${status}` });
    }
    // Back from resolved or closed: a new wait, on the clock again (reopenTicketSql).
    const reopening = CLOSED_STATUSES.includes(String(prev.status || '').toLowerCase()) && !CLOSED_STATUSES.includes(status);
    await conn.query(
      `UPDATE support_tickets SET ${reopening ? `${reopenTicketSql('TRUE')}, ` : ''}status=?, closed_reason=?,
               resolved_at = IF(? IN ('resolved','closed'), COALESCE(resolved_at, NOW()), resolved_at),
               updated_at = NOW() WHERE id=? AND tenant_id=?`,
      [status, closedReason || null, status, req.params.id, req.tenantId]);
    const actor = await actorOf(req);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: req.params.id, type: 'status_changed', actorId: actor.id, actorName: actor.name, from: prev.status, to: status, detail: closedReason || null });
    // On the first resolution, ask the customer to rate it (CSAT).
    const nowResolved = status === 'resolved' || status === 'closed';
    const wasResolved = prev && CLOSED_STATUSES.includes(String(prev.status || '').toLowerCase());
    // The resolution, on the ticket and on the client's file: the reason typed
    // when closing, else the last answer the team gave.
    if (nowResolved && !wasResolved) {
      let resolution = closedReason;
      if (!resolution) {
        const [[lastReply]] = await conn.query(
          "SELECT body FROM ticket_replies WHERE ticket_id=? AND tenant_id=? AND author_type='STAFF' ORDER BY created_at DESC LIMIT 1",
          [req.params.id, req.tenantId]);
        resolution = cleanText(lastReply?.body, TEXT_LIMITS.reason);
      }
      if (resolution) {
        await conn.query('UPDATE support_tickets SET resolution_note=? WHERE id=? AND tenant_id=?', [resolution, req.params.id, req.tenantId]);
      }
      if (prev.subscriber_id) {
        await logClientEvent(conn, {
          tenantId: req.tenantId, subscriberId: prev.subscriber_id, action: 'problem_ticket_resolved', actor: actor.name,
          label: `اتحلت المشكلة «${prev.subject || 'تيكت'}»${resolution ? ` — الحل: ${resolution}` : ''}`,
        });
      }
    }
    if (prev && nowResolved && !wasResolved && !prev.csat_requested_at && prev.subscriber_email && !prev.raised_by_staff) {
      const csatToken = randomBytes(32).toString('hex');
      await conn.query(
        `UPDATE support_tickets
         SET csat_requested_at=NOW(), csat_token_hash=?,
             csat_token_expires_at=DATE_ADD(NOW(), INTERVAL 30 DAY)
         WHERE id=? AND tenant_id=?`,
        [hashCsatToken(csatToken), req.params.id, req.tenantId]
      );
      const clientBaseUrl = String(process.env.CLIENT_URL || 'https://mahadnafsy.com').replace(/\/+$/, '');
      const link = `${clientBaseUrl}/ticket-rating?id=${encodeURIComponent(req.params.id)}&token=${encodeURIComponent(csatToken)}`;
      await outbox.enqueue({
        channel: 'email', recipient: prev.subscriber_email, subject: `كيف كان تقييمك لحل تذكرتك؟ — ${prev.subject || 'دعم'}`,
        payload: { html: `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px">
           <h2 style="color:#7c3aed">مرحباً ${escapeHtml(prev.subscriber_name || '')}</h2>
           <p>تم حل تذكرة الدعم الخاصة بك: <strong>${escapeHtml(prev.subject || '')}</strong></p>
           <p>يسعدنا معرفة مدى رضاك عن الحل:</p>
           <div style="text-align:center;margin:20px 0"><a href="${link}" style="background:#7c3aed;color:#fff;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:bold;">قيّم الحل</a></div>
         </div>` },
        tenantId: req.tenantId, dedupeKey: `ticket-csat:${req.tenantId}:${req.params.id}`, refType: 'support_ticket', refId: req.params.id,
      }, conn);
    }
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, status, closed_reason: closedReason || null });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cs/status]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CSAT — public rating page data + submission (unauthenticated, id-gated) ─
// RATE-02 precedent applies, but resolves the other way: NOT tenant-scoped,
// deliberately. The email link (see the csat_requested_at block above) is
// `https://mahadnafsy.com/ticket-rating?id=...` — one shared client URL for
// every tenant, not a per-tenant subdomain, and TicketRating.tsx calls this
// route same-origin with no X-Tenant-Id header. A visitor clicking it has no
// subdomain/header/JWT to resolve from, so req.tenantId falls through to
// DEFAULT_TENANT (tenantContext.js) regardless of which tenant the ticket
// actually belongs to. Filtering by req.tenantId here would 404 every CSAT
// link for a non-default tenant's ticket. Unlike the cert-verify route,
// there's no join-based tenant-consistency check to fall back on either —
// but none is needed: support_tickets.id is a UUID PRIMARY KEY (globally
// unique, not composite with tenant_id), so `WHERE id=?` already identifies
// at most one row with no risk of a cross-tenant match, and the id is not
// realistically guessable/enumerable.
// POST /api/public/enquiry — the "استفسر الآن" widget on the public site.
//
// That widget used to submit a *lead*, which is why an enquiry surfaced in
// العملاء المحتملين and never reached the support inbox or the ticket list:
// nobody in customer service ever saw a question a visitor had asked. It now
// opens a real routed ticket, so it lands in the queue of whichever department
// the visitor picked, with an owner and an SLA like any other ticket, and the
// existing reply path already emails and WhatsApps them when staff answer.
const ENQUIRY_DEPARTMENTS = Object.freeze({
  support: 'general',        // خدمة العملاء
  sales:   'sales_inquiry',  // المبيعات
  hr:      'hr_inquiry',     // الموارد البشرية
});

// A visitor who is not signed in still needs to read the answer: the token (lib/enquiryToken.js) is his proof, and grants nothing beyond that one ticket.
const { signEnquiry, readEnquiryToken } = require('../lib/enquiryToken');

// GET /api/public/enquiry/:token — the conversation, for the visitor who opened it.
router.get('/api/public/enquiry/:token', publicLimiter, async (req, res) => {
  try {
    const ticketId = readEnquiryToken(req.params.token);
    if (!ticketId) return res.status(404).json({ error: 'الرابط غير صالح' });
    const [[ticket]] = await pool.query(
      `SELECT id, subject, status, created_at FROM support_tickets
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1`,
      [ticketId, req.tenantId]);
    if (!ticket) return res.status(404).json({ error: 'الاستفسار غير موجود' });
    const [replies] = await pool.query(
      `SELECT author_type, author_name, body, created_at FROM ticket_replies
        WHERE ticket_id=? AND tenant_id=? ORDER BY created_at ASC LIMIT 100`,
      [ticketId, req.tenantId]);
    res.json({
      ok: true,
      subject: ticket.subject,
      status: ticket.status,
      // Staff identities are not exposed to an anonymous visitor beyond the
      // institute's name — who replied internally is not their business.
      messages: replies.map(r => ({
        from: String(r.author_type).toUpperCase() === 'STAFF' ? 'staff' : 'you',
        author: String(r.author_type).toUpperCase() === 'STAFF' ? 'المعهد' : 'أنت',
        body: r.body,
        at: r.created_at,
      })),
    });
  } catch (e) { logger.error('[public/enquiry get]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/public/enquiry/:token/reply — the visitor adds to their own thread.
router.post('/api/public/enquiry/:token/reply', publicLimiter, scalarFields('body'), async (req, res) => {
  let conn;
  try {
    const ticketId = readEnquiryToken(req.params.token);
    if (!ticketId) return res.status(404).json({ error: 'الرابط غير صالح' });
    const body = cleanText(req.body?.body, TEXT_LIMITS.body);
    if (!body) return res.status(400).json({ error: 'اكتب رسالتك' });

    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[ticket]] = await conn.query(
      `SELECT id, status, subject, assigned_to FROM support_tickets
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [ticketId, req.tenantId]);
    if (!ticket) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'الاستفسار غير موجود' }); }

    // author_type is an enum of ('STAFF','CLIENT') — anything else is truncated
    // by MySQL and the insert fails.
    await conn.query(
      'INSERT INTO ticket_replies (id, tenant_id, ticket_id, author_type, author_name, body) VALUES (?,?,?,?,?,?)',
      [uuidv4(), req.tenantId, ticketId, 'CLIENT', 'العميل', body]);
    // A customer writing again reopens a resolved ticket — otherwise their
    // follow-up sits under a closed heading nobody is working.
    await conn.query(
      `UPDATE support_tickets SET ${reopenTicketSql()}, status=IF(status IN ('resolved','closed'),'open',status), updated_at=NOW()
        WHERE id=? AND tenant_id=?`, [ticketId, req.tenantId]);
    await logTicketEvent(conn, {
      tenantId: req.tenantId, ticketId, type: 'replied',
      actorName: 'العميل', detail: body.slice(0, 200),
    });
    await conn.commit(); conn.release(); conn = null;

    notifyClientMessage({ tenantId: req.tenantId, ticketId, subject: ticket.subject || 'استفسار', who: 'زائر الموقع', text: body, assigneeId: ticket.assigned_to }).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[public/enquiry reply]', e.message);
    res.status(500).json({ error: 'تعذر إرسال رسالتك' });
  }
});

router.post('/api/public/enquiry', publicLimiter, scalarFields('name', 'phone', 'email', 'message', 'department'), async (req, res) => {
  let conn;
  try {
    const name = cleanText(req.body?.name, 200);
    const phone = cleanText(req.body?.phone, 40);
    const email = normalizedEmail(req.body?.email).slice(0, 200);
    const message = cleanText(req.body?.message, TEXT_LIMITS.body);
    if (!name || !phone) return res.status(400).json({ error: 'الاسم ورقم الهاتف مطلوبان' });
    if (!message) return res.status(400).json({ error: 'اكتب استفسارك' });

    const category = ENQUIRY_DEPARTMENTS[String(req.body?.department || 'support')] || 'general';

    conn = await pool.getConnection();

    // Tie the enquiry to an existing customer when the email or phone matches
    // one, so it lands on their file instead of looking like a stranger. Most
    // visitors give a phone and no email, so this matches on either — the
    // shared identity helper only knows uid/email.
    let subscriberId = null;
    try {
      // The last nine digits behind a trailing wildcard is not this number, it
      // is anything ending in them — this attached a visitor's ticket, and the
      // conversation in it, to a stranger's client record. Exact spellings
      // only — lib/leadMatching.js.
      const phoneClause = phoneIdentityClause(phone);
      const terms = [];
      const params = [];
      if (email) { terms.push('LOWER(TRIM(email))=?'); params.push(email); }
      if (phoneClause) { terms.push(phoneClause.sql); params.push(...phoneClause.params); }
      const [[match]] = terms.length ? await conn.query(
        `SELECT id FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL AND (${terms.join(' OR ')})
          LIMIT 1`,
        [req.tenantId, ...params]
      ) : [[null]];
      subscriberId = match?.id || null;
    } catch { /* an unmatched visitor is normal, not an error */ }

    await conn.beginTransaction();
    const created = await createRoutedTicket(conn, {
      tenantId: req.tenantId,
      subscriberId,
      email,
      name,
      subject: `استفسار من الموقع — ${name}`,
      body: `${message}\n\n— رقم الهاتف: ${phone}`,
      category,
      channel: 'web',
      sourceType: 'public_enquiry',
      sourceId: null,
      actor: { id: null, name },
    });
    await conn.commit(); conn.release(); conn = null;
    notifyClientMessage({ tenantId: req.tenantId, ticketId: created.id, subject: DEPARTMENT_LABEL[created.department] || '', who: name, text: message, isNew: true, assigneeId: created.assignee?.id }).catch(() => {});

    res.json({
      ok: true,
      ticketId: created.id,
      department: DEPARTMENT_LABEL[created.department] || created.department,
      // Lets the widget keep showing this conversation to the visitor who
      // opened it, without them needing an account.
      token: signEnquiry(created.id),
    });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[public/enquiry]', e.message);
    res.status(500).json({ error: 'تعذر إرسال استفسارك حالياً. جرّب مرة أخرى أو راسلنا على واتساب.' });
  }
});

router.get('/api/ticket-csat/:id', publicLimiter, async (req, res) => {
  try {
    const token = String(req.query.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(404).json({ error: 'Not found' });
    const [[t]] = await pool.query(
      `SELECT subject, csat_score
       FROM support_tickets
        WHERE id=? AND tenant_id IS NOT NULL AND csat_token_hash=?
          AND csat_token_expires_at>=NOW() AND deleted_at IS NULL
       LIMIT 1`,
      [req.params.id, hashCsatToken(token)]
    );
    if (!t) return res.status(404).json({ error: 'Not found' });
    res.json({ subject: t.subject, rated: t.csat_score != null });
  } catch (e) { logger.error('[cs/csat]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.post('/api/ticket-csat/:id', publicLimiter, scalarFields('score', 'comment'), async (req, res) => {
  try {
    const token = String(req.query.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(404).json({ error: 'Not found' });
    const { score, comment } = req.body || {};
    if (score === undefined || score === null) return res.status(400).json({ error: 'score required' });
    const numScore = Number(score);
    if (!Number.isInteger(numScore) || numScore < 1 || numScore > 5) {
      return res.status(400).json({ error: 'score must be an integer from 1 to 5' });
    }
    const [result] = await pool.query(
      `UPDATE support_tickets
       SET csat_score=?, csat_comment=?, csat_responded_at=NOW()
        WHERE id=? AND tenant_id IS NOT NULL AND csat_token_hash=?
          AND csat_token_expires_at>=NOW() AND csat_score IS NULL AND deleted_at IS NULL`,
      [numScore, comment ? String(comment).trim().slice(0, 2000) : null,
       req.params.id, hashCsatToken(token)]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Not found or already rated' });
    res.json({ ok: true });
  } catch (e) { logger.error('[cs/csat]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Canned reply templates (admin-managed) ───────────────────────────────────
router.get('/api/admin/support/canned-responses', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, body, category FROM support_canned_responses WHERE tenant_id=? ORDER BY category, title',
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) { logger.error('[cs/canned]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.post('/api/admin/support/canned-responses', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const { title, body, category } = req.body;
    if (!title || !body) return res.status(400).json({ error: 'title and body required' });
    const actor = await actorOf(req);
    const id = uuidv4();
    await pool.query(
      'INSERT INTO support_canned_responses (id, tenant_id, title, body, category, created_by) VALUES (?,?,?,?,?,?)',
      [id, req.tenantId, String(title).slice(0, 200), String(body).slice(0, 4000), category ? String(category).slice(0, 100) : 'عام', actor.id]
    );
    res.json({ ok: true, id });
  } catch (e) { logger.error('[cs/canned]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.put('/api/admin/support/canned-responses/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const { title, body, category } = req.body;
    if (!title || !body) return res.status(400).json({ error: 'title and body required' });
    await pool.query(
      'UPDATE support_canned_responses SET title=?, body=?, category=?, updated_at=NOW() WHERE id=? AND tenant_id=?',
      [String(title).slice(0, 200), String(body).slice(0, 4000), category ? String(category).slice(0, 100) : 'عام', req.params.id, req.tenantId]
    );
    res.json({ ok: true });
  } catch (e) { logger.error('[cs/canned]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/support/canned-responses/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    await pool.query('DELETE FROM support_canned_responses WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { logger.error('[cs/canned]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── FAQ knowledge base (admin-managed; public read lives in public.js) ──────
router.get('/api/admin/faq', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, question, answer, category, sort_order, is_published, created_at FROM faq_entries WHERE tenant_id=? ORDER BY category, sort_order, created_at',
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) { logger.error('[cs/faq]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.post('/api/admin/faq', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const { question, answer, category, sort_order, is_published } = req.body;
    if (!question || !answer) return res.status(400).json({ error: 'question and answer required' });
    const id = uuidv4();
    await pool.query(
      'INSERT INTO faq_entries (id, tenant_id, question, answer, category, sort_order, is_published, created_by) VALUES (?,?,?,?,?,?,?,?)',
      [id, req.tenantId, String(question).slice(0, 500), String(answer).slice(0, 5000), category ? String(category).slice(0, 100) : 'عام', Number(sort_order) || 0, is_published === false ? 0 : 1, (await actorOf(req)).id]
    );
    res.json({ ok: true, id });
  } catch (e) { logger.error('[cs/faq]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.put('/api/admin/faq/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    const { question, answer, category, sort_order, is_published } = req.body;
    if (!question || !answer) return res.status(400).json({ error: 'question and answer required' });
    await pool.query(
      'UPDATE faq_entries SET question=?, answer=?, category=?, sort_order=?, is_published=?, updated_at=NOW() WHERE id=? AND tenant_id=?',
      [String(question).slice(0, 500), String(answer).slice(0, 5000), category ? String(category).slice(0, 100) : 'عام', Number(sort_order) || 0, is_published === false ? 0 : 1, req.params.id, req.tenantId]
    );
    res.json({ ok: true });
  } catch (e) { logger.error('[cs/faq]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/faq/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  try {
    await pool.query('DELETE FROM faq_entries WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { logger.error('[cs/faq]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── ESCALATE to management ───────────────────────────────────────────────────
// PUT /api/admin/tickets/:id/priority — priority could only ever be set when a
// ticket was created, or forced to 'high' by escalating. An agent who found a
// mis-triaged ticket had no way to correct it short of escalating to
// management, which also reassigns the ticket. The SLA clock is recomputed
// from the same helper that sets it at creation, so a re-prioritised ticket is
// measured against the window its new priority actually promises.
router.put('/api/admin/tickets/:id/priority', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const priority = String(req.body.priority || '').toLowerCase();
    if (!VALID_PRIORITIES.has(priority)) return res.status(400).json({ error: 'invalid priority' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[ticket]] = await conn.query(
      'SELECT id,priority,department,assigned_to,category,escalated_at,created_by_id,first_response_at FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]);
    if (!ticket) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (!await canReachTicket(req, ticket)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    // A ticket already answered has met its first-response target; moving the
    // due date afterwards would rewrite history rather than describe it.
    const slaDue = ticket.first_response_at ? null : computeSlaDue(priority);
    await conn.query(
      `UPDATE support_tickets SET priority=?, sla_due_at=COALESCE(?, sla_due_at), updated_at=NOW()
        WHERE id=? AND tenant_id=?`,
      [priority, slaDue, req.params.id, req.tenantId]);
    const actor = await actorOf(req);
    await logTicketEvent(conn, {
      tenantId: req.tenantId, ticketId: req.params.id, type: 'priority_changed',
      actorId: actor.id, actorName: actor.name, from: ticket.priority, to: priority,
      detail: cleanText(req.body.reason, TEXT_LIMITS.reason) || null,
    });
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, priority, sla_due_at: slaDue });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cs/priority]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONTACT: the team called or wrote to the client, and what was said ───────
// «ضيف في الاجراءات زر تواصل وزر واتس اب وتسجل قالت ايه للعميل» (14 Oct 2026). Every
// contact is one entry on the ticket and one on the client's file; the first one is the
// first response the SLA counts.
const CONTACT_CHANNELS = Object.freeze({ call: 'اتصال', whatsapp: 'واتساب', email: 'إيميل' });
const CONTACT_OUTCOMES = Object.freeze({ answered: 'رد', no_answer: 'ماردش', busy: 'مشغول', wrong_number: 'الرقم غلط', read: 'اتقرت (واتساب)', sent: 'اتبعت' });
// What happens to the problem next — chosen by the one who spoke to the client: it is done, the client is
// to be contacted again (on a date), it goes back to the administration, or the client is to be refunded.
const CONTACT_NEXT = Object.freeze({ resolved: 'المشكلة انتهت', follow_up: 'لسه في تواصل تاني', escalate: 'يرجع للإدارة', refund: 'هيسترد' });
const dayOnly = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);
router.post('/api/admin/tickets/:id/contact', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    const channel = String(req.body?.channel || '');
    const outcome = String(req.body?.outcome || 'answered');
    const said = cleanText(req.body?.said, TEXT_LIMITS.reason);
    const cause = cleanText(req.body?.cause, TEXT_LIMITS.reason);
    const reached = outcome === 'answered' || outcome === 'read' || outcome === 'sent';
    // Not reached: the only thing left is to try again.
    const next = reached ? String(req.body?.next || '') : 'follow_up';
    const nextDate = dayOnly(req.body?.nextDate);
    if (!CONTACT_CHANNELS[channel]) return res.status(400).json({ error: 'اختار اتصال ولا واتساب', code: 'CONTACT_CHANNEL' });
    if (!CONTACT_OUTCOMES[outcome]) return res.status(400).json({ error: 'نتيجة التواصل غير معروفة', code: 'CONTACT_OUTCOME' });
    if (!said) return res.status(400).json({ error: 'اكتب قلت للعميل إيه (أو إيه اللي حصل)', code: 'CONTACT_SAID_REQUIRED' });
    if (!CONTACT_NEXT[next]) return res.status(400).json({ error: 'اختار الخطوة الجاية: انتهت / تواصل تاني / للإدارة / استرداد', code: 'CONTACT_NEXT_REQUIRED' });
    if (reached && !cause) return res.status(400).json({ error: 'اكتب سبب المشكلة الحقيقي', code: 'CONTACT_CAUSE_REQUIRED' });
    if (next === 'follow_up' && !nextDate) return res.status(400).json({ error: 'حدّد ميعاد التواصل الجاي', code: 'CONTACT_DATE_REQUIRED' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[ticket]] = await conn.query(
      'SELECT status,department,assigned_to,category,escalated_at,created_by_id,subject,subscriber_id,id FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]);
    if (!ticket || !await canReachTicket(req, ticket)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const actor = await actorOf(req);
    await conn.query(
      `UPDATE support_tickets SET first_response_at = COALESCE(first_response_at, NOW()),
              status = IF(status='open', 'in_progress', status),
              root_cause = COALESCE(NULLIF(?, ''), root_cause),
              next_contact_at = ?, updated_at = NOW() WHERE id=? AND tenant_id=?`,
      [cause || '', next === 'follow_up' ? nextDate : null, req.params.id, req.tenantId]);
    const detail = [cause ? `السبب الحقيقي: ${cause}` : '', `اللي اتعمل/اتقال: ${said}`, `الخطوة الجاية: ${CONTACT_NEXT[next]}${next === 'follow_up' ? ` (${nextDate})` : ''}`].filter(Boolean).join(' — ');
    await logTicketEvent(conn, {
      tenantId: req.tenantId, ticketId: req.params.id, type: 'contacted', actorId: actor.id, actorName: actor.name,
      to: `${CONTACT_CHANNELS[channel]} — ${CONTACT_OUTCOMES[outcome]}`, detail,
    });
    if (ticket.subscriber_id) {
      await logClientEvent(conn, {
        tenantId: req.tenantId, subscriberId: ticket.subscriber_id, action: 'problem_ticket_contacted', actor: actor.name,
        label: `تواصل خدمة العملاء (${CONTACT_CHANNELS[channel]} — ${CONTACT_OUTCOMES[outcome]}) بخصوص «${ticket.subject || 'تيكت'}»: ${detail}`,
      });
    }
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, next });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cs/contact]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/api/admin/tickets/:id/escalate', requireAuth, requireAdminOrStaff, requirePermission('manage_inbox'), async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[ticket]] = await conn.query(
      'SELECT id,department,assigned_to,subject,category,subscriber_id,subscriber_email,subscriber_name,escalated_at,created_by_id FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]);
    if (!ticket) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    if (!await canReachTicket(req, ticket)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const assignee = await pickAssignee(conn, req.tenantId, 'management');
    // Two kinds reach the administration, told apart on the bell: «مهم جدا» and «متكررة».
    const repeats = await repeatsOf(conn, req.tenantId, ticket);
    const kind = kindOf(String(req.body?.kind || ''), repeats);
    await conn.query(
      `UPDATE support_tickets SET department='management', priority=?, escalation_kind=?,
               escalated_at=COALESCE(escalated_at, NOW()), assigned_to=?, updated_at=NOW() WHERE id=? AND tenant_id=?`,
      [ESCALATION_KINDS[kind].priority, kind, assignee?.id || null, req.params.id, req.tenantId]);
    const actor = await actorOf(req);
    const reason = cleanText(req.body.reason, TEXT_LIMITS.reason);
    await logTicketEvent(conn, {
      tenantId: req.tenantId, ticketId: req.params.id, type: 'escalated', actorId: actor.id, actorName: actor.name,
      to: `${ESCALATION_KINDS[kind].label}${assignee ? ' → ' + assignee.name : ''}`,
      detail: [reason, kind === 'repeated' && repeats.count ? `رجعت ${repeats.count} مرة` : ''].filter(Boolean).join(' — ') || null,
    });
    const note = notificationFor(kind, { ticket, repeats, reason, by: actor.name });
    const data = { ticketId: req.params.id, department: 'management', kind, repeats: repeats.count };
    // To every manager (unaddressed — the bell shows it to the management audience), and by name to
    // the manager it landed on, who would otherwise read it only as one more line of the same list.
    await insertNotification(conn, note.type, note.title, note.message, data, req.tenantId, null);
    if (assignee?.id) await insertNotification(conn, note.type, note.title, note.message, data, req.tenantId, assignee.id);
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, assignee, kind, repeats: repeats.count });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cs/escalate]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// ── ARCHIVE (admin-only; preserve replies and audit history) ─────────────────
router.delete('/api/admin/tickets/:id', requireAuth, requireAdmin, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection(); await conn.beginTransaction();
    const [[ticket]] = await conn.query('SELECT id FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL FOR UPDATE', [req.params.id, req.tenantId]);
    if (!ticket) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const actor = await actorOf(req);
    await conn.query(
      'UPDATE support_tickets SET deleted_at=NOW(), deleted_by=?, updated_at=NOW() WHERE id=? AND tenant_id=? AND deleted_at IS NULL',
      [actor.id || req.user?.uid || null, req.params.id, req.tenantId]);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: req.params.id, type: 'archived', actorId: actor.id, actorName: actor.name });
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, archived: true });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[cs/delete]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── CLIENT: submit + list own tickets (auto-routed) ──────────────────────────
router.post('/api/me/tickets', requireAuth, async (req, res) => {
  let conn; let bucketKey = null;
  try {
    const subject = cleanText(req.body.subject, TEXT_LIMITS.subject);
    const body = cleanText(req.body.body, TEXT_LIMITS.body);
    const { category } = req.body;
    if (!subject || !body) return res.status(400).json({ error: 'subject and body required' });
    let image;
    try { image = checkTicketImage(req.body.image); } catch (error) { return res.status(error.statusCode).json({ error: error.message, code: error.code }); }
    conn = await pool.getConnection(); await conn.beginTransaction();
    const sub = await findSubscriberForIdentity(req.tenantId, req.user, conn, true);
    const email = sub?.email || req.user.email;
    const r = await createRoutedTicket(conn, {
      tenantId: req.tenantId, subscriberId: sub?.id, email, name: sub?.name || req.user.name,
      subject, body, category, channel: 'user_dashboard', actor: { id: null, name: sub?.name || email },
    });
    bucketKey = await attachTicketImage(conn, { tenantId: req.tenantId, ticketId: r.id, dataUrl: image });
    await conn.commit(); conn.release(); conn = null;
    notifyClientMessage({ tenantId: req.tenantId, ticketId: r.id, subject, who: sub?.name || req.user.name || email, text: body, isNew: true, assigneeId: r.assignee?.id }).catch(() => {});
    res.json({ ok: true, id: r.id });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } await discardObject(bucketKey); logger.error('[me/tickets create]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/api/me/tickets', requireAuth, async (req, res) => {
  try {
    const subscriber = await findSubscriberForIdentity(req.tenantId, req.user);
    const email = normalizedEmail(subscriber?.email || req.user.email);
    const [rows] = await pool.query(
      `SELECT t.id, t.subject, t.status, t.category, t.priority, t.created_at,
              (SELECT COUNT(*) FROM ticket_replies tr WHERE tr.ticket_id=t.id AND tr.tenant_id=t.tenant_id AND tr.is_internal=0) AS reply_count
         FROM support_tickets t
        WHERE t.tenant_id=? AND t.deleted_at IS NULL AND t.raised_by_staff=0
          AND ((?<>'' AND t.subscriber_id=?) OR (?<>'' AND LOWER(TRIM(t.subscriber_email))=?))
        ORDER BY t.created_at DESC LIMIT 50`,
      [req.tenantId, subscriber?.id || '', subscriber?.id || '', email, email]);
    res.json(rows);
  } catch (e) { logger.error('[me/tickets list]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Client: view own ticket + its conversation (ownership-checked by email).
router.get('/api/me/tickets/:id', requireAuth, async (req, res) => {
  try {
    const subscriber = await findSubscriberForIdentity(req.tenantId, req.user);
    const email = normalizedEmail(subscriber?.email || req.user.email);
    const [[t]] = await pool.query(
      'SELECT id,subscriber_id,subject,body,status,category,priority,created_at,subscriber_email FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND raised_by_staff=0 LIMIT 1',
      [req.params.id, req.tenantId]);
    if (!ownsTicket(t, subscriber, email)) return res.status(404).json({ error: 'Not found' });
    // The client's conversation asks with ?live=1 while it is open on their screen: that is the chat
    // being open (lib/ticketChat.js). A plain read — the list, a refresh of the page — is not.
    if (req.query.live === '1') await markConversationOpen(pool, req.tenantId, t.id).catch(() => {});
    const [replies] = await pool.query(
      'SELECT author_type, author_name, body, created_at FROM ticket_replies WHERE ticket_id=? AND tenant_id=? AND is_internal=0 ORDER BY created_at ASC', [req.params.id, req.tenantId]);
    const attachments = await ticketAttachmentList(pool, { tenantId: req.tenantId, ticketId: t.id });
    res.json({ id: t.id, subject: t.subject, body: t.body, status: t.status, category: t.category, priority: t.priority, created_at: t.created_at, replies, attachments });
  } catch (e) { logger.error('[me/ticket detail]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Client: the picture they attached to their own ticket.
router.get('/api/me/tickets/:id/attachments/:attachmentId', requireAuth, async (req, res) => {
  try {
    const subscriber = await findSubscriberForIdentity(req.tenantId, req.user);
    const email = normalizedEmail(subscriber?.email || req.user.email);
    const [[t]] = await pool.query('SELECT id, subscriber_id, subscriber_email FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND raised_by_staff=0 LIMIT 1', [req.params.id, req.tenantId]);
    if (!ownsTicket(t, subscriber, email)) return res.status(404).json({ error: 'Not found' });
    const image = await ticketAttachmentImage(pool, { tenantId: req.tenantId, ticketId: t.id, attachmentId: req.params.attachmentId });
    if (!image) return res.status(404).json({ error: 'الصورة مش موجودة' });
    res.json({ image });
  } catch (e) { logger.error('[me/ticket attachment]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Client: reply to own ticket (re-opens it + notifies the assigned agent).
router.post('/api/me/tickets/:id/reply', requireAuth, async (req, res) => {
  let conn;
  try {
    const body = cleanText(req.body.body, TEXT_LIMITS.body);
    if (!body) return res.status(400).json({ error: 'body required' });
    conn = await pool.getConnection(); await conn.beginTransaction();
    const subscriber = await findSubscriberForIdentity(req.tenantId, req.user, conn, true);
    const email = normalizedEmail(subscriber?.email || req.user.email);
    const [[t]] = await conn.query(
      'SELECT id,subscriber_id,subscriber_email,subscriber_name,subject,assigned_to FROM support_tickets WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND raised_by_staff=0 LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]);
    if (!ownsTicket(t, subscriber, email)) { await conn.rollback(); conn.release(); conn = null; return res.status(404).json({ error: 'Not found' }); }
    const replyId = uuidv4();
    const authorName = t.subscriber_name || req.user.name || 'العميل';
    await conn.query('INSERT INTO ticket_replies (id, tenant_id, ticket_id, author_type, author_name, body) VALUES (?,?,?,?,?,?)',
      [replyId, req.tenantId, req.params.id, 'CLIENT', authorName, body]);
    await conn.query(`UPDATE support_tickets SET ${reopenTicketSql()}, status=IF(status IN ('resolved','closed'),'open',status), updated_at=NOW() WHERE id=? AND tenant_id=?`, [req.params.id, req.tenantId]);
    await logTicketEvent(conn, { tenantId: req.tenantId, ticketId: req.params.id, type: 'replied', actorName: t.subscriber_name || 'العميل', detail: String(body).slice(0, 200) });
    await conn.commit(); conn.release(); conn = null;
    markConversationOpen(pool, req.tenantId, req.params.id).catch(() => {});
    notifyClientMessage({ tenantId: req.tenantId, ticketId: req.params.id, subject: t.subject, who: t.subscriber_name || email, text: body, assigneeId: t.assigned_to }).catch(() => {});
    res.json({
      ok: true,
      reply: { id: replyId, body, author_type: 'CLIENT', author_name: authorName, created_at: new Date().toISOString() },
    });
  } catch (e) { if (conn) { await conn.rollback().catch(() => {}); conn.release(); } logger.error('[me/ticket reply]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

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
            const notifyWhatsApp = (phone, message) => require('../lib/whatsapp').sendWhatsApp(phone, message, { tenantId: t.tenant_id, category: 'staff_alert' });
            if (mgr?.phone) notifyWhatsApp(mgr.phone, `⚠️ تذكرة دعم تجاوزت زمن الاستجابة وتم تصعيدها إليك: ${t.subject || ''}`).catch(() => {});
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

module.exports = router;
module.exports.createRoutedTicket = createRoutedTicket;
module.exports.ticketScope = ticketScope;
module.exports.canAccessTicket = canAccessTicket;
module.exports.autoResolveSweep = autoResolveSweep;
module.exports.staleSweep = staleSweep;
// Started by lib/routeJobs.js in the process that owns the jobs, not on require.
module.exports.scheduleSlaSweep = scheduleSlaSweep;
