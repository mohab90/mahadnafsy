#!/usr/bin/env node
'use strict';

/**
 * E-mails with hidden marks (3 Dec 2026 live: a client's e-mail on file ended in U+202C U+200F, pasted from a right-to-left box — it looks right everywhere and
 * matches no login typed by hand). Every writer now drops those marks (middleware/sanitize.js); this cleans the rows written before:
 * subscribers.email, users.email, leads.email. An address whose clean form another row of the same table already holds is NOT changed — it is listed, for a
 * person to look at (two records, one address).
 *
 *   node tools/email-hidden-marks.cjs                        # the report. Writes nothing.
 *   node tools/email-hidden-marks.cjs --apply                # clean them; a JSON backup of every old value is written first
 *   node tools/email-hidden-marks.cjs --undo <backup.json>   # put the old values back
 *
 * Reads the .env beside it (the server's own, when run on the server).
 */

const fs = require('fs');
const path = require('path');
const { INVISIBLE_MARKS } = require('../middleware/sanitize');

const COLUMNS = [
  { table: 'subscribers', column: 'email' },
  { table: 'users', column: 'email' },
  { table: 'leads', column: 'email' },
];

async function planEmailMarks(db, tenantId) {
  const changes = []; const clashes = [];
  for (const spec of COLUMNS) {
    const [rows] = await db.query(`SELECT id, ${spec.column} AS email FROM ${spec.table} WHERE tenant_id=? AND ${spec.column} IS NOT NULL AND ${spec.column}<>''`, [tenantId]);
    const held = new Map(rows.map(row => [String(row.email).toLowerCase(), row.id]));
    for (const row of rows) {
      const from = String(row.email);
      const to = from.replace(INVISIBLE_MARKS, '').trim();
      if (!to || to === from) continue;
      const holder = held.get(to.toLowerCase());
      if (holder && holder !== row.id) { clashes.push({ ...spec, id: row.id, from, to, heldBy: holder }); continue; }
      held.set(to.toLowerCase(), row.id);
      changes.push({ ...spec, id: row.id, from, to });
    }
  }
  return { changes, clashes };
}

async function applyEmailMarks(db, tenantId, changes) {
  let written = 0;
  for (const change of changes) {
    const [result] = await db.query(`UPDATE ${change.table} SET ${change.column}=? WHERE tenant_id=? AND id=? AND ${change.column}=?`, [change.to, tenantId, change.id, change.from]);
    written += result.affectedRows ? 1 : 0;
  }
  return written;
}

module.exports = { planEmailMarks, applyEmailMarks };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const mysql = require('mysql2/promise');
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const undoIndex = process.argv.indexOf('--undo');
  (async () => {
    const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
    try {
      if (undoIndex > -1) {
        const { changes } = JSON.parse(fs.readFileSync(process.argv[undoIndex + 1], 'utf8'));
        console.log(`put back: ${await applyEmailMarks(db, TENANT, changes.map(change => ({ ...change, from: change.to, to: change.from })))} of ${changes.length}`);
        return;
      }
      const { changes, clashes } = await planEmailMarks(db, TENANT);
      for (const change of changes) console.log(`  ${change.table} ${change.id}: ${JSON.stringify(change.from)} → ${change.to}`);
      console.log(`to clean: ${changes.length}. clashes (the clean address is another row's — left as they are): ${clashes.length}`);
      for (const clash of clashes) console.log(`  ${clash.table} ${clash.id}: ${JSON.stringify(clash.from)} → ${clash.to} (held by ${clash.heldBy})`);
      if (!process.argv.includes('--apply')) { console.log('\nreport only — nothing was written. Add --apply to clean.'); return; }
      const backup = path.join(process.cwd(), `email-hidden-marks-backup-${Date.now()}.json`);
      fs.writeFileSync(backup, JSON.stringify({ changes }));
      console.log(`cleaned: ${await applyEmailMarks(db, TENANT, changes)} of ${changes.length}. backup: ${backup}   (undo: node tools/email-hidden-marks.cjs --undo ${backup})`);
    } finally { await db.end(); }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
