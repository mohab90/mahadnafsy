#!/usr/bin/env node
'use strict';
// A client's and a payment's branch is written twice: `branch` (DAQQI…) and `branch_id` (branch-daqqi…). Until 7 Dec 2026 saving a client
// with no branch in the form kept `branch` and reset `branch_id` to Online Egypt (routes/admin/subscribers.js), so 133 clients and 10 of
// their payments read «الدقي» on one page and «أونلاين» on another (Dokki income 64,220 vs 62,340).
//
// A lead's too (10 Dec 2026): the sheet import (lib/sheets.js) wrote the branch alone, so 17,395 of 41,608 leads on live had no branch_id and a
// campaign or a finance count by branch id left them out while the lead lists showed them in the branch. A lead keeps its branch: only the id
// beside it is filled, and its updated_at is kept (a filled id is not an edit of the lead).
//
// `branch` is the one the staff chose, so it is the truth: this re-files `branch_id` from it, for subscribers, payments and leads.
//
// Run on the server:  node api/tools/align-branch-ids.cjs [tenant-id]            (dry run: counts and the first rows, writes nothing)
//                     node api/tools/align-branch-ids.cjs [tenant-id] --apply    (saves the old values to a JSON file first, then writes)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');

const IDS = { ONLINE_EGYPT: 'branch-online-egypt', ONLINE_SAUDI: 'branch-online-saudi', ONLINE_ABROAD: 'branch-online-abroad', DAQQI: 'branch-daqqi', TAGAMOA: 'branch-tagamoa', OTHER: 'branch-other' };
const TABLES = ['subscribers', 'payments', 'leads'];
// A lead's updated_at is when a person last changed it (the lists sort by it): filling the id beside its branch does not move it.
const KEEP = { leads: ', t.updated_at = t.updated_at' };
const CHUNK = 1000;
const args = process.argv.slice(2);
const TENANT = args.find(a => !a.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
// Out of the release folder, which every deploy replaces.
const BACKUP_DIR = fs.existsSync('/var/backups/mahad-tools') ? '/var/backups/mahad-tools' : process.cwd();
const wanted = `CASE t.branch ${Object.entries(IDS).map(([key, id]) => `WHEN '${key}' THEN '${id}'`).join(' ')} END`;
const misfiled = `t.tenant_id = ? AND t.branch IN (?) AND COALESCE(t.branch_id, '') <> ${wanted}`;

async function wrong(table) {
  const [rows] = await pool.query(`SELECT t.id, t.branch, t.branch_id, ${wanted} AS should_be FROM ${table} t WHERE ${misfiled}`, [TENANT, Object.keys(IDS)]);
  return rows;
}

(async () => {
  const found = {};
  for (const table of TABLES) found[table] = await wrong(table);
  for (const [table, rows] of Object.entries(found)) {
    const groups = {};
    for (const row of rows) { const key = `${row.branch}: ${row.branch_id} → ${row.should_be}`; groups[key] = (groups[key] || 0) + 1; }
    console.log(`${table}: ${rows.length} to re-file`, groups);
  }
  if (!APPLY) { console.log('\nDry run: nothing written. Add --apply to write.'); return; }
  const file = path.join(BACKUP_DIR, `align-branch-ids-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(found, null, 1));
  console.log(`\nOld values saved to ${file}`);
  for (const table of TABLES) {
    // A thousand rows a statement, each still re-checked: a row someone re-filed since the dry run is left as they left it.
    const ids = found[table].map(row => row.id);
    let filed = 0;
    for (let at = 0; at < ids.length; at += CHUNK) {
      const [result] = await pool.query(
        `UPDATE ${table} t SET t.branch_id = ${wanted}${KEEP[table] || ''} WHERE ${misfiled} AND t.id IN (?)`, [TENANT, Object.keys(IDS), ids.slice(at, at + CHUNK)]);
      filed += result.affectedRows;
    }
    console.log(`${table}: ${filed} re-filed`);
  }
  for (const table of TABLES) console.log(`${table}: ${(await wrong(table)).length} left`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
