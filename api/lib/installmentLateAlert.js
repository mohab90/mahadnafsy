'use strict';

/**
 * Tells the people about the late instalments of the 28-day rule (lib/installmentLate.js), once a Cairo day:
 *   · each responsible employee (the client's collection officer, else their sales rep) — how many of THEIR clients are late;
 *   · management — how many are late in all, how much they ask for and how many have nobody responsible.
 * One notification per person per day, refreshed if the count changes (a plan listed one by one would write thousands on the first day). The list itself is
 * «المتأخرين في الدفع» on the management page.
 */
const { lateClients, lateFigures, LATE_DAYS } = require('./unpaidClients');
const { cairoToday } = require('./dates');
const { uuidv4 } = require('./id');

const TYPE = 'installment_late';
const TITLE = 'عملاء متأخرين في القسط';
const CURRENCY_AR = { EGP: 'جنيه', SAR: 'ريال', USD: 'دولار' };
const n = value => Number(value).toLocaleString('en-US');

async function writeDaily(db, { tenantId, recipientStaffId, today, message, data }) {
  const json = JSON.stringify({ day: today, ...data });
  const [[existing]] = await db.query(
    'SELECT id FROM notifications WHERE tenant_id = ? AND type = ? AND recipient_staff_id <=> ? AND data_json LIKE ? LIMIT 1',
    [tenantId, TYPE, recipientStaffId, `%"day":"${today}"%`]);
  if (existing) await db.query('UPDATE notifications SET message = ?, data_json = ? WHERE id = ? AND tenant_id = ?', [message, json, existing.id, tenantId]);
  else await db.query(
    'INSERT INTO notifications (id, tenant_id, recipient_staff_id, type, title, message, data_json) VALUES (?,?,?,?,?,?,?)',
    [uuidv4(), tenantId, recipientStaffId, TYPE, TITLE, message, json]);
}

/** Writes (or refreshes) today's notifications. Returns the number of late clients. */
async function alertLateInstalments(db, { tenantId, today = cairoToday() }) {
  const { summary } = lateFigures(await lateClients(db, { tenantId, today }), { today, limit: 0 });
  if (!summary.count) return 0;
  for (const owner of summary.owners) {
    await writeDaily(db, {
      tenantId, recipientStaffId: owner.ownerId, today,
      message: `${n(owner.clients)} عميل من عملائك عليهم فلوس ومدفعوش من أكتر من ${LATE_DAYS} يوم — اضغط وشوف القايمة`,
      data: { count: owner.plans, clients: owner.clients, tab: 'management_hub' },
    });
  }
  const money = Object.entries(summary.byCurrency).map(([currency, value]) => `${n(value)} ${CURRENCY_AR[currency] || currency}`).join(' + ');
  await writeDaily(db, {
    tenantId, recipientStaffId: null, today,
    message: `${n(summary.count)} عميل أونلاين عليهم فلوس ومدفعوش من أكتر من ${LATE_DAYS} يوم (${money})${summary.withoutOwner ? ` — ${n(summary.withoutOwner)} منهم من غير مسؤول تحصيل` : ''}`,
    data: { count: summary.count, unassigned: summary.withoutOwner, tab: 'management_hub' },
  });
  return summary.count;
}

module.exports = { alertLateInstalments, TYPE, TITLE };
