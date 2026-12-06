'use strict';

// «داتا متابعة» — what an employee who leaves hands back (15 Nov 2026, the owner).
//
// The leads and the clients on their name stop belonging to anyone and wait in a pool the sales manager distributes (migration 392 marks them: followup_pool_at,
// followup_pool_from); their open tasks go round-robin to the colleagues who are left in the same role and branch. Every move leaves a trail: a lead's timeline,
// the activity log for a client and for each task, and one audit event for the whole.

const { TERMINAL_LIST } = require('./leadStatuses');

const MOVED_FROM = 'follow_up_pool';

/** Who takes the tasks: active colleagues of the same role, in the same branch when there are any, else of any branch. */
async function colleaguesOf(conn, { tenantId, staff }) {
  const [rows] = await conn.query(
    `SELECT id, name, branch_id FROM staff
      WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND role=? AND id<>?
      ORDER BY name, id`, [tenantId, staff.role, staff.id]);
  const sameBranch = rows.filter(row => row.branch_id && row.branch_id === staff.branch_id);
  return sameBranch.length ? sameBranch : rows;
}

const idsOf = rows => rows.map(row => row.id);

async function logRows(conn, { tenantId, action, entity, ids, label, actor }) {
  for (let from = 0; from < ids.length; from += 500) {
    const chunk = ids.slice(from, from + 500);
    await conn.query(
      `INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor, at)
       VALUES ${chunk.map(() => '(UUID(),?,?,?,?,?,?,NOW())').join(',')}`,
      chunk.flatMap(id => [tenantId, action, entity, id, label, actor]));
  }
}

/**
 * Takes everything open off `staff` (a row of staff: id, name, role, branch_id) inside the caller's transaction.
 * Returns { leads, clients, tasks, taskRecipients, recipients } — what moved.
 */
async function handBackWork(conn, { tenantId, staff, actor = 'النظام' }) {
  const label = `اتنقل لداتا المتابعة بعد ما ${staff.name || 'الموظف'} ساب الشغل`;

  // Leads: every open one on their name, as sales or as customer service.
  const [leadRows] = await conn.query(
    `SELECT id FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id=? OR assigned_cs_id=?) AND status NOT IN (?) FOR UPDATE`,
    [tenantId, staff.id, staff.id, TERMINAL_LIST]);
  const leadIds = idsOf(leadRows);
  if (leadIds.length) {
    for (let from = 0; from < leadIds.length; from += 500) {
      const chunk = leadIds.slice(from, from + 500);
      await conn.query(
        `INSERT INTO lead_timeline (id, tenant_id, lead_id, event_type, description, meta_json, at)
         SELECT UUID(), tenant_id, id, ?, ?, ?, NOW() FROM leads WHERE tenant_id=? AND id IN (?)`,
        [MOVED_FROM, label, JSON.stringify({ from_staff_id: staff.id, from_staff_name: staff.name || null, by: actor }), tenantId, chunk]);
      await conn.query(
        `UPDATE leads
            SET assigned_sales_name=IF(assigned_sales_id=?,NULL,assigned_sales_name), assigned_sales_id=IF(assigned_sales_id=?,NULL,assigned_sales_id),
                assigned_cs_name=IF(assigned_cs_id=?,NULL,assigned_cs_name), assigned_cs_id=IF(assigned_cs_id=?,NULL,assigned_cs_id),
                followup_pool_at=NOW(), followup_pool_from=?
          WHERE tenant_id=? AND id IN (?)`,
        [staff.id, staff.id, staff.id, staff.id, staff.id, tenantId, chunk]);
    }
  }

  // Clients: every one not deleted. A stopped or finished client with instalments still due stayed on the closed account, followed by nobody, and the
  // account could then not be deleted for «clients on its name» nobody could see (7 Dec 2026 review, B10/L9).
  const [clientRows] = await conn.query(
    `SELECT id FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id=? OR assigned_cs_id=?) FOR UPDATE`,
    [tenantId, staff.id, staff.id]);
  const clientIds = idsOf(clientRows);
  if (clientIds.length) {
    for (let from = 0; from < clientIds.length; from += 500) {
      await conn.query(
        `UPDATE subscribers
            SET assigned_sales_name=IF(assigned_sales_id=?,NULL,assigned_sales_name), assigned_sales_id=IF(assigned_sales_id=?,NULL,assigned_sales_id),
                assigned_cs_name=IF(assigned_cs_id=?,NULL,assigned_cs_name), assigned_cs_id=IF(assigned_cs_id=?,NULL,assigned_cs_id),
                followup_pool_at=NOW(), followup_pool_from=?
          WHERE tenant_id=? AND id IN (?)`,
        [staff.id, staff.id, staff.id, staff.id, staff.id, tenantId, clientIds.slice(from, from + 500)]);
    }
    await logRows(conn, { tenantId, action: MOVED_FROM, entity: 'subscriber', ids: clientIds, label, actor });
  }

  // Tasks: round-robin to the colleagues who are left.
  const [taskRows] = await conn.query(
    `SELECT id FROM tasks WHERE tenant_id=? AND assigned_to=? AND status IN ('todo','in_progress') ORDER BY due_date IS NULL, due_date, id FOR UPDATE`,
    [tenantId, staff.id]);
  const taskIds = idsOf(taskRows);
  const recipients = taskIds.length ? await colleaguesOf(conn, { tenantId, staff }) : [];
  const taskRecipients = {};
  if (taskIds.length) {
    if (!recipients.length) {
      // Nobody of the role is left: the task is unassigned, not left on a closed account.
      await conn.query(`UPDATE tasks SET assigned_to=NULL, assigned_name=NULL WHERE tenant_id=? AND id IN (?)`, [tenantId, taskIds]);
      await logRows(conn, { tenantId, action: MOVED_FROM, entity: 'task', ids: taskIds, label: `${label} — ومفيش زميل بنفس الوظيفة، المهمة من غير مسؤول`, actor });
    } else {
      const byRecipient = new Map(recipients.map(person => [person.id, []]));
      taskIds.forEach((id, index) => byRecipient.get(recipients[index % recipients.length].id).push(id));
      for (const person of recipients) {
        const mine = byRecipient.get(person.id);
        if (!mine.length) continue;
        taskRecipients[person.id] = mine.length;
        await conn.query(`UPDATE tasks SET assigned_to=?, assigned_name=? WHERE tenant_id=? AND id IN (?)`, [person.id, person.name, tenantId, mine]);
        await logRows(conn, { tenantId, action: MOVED_FROM, entity: 'task', ids: mine, label: `${label} — راحت لـ ${person.name}`, actor });
      }
    }
  }
  return { leads: leadIds.length, clients: clientIds.length, tasks: taskIds.length, taskRecipients, recipients: recipients.map(person => person.id) };
}

/** A lead somebody now holds is no longer in the pool: the mark goes with the move, so an unassigned lead that comes back later is not mistaken for a leaver's. */
async function releaseFromFollowUpPool(db, tenantId, ids) {
  if (!ids.length) return;
  await db.query(
    `UPDATE leads SET followup_pool_at=NULL WHERE tenant_id=? AND id IN (?) AND followup_pool_at IS NOT NULL
        AND (COALESCE(assigned_sales_id,'')<>'' OR COALESCE(assigned_cs_id,'')<>'')`, [tenantId, ids]);
}

/** The pool: leads and clients with the mark and nobody assigned, newest hand-back first. */
async function listPool(db, { tenantId, kind = 'all', search = '', limit = 50, offset = 0 }) {
  const wanted = kind === 'leads' || kind === 'clients' ? [kind] : ['leads', 'clients'];
  const term = String(search || '').trim();
  const out = { counts: { leads: 0, clients: 0 }, rows: [] };
  const parts = [];
  const params = [];
  if (wanted.includes('leads')) {
    parts.push(`(SELECT 'lead' AS kind, id, name, phone, status AS state, followup_pool_at, followup_pool_from FROM leads
      WHERE tenant_id=? AND deleted_at IS NULL AND followup_pool_at IS NOT NULL AND assigned_sales_id IS NULL ${term ? 'AND (name LIKE ? OR phone LIKE ?)' : ''})`);
    params.push(tenantId, ...(term ? [`%${term}%`, `%${term}%`] : []));
  }
  if (wanted.includes('clients')) {
    parts.push(`(SELECT 'client' AS kind, id, name, phone, NULLIF(client_status_shown, '') AS state, followup_pool_at, followup_pool_from FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NULL AND followup_pool_at IS NOT NULL AND assigned_sales_id IS NULL ${term ? 'AND (name LIKE ? OR phone LIKE ?)' : ''})`);
    params.push(tenantId, ...(term ? [`%${term}%`, `%${term}%`] : []));
  }
  const [rows] = await db.query(`${parts.join(' UNION ALL ')} ORDER BY followup_pool_at DESC, id LIMIT ? OFFSET ?`, [...params, Number(limit), Number(offset)]);
  out.rows = rows;
  const [[leadCount]] = await db.query('SELECT COUNT(*) AS n FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND followup_pool_at IS NOT NULL AND assigned_sales_id IS NULL', [tenantId]);
  const [[clientCount]] = await db.query('SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND followup_pool_at IS NOT NULL AND assigned_sales_id IS NULL', [tenantId]);
  out.counts = { leads: Number(leadCount.n), clients: Number(clientCount.n) };
  return out;
}

/** Gives pool rows to people: one person, or round-robin over several. Only rows that are still in the pool move. */
async function distributePool(conn, { tenantId, items, people, actor = 'النظام' }) {
  if (!people.length) throw Object.assign(new Error('اختار موظف أو أكتر للتوزيع'), { statusCode: 400 });
  const moved = { leads: 0, clients: 0, perPerson: {} };
  let turn = 0;
  for (const kind of ['lead', 'client']) {
    const table = kind === 'lead' ? 'leads' : 'subscribers';
    const ids = items.filter(item => item.type === kind).map(item => String(item.id));
    if (!ids.length) continue;
    const [free] = await conn.query(
      `SELECT id FROM ${table} WHERE tenant_id=? AND deleted_at IS NULL AND followup_pool_at IS NOT NULL AND assigned_sales_id IS NULL AND id IN (?) FOR UPDATE`, [tenantId, ids]);
    for (const row of free) {
      const person = people[turn % people.length]; turn += 1;
      await conn.query(
        `UPDATE ${table} SET assigned_sales_id=?, assigned_sales_name=?, followup_pool_at=NULL${kind === 'lead' ? ', assigned_at=NOW()' : ''} WHERE tenant_id=? AND id=? AND assigned_sales_id IS NULL`,
        [person.id, person.name, tenantId, row.id]);
      if (kind === 'lead') {
        await conn.query(
          `INSERT INTO lead_timeline (id, tenant_id, lead_id, event_type, description, meta_json, at) VALUES (UUID(),?,?,?,?,?,NOW())`,
          [tenantId, row.id, 'follow_up_pool_assigned', `اتوزع من داتا المتابعة على ${person.name}`, JSON.stringify({ to_staff_id: person.id, by: actor })]);
        moved.leads += 1;
      } else {
        await logRows(conn, { tenantId, action: 'follow_up_pool_assigned', entity: 'subscriber', ids: [row.id], label: `اتوزع من داتا المتابعة على ${person.name}`, actor });
        moved.clients += 1;
      }
      moved.perPerson[person.id] = (moved.perPerson[person.id] || 0) + 1;
    }
  }
  return moved;
}

module.exports = { handBackWork, listPool, distributePool, colleaguesOf, releaseFromFollowUpPool };
