#!/usr/bin/env node
'use strict';
// The owners' names copied on leads and clients that are not the employee's own name any more (lib/staffNameCopies.js; a rename used to move none of them).
// Run on the server:  node api/tools/sync-owner-names.cjs [tenant-id]   (lists, writes nothing)      … --apply   (writes; the old names are kept in a JSON beside it)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { COPIES } = require('../lib/staffNameCopies');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');

(async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const backup = [];
    for (const [table, owner] of COPIES) {
      const [rows] = await conn.query(
        `SELECT t.id, t.${owner}_name AS was, st.name AS now FROM ${table} t JOIN staff st ON st.id = t.${owner}_id AND st.tenant_id = t.tenant_id
          WHERE t.tenant_id = ? AND NOT (t.${owner}_name <=> st.name)${APPLY ? ' FOR UPDATE' : ''}`, [TENANT]);
      const kinds = new Map();
      for (const row of rows) { const key = `${row.was ?? '(فاضي)'} ← ${row.now}`; kinds.set(key, (kinds.get(key) || 0) + 1); backup.push({ table, column: `${owner}_name`, id: row.id, was: row.was }); }
      console.log(`${table}.${owner}_name: ${rows.length}`);
      for (const [key, n] of [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`   ${n}  ${key}`);
      if (APPLY && rows.length) await conn.query(
        `UPDATE ${table} t JOIN staff st ON st.id = t.${owner}_id AND st.tenant_id = t.tenant_id SET t.${owner}_name = st.name, t.updated_at = t.updated_at
          WHERE t.tenant_id = ? AND NOT (t.${owner}_name <=> st.name)`, [TENANT]);
    }
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    if (backup.length) { const file = path.join(process.cwd(), `owner-names-${Date.now()}.json`); fs.writeFileSync(file, JSON.stringify(backup)); console.log(`The old names: ${file}`); }
    await conn.commit();
    console.log('Written.');
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
})().then(() => pool.end()).catch(error => { console.error(error.message); process.exitCode = 1; return pool.end(); });
