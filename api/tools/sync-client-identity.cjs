#!/usr/bin/env node
'use strict';
// The copies of a client's name and number that no longer say what the client's row says (lib/clientIdentityCopies.js; edits before 2 Dec 2026 moved none of them).
// Run on the server:  node api/tools/sync-client-identity.cjs [tenant-id]      (counts, writes nothing)      … --list  (the clients)      … --apply   (writes)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { COPIES, followClientIdentity } = require('../lib/clientIdentityCopies');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const CHECKS = [
  ...COPIES.filter(([, , name]) => name).map(([table, owner, name]) => [table, `${table} x ON x.${owner} COLLATE utf8mb4_unicode_ci = s.id COLLATE utf8mb4_unicode_ci AND x.tenant_id COLLATE utf8mb4_unicode_ci = s.tenant_id COLLATE utf8mb4_unicode_ci`, `x.${name}`]),
  ['leads', 'leads x ON x.id = s.lead_id AND x.tenant_id = s.tenant_id', 'x.name'],
  ['users', "users x ON x.id = s.firebase_uid AND x.tenant_id = s.tenant_id AND x.role IN ('user','client','student','customer')", 'x.name'],
];

(async () => {
  const stale = new Map();
  for (const [label, join, column] of CHECKS) {
    const [rows] = await pool.query(
      `SELECT s.id, s.client_code, s.name, ${column} AS copy FROM subscribers s JOIN ${join}
        WHERE s.tenant_id=? AND s.deleted_at IS NULL AND TRIM(COALESCE(s.name,''))<>'' AND NOT (BINARY ${column} <=> BINARY s.name)`, [TENANT]);
    console.log(`${label}: ${rows.length}`);
    for (const row of rows) { if (args.includes('--list')) console.log(`   ${row.client_code}  «${row.copy ?? ''}» ← «${row.name}»`); (stale.get(row.id) || stale.set(row.id, []).get(row.id)).push({ table: label, was: row.copy }); }
  }
  console.log(`${stale.size} clients.`);
  if (!APPLY) { console.log('Nothing was written. Add --apply to write.'); return; }
  const file = path.join(process.cwd(), `client-identity-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify([...stale].map(([id, copies]) => ({ id, copies })), null, 1));
  console.log(`The old values: ${file}`);
  for (const id of stale.keys()) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      // The name alone: which number is right when they differ is a person's answer.
      const [[client]] = await conn.query('SELECT phone FROM subscribers WHERE id=? AND tenant_id=? FOR UPDATE', [id, TENANT]);
      if (client) await followClientIdentity(conn, { tenantId: TENANT, subscriberId: id, before: { phone: client.phone } });
      await conn.commit();
    } catch (error) { await conn.rollback().catch(() => {}); console.error(id, error.message); } finally { conn.release(); }
  }
  console.log('Written.');
})().then(() => pool.end()).catch(error => { console.error(error.message); process.exitCode = 1; return pool.end(); });
