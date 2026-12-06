'use strict';
// The tickets' own rules — what a ticket's code is, who may see which ticket, and how a new one is routed — used by the support routes and by lib (the
// ratings, the customer assistant, the system search). They lived in routes/support.js, so lib required a route file for them (A1, 6 Dec 2026).
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { insertNotification } = require('./notification');
const { branchIdForBranch, normalizeBranch } = require('./branches');
const { isRepStaff } = require('./repClients');
const { branchDepartment, branchQueueOf, routeToBranch, staffBranch } = require('./ticketBranchQueue');
const { CATEGORY_META, DEPARTMENT_LABEL, DEPARTMENT_ROLES, resolveDepartment, defaultPriority, computeSlaDue, pickAssignee, logTicketEvent } = require('./ticketRouting');

/** A ticket's code: T and the first eight characters of its id (migration 464 coded the tickets before the same way). */
const ticketCodeOf = id => `T${String(id).slice(0, 8).toUpperCase()}`;

const TEXT_LIMITS = Object.freeze({ subject: 500, body: 20000, reason: 1000 });
const VALID_PRIORITIES = new Set(['urgent', 'high', 'medium', 'low']);
const cleanText = (value, max) => String(value ?? '').trim().slice(0, max);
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

// The categories each department owns (lib/ticketRouting.js), so a ticket the
// SLA sweep escalated is still its department's to answer.
const categoriesOf = departments => Object.entries(CATEGORY_META)
  .filter(([, meta]) => departments.includes(meta.department)).map(([category]) => category);
const ticketScope = (req, alias = 't') => {
  if (req.isSuperAdmin || ['manager', 'admin'].includes(String(req.staffRecord?.role || '').toLowerCase())) {
    return { sql: '1=1', params: [] };
  }
  // A sales, collection or reception rep reads only what concerns them (6 Dec 2026, the owner, X2: «لا بيقروا اللى يخصهم فقط»): the tickets they hold or
  // opened and the problems of the clients assigned to them. A client assigned to nobody, a visitor's enquiry and another rep's client are not theirs.
  if (isRepStaff(req)) {
    const me = req.staffRecord?.id || '';
    return {
      sql: `(${alias}.assigned_to=? OR ${alias}.created_by_id=? OR EXISTS (SELECT 1 FROM subscribers sb_scope WHERE sb_scope.id=${alias}.subscriber_id AND sb_scope.tenant_id=${alias}.tenant_id AND (sb_scope.assigned_sales_id=? OR sb_scope.assigned_cs_id=?)))`,
      params: [me, me, me, me],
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

module.exports = { ticketCodeOf, TEXT_LIMITS, VALID_PRIORITIES, cleanText, departmentsForRole, departmentsForStaff, categoriesOf, ticketScope, canAccessTicket, canReachTicket, createRoutedTicket };
