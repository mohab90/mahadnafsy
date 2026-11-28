'use strict';

// What the two grant tools (grant-nashwa-dokki-rights.cjs, grant-walid-full-rights.cjs) share: the connection, the staff lookup, the one rule that nothing is written without
// --apply, and the backup written first. Nothing here changes a row by itself.

const fs = require('fs');
const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');

const APPLY = process.argv.includes('--apply');
const argument = name => (process.argv.find(item => item.startsWith(`--${name}=`)) || '').slice(name.length + 3) || null;
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';

async function connect() {
  return mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
}

/**
 * The one active member of staff the tool is about: --staff=<id | e-mail | part of the name>, else the first of `names` (Latin or Arabic) found. Several matches stop the tool
 * and are listed, so a wrong person is never changed.
 */
async function findStaff(db, { names, role = null }) {
  const wanted = argument('staff');
  const terms = wanted ? [wanted] : names;
  const byRole = role && !wanted;
  const [rows] = await db.query(
    `SELECT id, name, email, role, data_scope, permissions_json FROM staff
      WHERE tenant_id=? AND deleted_at IS NULL AND is_active=1
        AND (${terms.map(() => '(id=? OR LOWER(email)=LOWER(?) OR name LIKE ? OR email LIKE ?)').join(' OR ')})${byRole ? ' AND UPPER(role)=?' : ''}`,
    [TENANT, ...terms.flatMap(term => [term, term, `%${term}%`, `%${term}%`]), ...(byRole ? [role] : [])]);
  if (rows.length !== 1) {
    console.log(rows.length ? 'more than one account matches — run again with --staff=<id>:' : 'no active account matches — run again with --staff=<id or e-mail>.');
    for (const row of rows) console.log(`  ${row.id}  ${row.name}  ${row.email}  ${row.role}`);
    return null;
  }
  return rows[0];
}

/** The old values, written beside where the tool is run, before anything changes. Returns the file's path. */
function writeBackup(tag, row) {
  const file = path.join(process.cwd(), `${tag}-backup-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ id: row.id, role: row.role, data_scope: row.data_scope, permissions_json: row.permissions_json }, null, 1));
  return file;
}

module.exports = { API_ROOT, APPLY, TENANT, argument, connect, findStaff, writeBackup };
