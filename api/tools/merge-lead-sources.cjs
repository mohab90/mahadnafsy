#!/usr/bin/env node
'use strict';
// A lead source typed two ways is one source (6 Dec 2026, R9: «الصحة النفسية» 12,106 and «صحة نفسية» 2,216). The reports already read the two as one name
// (lib/leadSourceLabels.js); this writes that name on the leads themselves, so a filter or an export of the raw column agrees too.
// Run on the server:  node api/tools/merge-lead-sources.cjs [tenant-id]   (lists, writes nothing)      … --apply   (writes; the old spellings are kept in a JSON beside it)
// Only Arabic spellings that fold onto a known name are touched; codes (facebook, website…) and free text nobody mapped stay as they are.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { leadSourceLabel, sourceCode } = require('../lib/leadSourceLabels');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');

/** The spellings to rewrite: [{ was, now, n }] — Arabic text, no code, whose name is another spelling. */
function plan(rows) {
  return rows
    .map(row => ({ was: String(row.source), now: leadSourceLabel(row.source), n: Number(row.n) || 0 }))
    .filter(row => /[؀-ۿ]/.test(row.was) && !sourceCode(row.was) && row.now !== row.was);
}

async function main() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT source, COUNT(*) AS n FROM leads WHERE tenant_id = ? AND source IS NOT NULL AND source <> '' GROUP BY source", [TENANT]);
    const moves = plan(rows);
    if (!moves.length) { await conn.rollback(); console.log('Every source is spelled one way. Nothing to do.'); return; }
    for (const move of moves.sort((a, b) => b.n - a.n)) console.log(`   ${move.n}  «${move.was}» ← «${move.now}»`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    const backup = [];
    for (const move of moves) {
      const [ids] = await conn.query('SELECT id FROM leads WHERE tenant_id = ? AND source = ? FOR UPDATE', [TENANT, move.was]);
      for (const { id } of ids) backup.push({ id, was: move.was });
      await conn.query('UPDATE leads SET source = ?, updated_at = updated_at WHERE tenant_id = ? AND source = ?', [move.now, TENANT, move.was]);
    }
    const file = path.join(process.cwd(), `lead-sources-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(backup));
    await conn.commit();
    console.log(`Written: ${backup.length} leads. The old spellings: ${file}`);
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
}

if (require.main === module) main().then(() => pool.end()).catch(error => { console.error(error.message); process.exitCode = 1; return pool.end(); });
module.exports = { plan };
