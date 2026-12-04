'use strict';

/**
 * The bell's old backlog (4 Dec 2026, the evaluation: «الإشعارات: آلاف مش مقروءة»): every unread notification older than --days (default 14) is marked read,
 * so the bell shows what is new. Nothing is deleted; the ids are saved first, so the step can be undone by setting read_at back to NULL for them.
 *
 *   node api/tools/settle-old-notifications.cjs                 how many, by type, nothing written
 *   node api/tools/settle-old-notifications.cjs --apply         marks them read, after saving their ids to a JSON backup in $BACKUP_DIR (else the home folder)
 *   node api/tools/settle-old-notifications.cjs --days 30       older than 30 days instead
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pool } = require('../lib/db');

const TENANT = process.env.TENANT_ID || 'tenant-default';
const apply = process.argv.includes('--apply');
const daysAt = process.argv.indexOf('--days');
const days = Math.max(1, Number(daysAt > 0 ? process.argv[daysAt + 1] : 14) || 14);

(async () => {
  const where = 'tenant_id = ? AND read_at IS NULL AND created_at < NOW() - INTERVAL ? DAY';
  const [byType] = await pool.query(`SELECT type, COUNT(*) AS n FROM notifications WHERE ${where} GROUP BY type ORDER BY n DESC`, [TENANT, days]);
  const [[left]] = await pool.query('SELECT COUNT(*) AS n FROM notifications WHERE tenant_id = ? AND read_at IS NULL AND created_at >= NOW() - INTERVAL ? DAY', [TENANT, days]);
  const total = byType.reduce((sum, row) => sum + Number(row.n), 0);
  console.log(JSON.stringify({ olderThanDays: days, unreadOld: total, byType: Object.fromEntries(byType.map(row => [row.type, Number(row.n)])), unreadNewerKept: Number(left.n), apply }, null, 1));
  if (!apply || !total) process.exit(0);
  const [rows] = await pool.query(`SELECT id FROM notifications WHERE ${where}`, [TENANT, days]);
  const backup = path.join(process.env.BACKUP_DIR || os.homedir(), `settle-old-notifications-${Date.now()}.json`);
  fs.writeFileSync(backup, JSON.stringify(rows.map(row => row.id)));
  let changed = 0;
  for (let at = 0; at < rows.length; at += 1000) {
    const ids = rows.slice(at, at + 1000).map(row => row.id);
    const [result] = await pool.query('UPDATE notifications SET read_at = NOW() WHERE tenant_id = ? AND read_at IS NULL AND id IN (?)', [TENANT, ids]);
    changed += result.affectedRows;
  }
  console.log(`marked read ${changed}; backup ${backup}`);
  process.exit(0);
})().catch(error => { console.error(error.message); process.exit(1); });
