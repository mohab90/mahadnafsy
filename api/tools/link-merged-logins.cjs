/**
 * The merges made before subscribers.merged_into_id (migration 466): each closed file is told the file it went into, from the merge tools' backups, so a
 * site login still tied to it signs in to that file (lib/subscriberIdentity.js). Owner-run, report first.
 *
 *   node tools/link-merged-logins.cjs <backup.json> [more.json …]            # report
 *   node tools/link-merged-logins.cjs --apply <backup.json> [more.json …]    # write; each closed file is changed once, never a live one
 *
 * Also lists the closed files that hold a login and are in no backup (closed some other way), for a person to look at.
 */
'use strict';

const fs = require('fs');
const path = require('path');
if (require.main === module) require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

/** gone id → kept id from the merge backups (tools/merge-duplicates-3dec.cjs, tools/merge-same-person-3dec.cjs). */
function pairsFrom(files) {
  const pairs = new Map();
  for (const file of files) for (const entry of JSON.parse(fs.readFileSync(file, 'utf8')).clients || []) if (entry.gone?.id && entry.keep?.id) pairs.set(entry.gone.id, entry.keep.id);
  return pairs;
}

module.exports = { pairsFrom };

if (require.main === module) {
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const apply = process.argv.includes('--apply');
  const files = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
  (async () => {
    const { pool } = require('../lib/db');
    try {
      const pairs = pairsFrom(files);
      let set = 0;
      for (const [gone, keep] of pairs) {
        if (!apply) continue;
        const [done] = await pool.query('UPDATE subscribers SET merged_into_id = ? WHERE tenant_id = ? AND id = ? AND deleted_at IS NOT NULL AND merged_into_id IS NULL', [keep, TENANT, gone]);
        set += done.affectedRows;
      }
      // Closed some other way (before the tools): the one live file of the same person — the same number (last nine digits) or e-mail, and the same first name.
      const { samePerson } = require('./merge-duplicates-3dec.cjs');
      const nine = column => `RIGHT(REGEXP_REPLACE(COALESCE(${column}, ''), '[^0-9]', ''), 9)`;
      const [orphans] = await pool.query(
        `SELECT s.id, s.client_code, s.name, s.phone, s.email FROM subscribers s JOIN users u ON u.id = s.firebase_uid AND u.tenant_id = s.tenant_id
          WHERE s.tenant_id = ? AND s.deleted_at IS NOT NULL AND s.merged_into_id IS NULL`, [TENANT]);
      let found = 0;
      for (const orphan of orphans) {
        const [live] = await pool.query(
          `SELECT l.id, l.client_code, l.name FROM subscribers l WHERE l.tenant_id = ? AND l.deleted_at IS NULL
            AND ((LENGTH(${nine('?')}) = 9 AND (${nine('l.phone')} = ${nine('?')} OR ${nine('l.phone2')} = ${nine('?')})) OR (? <> '' AND l.email = ?))`,
          [TENANT, orphan.phone, orphan.phone, orphan.phone, orphan.email || '', orphan.email || '']);
        const same = live.filter(row => samePerson(orphan.name, row.name));
        if (same.length !== 1) continue;
        found += 1;
        console.log(`  ${orphan.client_code || '—'} ${orphan.name} → ${same[0].client_code} ${same[0].name}`);
        if (apply) await pool.query('UPDATE subscribers SET merged_into_id = ? WHERE tenant_id = ? AND id = ? AND deleted_at IS NOT NULL AND merged_into_id IS NULL', [same[0].id, TENANT, orphan.id]);
      }
      console.log(`closed files that found their live file by number or e-mail and name: ${found}`);
      const [stuck] = await pool.query(
        `SELECT s.client_code, s.name, u.email FROM subscribers s JOIN users u ON u.id = s.firebase_uid AND u.tenant_id = s.tenant_id
          WHERE s.tenant_id = ? AND s.deleted_at IS NOT NULL AND s.merged_into_id IS NULL`, [TENANT]);
      console.log(`${pairs.size} merges in the backups; ${apply ? `${set} closed files now point at the file they went into` : 'report only — add --apply'}`);
      console.log(`closed files holding a login and pointing nowhere: ${stuck.length}`);
      for (const row of stuck) console.log(`  ${row.client_code || '—'} ${row.name} — ${row.email || ''}`);
    } finally { await pool.end(); }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
