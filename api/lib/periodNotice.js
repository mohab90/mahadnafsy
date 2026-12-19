'use strict';
// A notice written once a period (a day, a week) for one person or for an audience, and refreshed when its figures change. The Dokki late list, the late instalments and
// the documents running out each kept their own copy of this (19 Dec 2026).

const { uuidv4 } = require('./id');

/** `day` names the period (YYYY-MM-DD, its first day). `recipientStaffId` null: everyone the type is for (lib/notificationAudience.js). */
async function writePeriodNotice(db, { tenantId, recipientStaffId = null, type, title, message, day, data = {} }) {
  const json = JSON.stringify({ day, ...data });
  const [[existing]] = await db.query(
    'SELECT id FROM notifications WHERE tenant_id = ? AND type = ? AND recipient_staff_id <=> ? AND data_json LIKE ? LIMIT 1',
    [tenantId, type, recipientStaffId, `%"day":"${day}"%`]);
  if (existing) await db.query('UPDATE notifications SET message = ?, data_json = ? WHERE id = ? AND tenant_id = ?', [message, json, existing.id, tenantId]);
  else await db.query(
    'INSERT INTO notifications (id, tenant_id, recipient_staff_id, type, title, message, data_json) VALUES (?,?,?,?,?,?,?)',
    [uuidv4(), tenantId, recipientStaffId, type, title, message, json]);
}

module.exports = { writePeriodNotice };
