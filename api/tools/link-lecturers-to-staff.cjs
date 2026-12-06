#!/usr/bin/env node
'use strict';

/**
 * R6 (6 Dec 2026 review: «المحاضرين قائمة منفصلة عن الموظفين — أسامي مكررة»). A lecturer is one person: the employee row (staff, which signs in and is paid) and
 * the public profile (therapists, the site's card) tied to it by therapists.staff_id — the portal, the pay and the course lists read that tie. A profile left
 * untied shows a name the staff list does not have, and the employee's own name beside it. This ties every untied profile to the one employee whose name is
 * the same (titles «د/», «أ/» and spelling ignored, lib/warehouseSheet.js nameKey), a lecturer's job first; two candidates or none are listed, never guessed.
 *
 *   node tools/link-lecturers-to-staff.cjs            # dry run: what would be tied, what has two candidates, what has none, and lecturer employees with no profile
 *   node tools/link-lecturers-to-staff.cjs --apply    # ties the sure ones (each profile still untied when it is written)
 *
 * Reads the .env beside it (DB_*); DEFAULT_TENANT_ID picks the tenant.
 */

const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');
const { nameKey } = require(path.join(API_ROOT, 'lib', 'warehouseSheet.js'));

const APPLY = process.argv.includes('--apply');
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const LECTURER_JOBS = new Set(['instructor', 'trainer', 'consultant', 'expert']);

/** profiles, staff → { sure: [{profile, staff}], twins: [{profile, candidates}], none: [profile], withoutProfile: [staff] }. Pure, for the test. */
function plan(profiles, staff) {
  const byKey = new Map();
  for (const member of staff) {
    const key = nameKey(member.name);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(member);
  }
  const tied = new Set(profiles.map(profile => profile.staff_id).filter(Boolean));
  const out = { sure: [], twins: [], none: [], withoutProfile: [] };
  for (const profile of profiles.filter(row => !row.staff_id)) {
    const all = (byKey.get(nameKey(profile.name)) || []).filter(member => !tied.has(member.id));
    const lecturers = all.filter(member => LECTURER_JOBS.has(String(member.role || '').toLowerCase()));
    const candidates = lecturers.length ? lecturers : all;
    if (candidates.length === 1) { out.sure.push({ profile, staff: candidates[0] }); tied.add(candidates[0].id); }
    else if (candidates.length > 1) out.twins.push({ profile, candidates });
    else out.none.push(profile);
  }
  out.withoutProfile = staff.filter(member => LECTURER_JOBS.has(String(member.role || '').toLowerCase()) && member.is_active && !tied.has(member.id));
  return out;
}

async function main() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, charset: 'utf8mb4',
  });
  try {
    const [profiles] = await db.query('SELECT id, name, staff_id, is_active FROM therapists WHERE tenant_id=?', [TENANT]);
    const [staff] = await db.query('SELECT id, name, role, is_active FROM staff WHERE tenant_id=? AND deleted_at IS NULL', [TENANT]);
    const result = plan(profiles, staff);
    console.log(`profiles ${profiles.length} · already tied ${profiles.filter(row => row.staff_id).length}`);
    console.log(`\nto tie (${result.sure.length}):`);
    for (const { profile, staff: member } of result.sure) console.log(`  ${profile.name}  →  ${member.name} (${member.role}, ${member.id})`);
    console.log(`\ntwo or more employees of that name — tie by hand from «المحاضرون والخبراء» (${result.twins.length}):`);
    for (const { profile, candidates } of result.twins) console.log(`  ${profile.name}: ${candidates.map(member => `${member.name} (${member.role})`).join(' / ')}`);
    console.log(`\nno employee of that name — make the account from the profile («حساب المحاضر») (${result.none.length}):`);
    for (const profile of result.none) console.log(`  ${profile.name}${profile.is_active ? '' : ' (موقوف)'}`);
    console.log(`\nlecturer employees with no profile (${result.withoutProfile.length}):`);
    for (const member of result.withoutProfile) console.log(`  ${member.name} (${member.role})`);
    if (!APPLY) { console.log('\ndry run: nothing written. Add --apply to tie the ones under «to tie».'); return; }
    let written = 0;
    for (const { profile, staff: member } of result.sure) {
      const [res] = await db.query('UPDATE therapists SET staff_id=? WHERE id=? AND tenant_id=? AND staff_id IS NULL', [member.id, profile.id, TENANT]);
      written += res.affectedRows;
    }
    console.log(`\ntied ${written}`);
  } finally {
    await db.end();
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exit(1); });
module.exports = { plan };
