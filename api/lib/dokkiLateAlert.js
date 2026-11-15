'use strict';

// The alert for «متأخر» clients (lib/dokkiLateCollection.js): the Dokki team's bell says how many there are, once a Cairo day, with the count refreshed if it changes
// (15 Nov 2026, the owner). The badge on the Dokki screen reads the same list through a short cache.

const { lateClients } = require('./dokkiLateCollection');
const { cairoToday } = require('./dates');
const { uuidv4 } = require('./id');

const TYPE = 'dokki_late';
const TITLE = 'عملاء متأخرين في الدقي';
const CACHE_MS = 60 * 1000;
const cache = new Map();

/** How many are late now: asked on every page load by the badge, so answered from a minute-old list. */
async function lateCount(db, { tenantId, branch = 'DAQQI', now = Date.now() }) {
  const key = `${tenantId}:${branch}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.count;
  const count = (await lateClients(db, { tenantId, branch })).length;
  cache.set(key, { at: now, count });
  return count;
}
const forgetLateCount = () => cache.clear();

/** Writes (or refreshes) today's notification. Returns the number of late clients. */
async function alertDokkiLate(db, { tenantId, branch = 'DAQQI', today = cairoToday() }) {
  const late = await lateClients(db, { tenantId, branch, today });
  cache.set(`${tenantId}:${branch}`, { at: Date.now(), count: late.length });
  if (!late.length) return 0;
  const message = `${late.length} عميل حضروا 3 محاضرات أو أكتر من غير ما يدفعوا قسط — اضغط وشوف القايمة`;
  const data = JSON.stringify({ day: today, count: late.length, branch, tab: 'daqqi_reports', view: 'late' });
  const [[existing]] = await db.query(
    `SELECT id FROM notifications WHERE tenant_id = ? AND type = ? AND recipient_staff_id IS NULL AND data_json LIKE ? LIMIT 1`, [tenantId, TYPE, `%"day":"${today}"%`]);
  if (existing) await db.query('UPDATE notifications SET message = ?, data_json = ? WHERE id = ? AND tenant_id = ?', [message, data, existing.id, tenantId]);
  else await db.query(
    `INSERT INTO notifications (id, tenant_id, recipient_staff_id, type, title, message, data_json) VALUES (?,?,?,?,?,?,?)`,
    [uuidv4(), tenantId, null, TYPE, TITLE, message, data]);
  return late.length;
}

module.exports = { lateCount, forgetLateCount, alertDokkiLate, TYPE, TITLE };
