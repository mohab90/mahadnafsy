#!/usr/bin/env node
'use strict';

/**
 * 25 Nov 2026, the owner about Hazem (a MANAGER whose permissions grid is saved): «يسجّل ويتعامل مع فلوس العملاء، واي حاجه مفتوحه عنده تكون عنده كل الصلاحيات».
 *
 * The code now gives a manager every ticked screen's own actions (api/constants/permissions.js SCREEN_ACTIONS). This writes the same into the account's SAVED grid, so the
 * staff screen shows what he really holds, plus the keys of recording and handling clients' money (the payments page: view_orders, manage_orders, manage_payments,
 * confirm_transfers). Nothing is taken away. Deleting, exporting and bulk WhatsApp are not added (they are not a screen's actions — the owner ticks them if he wants).
 *
 *   node tools/manager-full-screen-rights.cjs --staff <email or staff id>                  # dry run: the grid now, the grid after, each key added
 *   node tools/manager-full-screen-rights.cjs --staff <email or id> --apply [--backup <file>]
 *   node tools/manager-full-screen-rights.cjs --undo <backup file> [--apply]
 *   --tenant <id> (default DEFAULT_TENANT_ID)
 *
 * Only a MANAGER account with a saved grid is changed (a manager without one already holds everything). --apply writes the backup (the grid as it was) FIRST and refuses to
 * start if it cannot, then the new grid, bumps the account's session so the change applies at once, and writes an audit row (staff.permissions_updated) — AUDIT_HMAC_SECRET /
 * AUDIT_HMAC_SECRET_FILE as for the API. Reads the .env beside the api. Never run on production without the owner.
 */

const fs = require('fs');
const path = require('path');
const { PERMISSIONS, SCREEN_ACTIONS, savedGrid, withScreenActions } = require('../constants/permissions');

const ACTOR = 'tool:manager-full-screen-rights';
const MONEY = ['view_orders', 'manage_orders', 'manage_payments', 'confirm_transfers'];

/** The grid after: the saved one, the clients' money keys, and every ticked screen's actions. Pure. */
function grantedGrid(grid) {
  const known = new Set(Object.values(PERMISSIONS));
  return withScreenActions([...new Set([...grid, ...MONEY])]).filter(key => known.has(key) || grid.includes(key));
}

async function findManager(db, tenantId, who) {
  const [rows] = await db.query(
    'SELECT id, name, email, role, permissions_json FROM staff WHERE tenant_id = ? AND (id = ? OR LOWER(email) = LOWER(?)) AND deleted_at IS NULL', [tenantId, who, who]);
  if (rows.length !== 1) throw new Error(`no single staff account matches «${who}» (${rows.length} found)`);
  const staff = rows[0];
  if (String(staff.role).toUpperCase() !== 'MANAGER') throw new Error(`«${staff.name}» is ${staff.role}, not MANAGER — nothing to do`);
  return staff;
}

async function main(argv) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const flag = name => argv.includes(name);
  const valueOf = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
  const { pool } = require('../lib/db');
  const { writeAuditEvent } = require('../lib/auditTrail');
  try {
    const tenantId = valueOf('--tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
    if (flag('--undo')) {
      const backup = JSON.parse(fs.readFileSync(path.resolve(valueOf('--undo')), 'utf8'));
      if (backup.tool !== ACTOR) throw new Error('this is not a backup written by manager-full-screen-rights');
      console.log(`undo: «${backup.name}» back to ${backup.before === null ? 'no saved grid' : `${backup.before.length} keys`}`);
      if (!flag('--apply')) return console.log('\ndry run -- nothing written. Run again with --apply.');
      await pool.query('UPDATE staff SET permissions_json = ? WHERE tenant_id = ? AND id = ?', [backup.before === null ? null : JSON.stringify(backup.before), backup.tenantId, backup.staffId]);
      await pool.query('UPDATE users SET session_version = session_version + 1 WHERE tenant_id = ? AND LOWER(email) = LOWER(?)', [backup.tenantId, backup.email]).catch(() => {});
      await writeAuditEvent({ action: 'staff.permissions_updated', entityType: 'staff', entityId: backup.staffId, severity: 'warning', req: { tenantId: backup.tenantId }, metadata: { by: ACTOR, undo: true } });
      return console.log('undone.');
    }
    const who = valueOf('--staff');
    if (!who) throw new Error('usage: --staff <email or staff id> [--apply]');
    const staff = await findManager(pool, tenantId, who);
    const grid = savedGrid(staff);
    if (grid === null) return console.log(`«${staff.name}» has no saved grid: as a MANAGER he already holds every permission. Nothing to do.`);
    const after = grantedGrid(grid);
    const added = after.filter(key => !grid.includes(key));
    console.log(`«${staff.name}» (${staff.email}) — MANAGER, saved grid of ${grid.length} keys`);
    console.log(`\nnow:   ${grid.join(', ')}`);
    console.log(`after: ${after.join(', ')}`);
    console.log(`\nadded (${added.length}):`);
    for (const key of added) {
      const why = MONEY.includes(key) && !grid.some(screen => (SCREEN_ACTIONS[screen] || []).includes(key)) ? 'clients\' money' : `actions of ${grid.filter(screen => (SCREEN_ACTIONS[screen] || []).includes(key)).join(' / ')}`;
      console.log(`  + ${key} (${why})`);
    }
    if (!added.length) return console.log('\nnothing to add.');
    if (!flag('--apply')) return console.log('\ndry run -- nothing written. Run again with --apply.');
    const file = path.resolve(valueOf('--backup') || `manager-rights-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    try {
      fs.writeFileSync(file, JSON.stringify({ tool: ACTOR, takenAt: new Date().toISOString(), tenantId, staffId: staff.id, name: staff.name, email: staff.email, before: grid, after }, null, 1), { flag: 'wx' });
      if (JSON.parse(fs.readFileSync(file, 'utf8')).staffId !== staff.id) throw new Error('the backup read back wrong');
    } catch (error) { throw new Error(`cannot write the backup ${file}: ${error.message} — nothing was changed`); }
    await pool.query('UPDATE staff SET permissions_json = ? WHERE tenant_id = ? AND id = ?', [JSON.stringify(after), tenantId, staff.id]);
    await pool.query('UPDATE users SET session_version = session_version + 1 WHERE tenant_id = ? AND LOWER(email) = LOWER(?)', [tenantId, staff.email]).catch(() => {});
    await writeAuditEvent({ action: 'staff.permissions_updated', entityType: 'staff', entityId: staff.id, severity: 'warning', req: { tenantId }, metadata: { by: ACTOR, added, backup: path.basename(file) } });
    console.log(`\napplied. backup: ${file}\nTo undo: node tools/manager-full-screen-rights.cjs --undo ${file} --apply`);
  } finally { await pool.end().catch(() => {}); }
}

module.exports = { grantedGrid, MONEY };

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
