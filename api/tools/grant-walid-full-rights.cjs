#!/usr/bin/env node
'use strict';

/**
 * «وليد» — full rights (28 Nov 2026, the owner: «اديله كل الصلاحيات»). The ADMIN role passes every permission check and holds the owner's powers (api/constants/permissions.js
 * holdsEverything, api/middleware/auth.js holdsOwnerPowers) — but only while the account has the ADMIN role and no permission list of its own: a list replaces the role's
 * defaults, and a different role is a different job. This tool makes his account that: role ADMIN, no list of his own, no data scope of his own.
 *
 *   node tools/grant-walid-full-rights.cjs                    # the report: his role, scope and list, and whether the account passes every check. Writes nothing.
 *   node tools/grant-walid-full-rights.cjs --apply            # role -> ADMIN, permissions_json -> NULL, data_scope -> NULL; the old values are written to a JSON backup first
 *   node tools/grant-walid-full-rights.cjs --staff=<id|email> # when the name does not find him alone
 *
 * The accounts preview («معاينة الحساب») and the confirming of an advance he raised himself needed code changes, which come with the release, not with this tool.
 * Reads the .env beside it (the server's own, when run on the server).
 */

const path = require('path');
const { API_ROOT, APPLY, TENANT, connect, findStaff, writeBackup } = require('./staffGrantSupport.cjs');
const { holdsEverything, resolveDataScope, resolvePermissions } = require(path.join(API_ROOT, 'constants', 'permissions.js'));

const report = record => {
  const perms = resolvePermissions(record);
  return `role ${String(record.role).toUpperCase()}, own list: ${record.permissions_json ? 'yes' : 'no'}, scope: ${resolveDataScope(record, { fallback: 'none' })}, `
    + `passes every check: ${holdsEverything(record) ? 'YES' : 'no'}, ${perms === '*' ? 'every permission' : `${perms.length} permissions`}`;
};

(async () => {
  const db = await connect();
  try {
    const staff = await findStaff(db, { names: ['walid', 'waleed', 'وليد'] });
    if (!staff) return;
    console.log(`account: ${staff.name} <${staff.email}> id=${staff.id}`);
    console.log(`now:   ${report(staff)}`);
    console.log(`after: ${report({ ...staff, role: 'ADMIN', permissions_json: null, data_scope: null })}`);
    const unchanged = String(staff.role).toUpperCase() === 'ADMIN' && !staff.permissions_json && !staff.data_scope;
    if (unchanged) { console.log('\nthe account already is the ADMIN role with no list and no scope of its own — nothing to change.'); return; }
    if (!APPLY) { console.log('\nreport only — nothing was written. Add --apply to give him the ADMIN role with no list of his own.'); return; }

    const backup = writeBackup('grant-walid', staff);
    const [result] = await db.query(
      "UPDATE staff SET role='ADMIN', permissions_json=NULL, data_scope=NULL WHERE tenant_id=? AND id=? AND role=? AND permissions_json <=> ? AND data_scope <=> ?",
      [TENANT, staff.id, staff.role, staff.permissions_json, staff.data_scope]);
    if (!result.affectedRows) { console.log('his row changed while this ran — nothing was written; run it again.'); return; }
    console.log(`\nwritten.   backup: ${backup}`);
    console.log('to undo: put the role, permissions_json and data_scope from the backup back on his row. He signs in again to see the whole panel.');
  } finally {
    await db.end();
  }
})().catch(error => { console.error(error.message); process.exit(1); });
