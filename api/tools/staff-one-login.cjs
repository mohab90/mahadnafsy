#!/usr/bin/env node
'use strict';
// «كل موظف بحساب واحد» (7 Dec 2026 report, HR). A staff member reaches the dashboard through the login whose email is on their staff row (middleware/auth.js
// findActiveStaff). On 9 Dec 2026 the live data had eight switched-on logins of role 'staff' whose email is on no staff row — a second login of someone who has
// one, or of someone who left — and staff people with another login under their phone or name.
//
// The report lists both. --apply switches off only the first kind, and of it only the logins not used in the last 30 days: a login someone still signs in with is
// left on and named, for the owner to decide. Nothing is deleted; is_active goes back to 1 from the saved file.
//
// Run on the server:  node api/tools/staff-one-login.cjs [tenant-id]           (report, writes nothing)
//                     node api/tools/staff-one-login.cjs [tenant-id] --apply   (saves the logins' state to a JSON file first, then switches the idle ones off)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');

const args = process.argv.slice(2);
const TENANT = args.find(a => !a.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const BACKUP_DIR = fs.existsSync('/var/backups/mahad-tools') ? '/var/backups/mahad-tools' : process.cwd();
const digits = "RIGHT(REGEXP_REPLACE(COALESCE(%s,''),'[^0-9]',''),10)";

async function findings(db) {
  // Logins of role 'staff' whose email is on no staff row: they open no dashboard; who they look like, by phone or name.
  const [orphans] = await db.query(
    `SELECT u.id, u.email, u.name, u.phone, u.is_active, u.last_login, u.last_login >= NOW() - INTERVAL 30 DAY AS recent,
            (SELECT GROUP_CONCAT(st.name SEPARATOR ' / ') FROM staff st WHERE st.tenant_id=u.tenant_id AND st.deleted_at IS NULL AND (
               (u.phone <> '' AND ${digits.replace('%s', 'st.phone')} = ${digits.replace('%s', 'u.phone')})
               OR LOWER(TRIM(st.name)) = LOWER(TRIM(u.name)))) AS looks_like
       FROM users u
      WHERE u.tenant_id=? AND u.role='staff' AND u.is_active=1
        AND NOT EXISTS (SELECT 1 FROM staff st WHERE st.tenant_id=u.tenant_id AND st.deleted_at IS NULL AND LOWER(TRIM(st.email))=LOWER(TRIM(u.email)))
      ORDER BY u.last_login DESC`, [TENANT]);
  // Staff members with another switched-on login under their phone (other than the one of their email).
  const [twice] = await db.query(
    `SELECT st.name, st.email AS staff_email, GROUP_CONCAT(CONCAT(u.email, ' (', u.role, ')') SEPARATOR ', ') AS other_logins
       FROM staff st JOIN users u ON u.tenant_id=st.tenant_id AND u.is_active=1 AND u.phone <> ''
        AND ${digits.replace('%s', 'u.phone')} = ${digits.replace('%s', 'st.phone')} AND LOWER(TRIM(u.email)) <> LOWER(TRIM(COALESCE(st.email,'')))
      WHERE st.tenant_id=? AND st.deleted_at IS NULL AND st.is_active=1 AND st.phone <> ''
      GROUP BY st.id`, [TENANT]);
  return { orphans, twice };
}

(async () => {
  const { orphans, twice } = await findings(pool);
  console.log(`Switched-on staff logins that open no dashboard: ${orphans.length}`);
  for (const row of orphans) console.log(`  ${row.email} — ${row.name || ''} — last sign-in ${row.last_login ? new Date(row.last_login).toISOString().slice(0, 10) : 'never'}${row.looks_like ? ` — looks like ${row.looks_like}` : ''}${Number(row.recent) ? '  (used in the last 30 days: left on)' : ''}`);
  console.log(`\nStaff with another login under their phone: ${twice.length}`);
  for (const row of twice) console.log(`  ${row.name} <${row.staff_email}>: ${row.other_logins}`);
  const idle = orphans.filter(row => !Number(row.recent));
  if (!APPLY) { console.log(`\nReport only: nothing written. --apply switches off the ${idle.length} idle ones.`); return; }
  if (!idle.length) { console.log('\nNothing idle to switch off.'); return; }
  const file = path.join(BACKUP_DIR, `staff-one-login-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ tenant: TENANT, switchedOff: idle.map(row => ({ id: row.id, email: row.email, is_active: row.is_active })) }, null, 1));
  console.log(`\nSaved to ${file}`);
  const [done] = await pool.query("UPDATE users SET is_active=0, session_version=session_version+1 WHERE tenant_id=? AND role='staff' AND id IN (?)", [TENANT, idle.map(row => row.id)]);
  console.log(`Switched off ${done.affectedRows} logins.`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
