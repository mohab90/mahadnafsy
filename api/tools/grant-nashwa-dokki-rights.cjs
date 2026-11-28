#!/usr/bin/env node
'use strict';

/**
 * «نشوى» — the Dokki manager (28 Nov 2026): every round action answered «تعذر». Her account carries its own permission list (staff.permissions_json), which replaces the role's
 * defaults entirely, so a box the routes ask for and her list lacks is a refusal, whatever the role is.
 *
 *   node tools/grant-nashwa-dokki-rights.cjs                    # the report: her role, scope and list, and for each thing she does the box it needs and whether she holds it. Writes nothing.
 *   node tools/grant-nashwa-dokki-rights.cjs --apply            # adds the boxes below that her list lacks; the old row is written to a JSON backup first
 *   node tools/grant-nashwa-dokki-rights.cjs --staff=<id|email> # when the name does not find her alone
 *
 * What each action asks for (api/routes/daqqi-rounds.js, dokkiCertificateRequests.js, admin/stafflists.js):
 *   manage_daqqi      list the rounds, add clients to a round, move a client between rounds, change a round (start date, hall), ask for a round's certificates with the course dates
 *   view_subscribers  read the clients picked for a round by id (until the release that lets manage_daqqi read them, the add-clients screen needs this box too)
 * Only the permission list is touched. Her role (it must be daqqi_manager for the branch routes) and data scope are reported, never changed.
 * Reads the .env beside it (the server's own, when run on the server).
 */

const path = require('path');
const { API_ROOT, APPLY, TENANT, connect, findStaff, writeBackup } = require('./staffGrantSupport.cjs');
const { hasPermission, resolvePermissions, resolveDataScope } = require(path.join(API_ROOT, 'constants', 'permissions.js'));
const { BRANCH_ROLES } = require(path.join(API_ROOT, 'lib', 'physicalBranches.js'));

const NEEDED = ['manage_daqqi', 'view_subscribers'];
const ACTIONS = [
  ['فتح جدول الدقي وقراءة الروندات', 'manage_daqqi'],
  ['إضافة عملاء لروند (قراءة العملاء المختارين)', 'view_subscribers'],
  ['إضافة عملاء لروند (الحفظ)', 'manage_daqqi'],
  ['نقل عميل من روند لروند', 'manage_daqqi'],
  ['تعديل تاريخ بداية الروند أو القاعة', 'manage_daqqi'],
  ['طلب شهادات الروند وتحديد بداية ونهاية الكورس', 'manage_daqqi'],
];

const howMany = record => {
  const perms = resolvePermissions(record);
  return perms === '*' ? 'every permission' : `${perms.length} permissions`;
};

(async () => {
  const db = await connect();
  try {
    const staff = await findStaff(db, { names: ['nashwa', 'نشوى', 'نشوي'], role: 'DAQQI_MANAGER' });
    if (!staff) return;
    const role = String(staff.role || '').toUpperCase();
    console.log(`account: ${staff.name} <${staff.email}> id=${staff.id}`);
    console.log(`role: ${role}${BRANCH_ROLES.includes(role) ? '' : '   <-- NOT a branch role: the Dokki routes refuse it whatever its list says; change the role from the staff screen'}`);
    console.log(`data scope: ${resolveDataScope(staff, { fallback: 'none' })}   own list: ${staff.permissions_json ? 'yes' : "no (the role's defaults apply)"}   now holds: ${howMany(staff)}`);
    for (const [action, key] of ACTIONS) console.log(`  ${hasPermission(staff, key) ? 'ok     ' : 'MISSING'}  ${key.padEnd(17)} ${action}`);

    const missing = NEEDED.filter(key => !hasPermission(staff, key));
    if (!missing.length) { console.log('\nnothing to add — she holds every box above.'); return; }
    if (!staff.permissions_json) {
      console.log(`\nher account has no list of its own, so the role's defaults apply and lack: ${missing.join(', ')} — change the role's defaults from «الأدوار والصلاحيات»; nothing is written here.`);
      return;
    }
    const current = typeof staff.permissions_json === 'string' ? JSON.parse(staff.permissions_json) : staff.permissions_json;
    const next = [...new Set([...current, ...missing])];
    console.log(`\nbefore: ${current.length} boxes\nadding: ${missing.join(', ')}\nafter:  ${next.length} boxes`);
    if (!APPLY) { console.log('\nreport only — nothing was written. Add --apply to add them.'); return; }

    const backup = writeBackup('grant-nashwa', staff);
    const [result] = await db.query('UPDATE staff SET permissions_json=? WHERE tenant_id=? AND id=? AND permissions_json=?', [JSON.stringify(next), TENANT, staff.id, staff.permissions_json]);
    if (!result.affectedRows) { console.log('her row changed while this ran — nothing was written; run it again.'); return; }
    const [[row]] = await db.query('SELECT permissions_json FROM staff WHERE tenant_id=? AND id=?', [TENANT, staff.id]);
    console.log(`\nwritten. now holds: ${howMany({ ...staff, permissions_json: row.permissions_json })}.   backup: ${backup}`);
    console.log('to undo: put the permissions_json from the backup back on her row. She may need to sign in again (a session keeps its permissions for about half a minute).');
  } finally {
    await db.end();
  }
})().catch(error => { console.error(error.message); process.exit(1); });
