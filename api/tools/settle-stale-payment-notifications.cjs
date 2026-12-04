'use strict';

/**
 * The «waiting for review» notifications of payments already decided (4 Dec 2026). From this release a decision clears them (lib/notification.js
 * settleWaitingNotifications); this clears the ones left from before: every unread «⏳ … مستنية مراجعتك» / «⏰ … أكتر من 24 ساعة» whose payment is no longer
 * pending (confirmed, refused, voided, or gone).
 *
 *   node api/tools/settle-stale-payment-notifications.cjs           how many, nothing written
 *   node api/tools/settle-stale-payment-notifications.cjs --apply   marks them read, after saving their ids to a JSON backup in $BACKUP_DIR (else the home folder)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pool } = require('../lib/db');
const { WAITING_TITLES } = require('../lib/notification');

const TENANT = process.env.TENANT_ID || 'tenant-default';
const apply = process.argv.includes('--apply');

(async () => {
  const [rows] = await pool.query(
    `SELECT n.id FROM notifications n
       LEFT JOIN payments p ON p.tenant_id = n.tenant_id AND p.id = JSON_UNQUOTE(JSON_EXTRACT(n.data_json, '$.paymentId'))
      WHERE n.tenant_id = ? AND n.type = 'payment' AND n.read_at IS NULL AND n.title IN (?, ?)
        AND (p.id IS NULL OR p.deleted_at IS NOT NULL OR p.status <> 'pending')`, [TENANT, ...WAITING_TITLES]);
  const [[still]] = await pool.query(
    `SELECT COUNT(*) AS n FROM notifications n WHERE n.tenant_id = ? AND n.type = 'payment' AND n.read_at IS NULL AND n.title IN (?, ?)`, [TENANT, ...WAITING_TITLES]);
  console.log(JSON.stringify({ unreadWaitingNotifications: Number(still.n), forDecidedPayments: rows.length, leftForPaymentsStillWaiting: Number(still.n) - rows.length, apply }, null, 1));
  if (!apply || !rows.length) process.exit(0);
  const backup = path.join(process.env.BACKUP_DIR || os.homedir(), `settle-stale-payment-notifications-${Date.now()}.json`);
  fs.writeFileSync(backup, JSON.stringify(rows.map(row => row.id)));
  let changed = 0;
  for (let at = 0; at < rows.length; at += 500) {
    const ids = rows.slice(at, at + 500).map(row => row.id);
    const [result] = await pool.query('UPDATE notifications SET read_at = NOW() WHERE tenant_id = ? AND read_at IS NULL AND id IN (?)', [TENANT, ids]);
    changed += result.affectedRows;
  }
  console.log(`marked read ${changed}; backup ${backup}`);
  process.exit(0);
})().catch(error => { console.error(error.message); process.exit(1); });
