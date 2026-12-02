#!/usr/bin/env node
'use strict';

/**
 * One phone format (2 Dec 2026 live test: the same columns held 1017277668 and 01110436757).
 *
 * Every writer now keeps a number in one shape (lib/phoneNumber.js storedPhone): an Egyptian mobile without its zero or country code, any other number with
 * its own country code, digits only. This brings the rows written before to that shape: leads.phone, subscribers.phone / phone2, users.phone.
 * A number whose new shape another row of the same table already holds is NOT changed — it is listed, for a person to look at (two records, one number).
 * A value that is not a number at all is left as it is.
 *
 *   node tools/one-phone-format.cjs                        # the report: how many rows, by table, and the clashes. Writes nothing.
 *   node tools/one-phone-format.cjs --apply                # rewrite them; a JSON backup of every old value is written first
 *   node tools/one-phone-format.cjs --undo <backup.json>   # put the old values back
 *
 * Reads the .env beside it (the server's own, when run on the server).
 */

const fs = require('fs');
const path = require('path');
const { storedPhone } = require('../lib/phoneNumber');

const COLUMNS = [
  { table: 'leads', column: 'phone', branch: 'branch', live: 'deleted_at IS NULL' },
  { table: 'subscribers', column: 'phone', branch: 'branch', live: '1=1' },
  { table: 'subscribers', column: 'phone2', branch: 'branch', live: '1=1' },
  { table: 'users', column: 'phone', branch: null, live: '1=1' },
];

/** Every row whose number is not in the one shape: { changes: [{ table, column, id, from, to }], clashes: [...] }. Writes nothing. */
async function planPhoneFormat(db, tenantId) {
  const changes = [];
  const clashes = [];
  for (const spec of COLUMNS) {
    const [rows] = await db.query(
      `SELECT id, ${spec.column} AS phone${spec.branch ? `, ${spec.branch} AS branch` : ''} FROM ${spec.table}
        WHERE tenant_id=? AND ${spec.column} IS NOT NULL AND ${spec.column}<>'' AND ${spec.live}`, [tenantId]);
    const held = new Map(rows.map(row => [String(row.phone), row.id]));
    const taken = new Set(held.keys());
    for (const row of rows) {
      const from = String(row.phone);
      const to = storedPhone(from, row.branch);
      if (!to || to === from || !/^\d{9,15}$/.test(to)) continue;
      const holder = held.get(to);
      if (taken.has(to) && holder !== row.id) {
        clashes.push({ table: spec.table, column: spec.column, id: row.id, from, to, heldBy: holder });
        continue;
      }
      taken.add(to);
      held.set(to, row.id);
      changes.push({ table: spec.table, column: spec.column, id: row.id, from, to });
    }
  }
  return { changes, clashes };
}

/** Writes the plan's changes, each only while the row still holds the value it was read with. Returns how many were written. */
async function applyPhoneFormat(db, tenantId, changes) {
  let written = 0;
  for (const change of changes) {
    const [result] = await db.query(`UPDATE ${change.table} SET ${change.column}=? WHERE tenant_id=? AND id=? AND ${change.column}=?`,
      [change.to, tenantId, change.id, change.from]);
    written += result.affectedRows ? 1 : 0;
  }
  return written;
}

module.exports = { planPhoneFormat, applyPhoneFormat, COLUMNS };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const mysql = require('mysql2/promise');
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const undoIndex = process.argv.indexOf('--undo');
  (async () => {
    const db = await mysql.createConnection({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
      password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
    });
    try {
      if (undoIndex > -1) {
        const { changes } = JSON.parse(fs.readFileSync(process.argv[undoIndex + 1], 'utf8'));
        const back = await applyPhoneFormat(db, TENANT, changes.map(change => ({ ...change, from: change.to, to: change.from })));
        console.log(`put back: ${back} of ${changes.length}`);
        return;
      }
      const { changes, clashes } = await planPhoneFormat(db, TENANT);
      for (const spec of COLUMNS) {
        const n = changes.filter(change => change.table === spec.table && change.column === spec.column).length;
        console.log(`${spec.table}.${spec.column}: ${n} to rewrite`);
      }
      console.log(`clashes (the new shape is another row's — left as they are, look at them): ${clashes.length}`);
      for (const clash of clashes.slice(0, 50)) console.log(`  ${clash.table}.${clash.column} ${clash.id}: ${clash.from} → ${clash.to} (held by ${clash.heldBy})`);
      if (!process.argv.includes('--apply')) { console.log('\nreport only — nothing was written. Add --apply to rewrite.'); return; }
      const backup = path.join(process.cwd(), `one-phone-format-backup-${Date.now()}.json`);
      fs.writeFileSync(backup, JSON.stringify({ changes }));
      const written = await applyPhoneFormat(db, TENANT, changes);
      console.log(`rewritten: ${written} of ${changes.length}. backup: ${backup}   (undo: node tools/one-phone-format.cjs --undo ${backup})`);
    } finally {
      await db.end();
    }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
