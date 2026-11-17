'use strict';

// Which panel screens are opened, by whom, per Cairo day (table page_views, migration 412).
//
// «اكتشف ايه اكتر الصفحات الغير مستخدمه نهائيا … نتخلص منها» (the owner, 18 Nov 2026). The panel already says, in its presence beat, which screen has just been
// opened (routes/admin/presence.js); each such opening adds one here. Nothing here can fail the beat: a failed write is logged and dropped.
// tools/page-usage-report.cjs reads it: every screen with its openings, people and roles, and the screens nobody opened.

const { cairoToday } = require('./dates');

const PAGE = /^[a-z0-9_-]{1,64}$/i;

async function recordPageView(db, { tenantId, staffKey, role, page }, { today = cairoToday } = {}) {
  if (!tenantId || !staffKey || !PAGE.test(String(page || ''))) return false;
  await db.query(
    `INSERT INTO page_views (day, tenant_id, page, staff_key, role, opens, last_seen) VALUES (?, ?, ?, ?, ?, 1, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE opens = opens + 1, last_seen = UTC_TIMESTAMP(), role = VALUES(role)`,
    [today(), String(tenantId).slice(0, 64), String(page), String(staffKey).slice(0, 100), String(role || '').slice(0, 40)]);
  return true;
}

/** Every screen opened in the last `days` days: openings, distinct people, roles, last opening. */
async function pageUsage(db, { tenantId, days = 30, today = cairoToday } = {}) {
  const since = new Date(`${today()}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - (days - 1));
  const [rows] = await db.query(
    `SELECT page, SUM(opens) AS opens, COUNT(DISTINCT staff_key) AS people, GROUP_CONCAT(DISTINCT NULLIF(role, '') ORDER BY role) AS roles, MAX(last_seen) AS last_seen
       FROM page_views WHERE tenant_id = ? AND day >= ? GROUP BY page ORDER BY opens DESC`,
    [tenantId, since.toISOString().slice(0, 10)]);
  const [[span]] = await db.query('SELECT MIN(day) AS first_day, COUNT(DISTINCT day) AS days FROM page_views WHERE tenant_id = ?', [tenantId]);
  return {
    coveredDays: Number(span?.days || 0), firstDay: span?.first_day || null,
    pages: rows.map(row => ({ page: row.page, opens: Number(row.opens), people: Number(row.people), roles: row.roles ? String(row.roles).split(',') : [], lastSeen: row.last_seen })),
  };
}

module.exports = { recordPageView, pageUsage };
