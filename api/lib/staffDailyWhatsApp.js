'use strict';
// One WhatsApp a day to each employee with their whole list (the owner, 14 Dec 2026: «احب التذكير يكون علي واتس اب كل يوم بالعملاء مش الجديده المتاخره في
// المتابعه دا للسيلز وللتحصيل العملاء اللي فلوسها متأخره», «اعمله كده» on one message per employee, «خليها الساعه ١١:٢٠ صباحا»).
//
//   · a sales rep: their leads whose follow-up day has passed (yesterday or before), still open — not the new ones nobody has a day for yet, and not today's;
//   · a collection officer: their clients late paying, by the rule of «المتأخرين في الدفع» (lib/unpaidClients.js lateClients, 28 days).
// It replaces a message per lead (the 08:00 reminder and the overdue alert of lib/crmSla.js), which could run to dozens a day for one rep and put the
// institute's number at risk of a ban. Staff alerts are the institute's own people (category staff_alert, lib/whatsapp.js). Queued through the outbox, one per
// employee per day by its key, so a restart sends nothing twice.
const { overdueBefore } = require('./leadFollowUps');
const { lateClients } = require('./unpaidClients');
const { cairoToday } = require('./dates');
const { toDialable } = require('./phoneNumber');

const SEND_HOUR = 11;
const SEND_MINUTE = 20;
const MAX_LINES = 25;
const n = value => Number(value || 0).toLocaleString('en-US');

function daysBetween(fromDay, today) {
  const from = new Date(`${String(fromDay).slice(0, 10)}T00:00:00Z`).getTime();
  const to = new Date(`${today}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((to - from) / 86400000));
}

function dayOf(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value || '').slice(0, 10);
}

/** The text of one employee's message, or '' when there is nothing on them. */
function composeStaffDigest({ name, followUps = [], late = [] }, today) {
  if (!followUps.length && !late.length) return '';
  const lines = [`صباح الخير يا ${name || 'فندم'}`];
  const section = (title, items, line) => {
    if (!items.length) return;
    lines.push('', `${title} (${n(items.length)}):`);
    items.slice(0, MAX_LINES).forEach((item, index) => lines.push(`${index + 1}. ${line(item)}`));
    if (items.length > MAX_LINES) lines.push(`والباقي (${n(items.length - MAX_LINES)}) في الداشبورد.`);
  };
  section('عملاء متأخرين في المتابعة', followUps, lead =>
    `${lead.name || '—'} — ${lead.phone || 'من غير رقم'} — متأخر ${n(daysBetween(dayOf(lead.dueOn), today))} يوم`);
  section('عملاء متأخرين في الدفع', late, client =>
    `${client.name || '—'} — ${client.phone || 'من غير رقم'} — عليه ${n(Math.round(Number(client.outstanding) || 0))} جنيه، ${client.lastPaid ? `آخر دفعة من ${n(client.sinceDays)} يوم` : 'مدفعش لسه'}`);
  return lines.join('\n');
}

/** Each employee with something on them today: [{ staffId, name, phone, followUps, late }]. `late` can be passed in (the rows of lateClients). */
async function staffDigests(db, { tenantId, today = cairoToday(), late = null }) {
  const people = new Map();
  const personOf = id => {
    if (!people.has(id)) people.set(id, { staffId: id, name: null, phone: null, followUps: [], late: [] });
    return people.get(id);
  };
  const overdue = overdueBefore(today);
  const [leads] = await db.query(
    `SELECT l.id, l.name, l.phone, l.next_follow_up_date AS dueOn, l.assigned_sales_id AS staffId
       FROM leads l
      WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.assigned_sales_id IS NOT NULL AND l.next_follow_up_date IS NOT NULL${overdue.sql}
      ORDER BY l.next_follow_up_date ASC, l.id
      LIMIT 5000`, [tenantId, ...overdue.params]);
  for (const lead of leads) personOf(lead.staffId).followUps.push(lead);
  const lateRows = late || await lateClients(db, { tenantId, today });
  for (const client of lateRows) if (client.officerId) personOf(client.officerId).late.push(client);
  for (const person of people.values()) person.late.sort((a, b) => (Number(b.sinceDays) || 0) - (Number(a.sinceDays) || 0));
  if (!people.size) return [];
  const ids = [...people.keys()];
  const [staff] = await db.query(
    `SELECT id, name, phone FROM staff WHERE tenant_id = ? AND id IN (${ids.map(() => '?').join(',')}) AND is_active = 1 AND deleted_at IS NULL`,
    [tenantId, ...ids]);
  const active = new Map(staff.map(row => [row.id, row]));
  return [...people.values()]
    .filter(person => active.has(person.staffId))
    .map(person => ({ ...person, name: active.get(person.staffId).name, phone: active.get(person.staffId).phone }));
}

/** Queues today's message for each employee. Returns how many were queued. */
async function queueStaffDailyWhatsApp(db, { tenantId, today = cairoToday(), late = null, outbox = require('./outbox') }) {
  let queued = 0;
  for (const person of await staffDigests(db, { tenantId, today, late })) {
    const recipient = toDialable(person.phone);
    const message = composeStaffDigest(person, today);
    if (!recipient || !message) continue;
    const row = await outbox.enqueue({
      channel: 'whatsapp', recipient, tenantId, refType: 'staff_daily', refId: person.staffId,
      dedupeKey: `staff-daily:${tenantId}:${person.staffId}:${today}`,
      payload: { message, category: 'staff_alert' },
    }, db);
    if (row !== null) queued += 1;
  }
  return queued;
}

module.exports = { composeStaffDigest, staffDigests, queueStaffDailyWhatsApp, SEND_HOUR, SEND_MINUTE, MAX_LINES };
