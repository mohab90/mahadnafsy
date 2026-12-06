#!/usr/bin/env node
'use strict';

/**
 * Closes one employee's account the way «إيقاف الحساب» in the staff screen does (routes/misc/admincfg.js toggle-active), for an account the owner asked to
 * close from outside the screen (6 Dec 2026: «اقفل حسابها»): the staff row and its sign-in become inactive, the sign-in's sessions end, and the open leads and
 * active clients go to «داتا متابعة» with the leaver's mark, open tasks to the colleagues of the role (lib/followUpPool.js handBackWork). One transaction.
 *
 *   node tools/close-staff-account.cjs --name=منه                  # dry run: lists the matching active accounts and what each holds; nothing is written
 *   node tools/close-staff-account.cjs --id=<staff id>              # dry run for that one account
 *   node tools/close-staff-account.cjs --id=<staff id> --apply      # closes it
 *
 * Reads the .env beside it (DB_*); DEFAULT_TENANT_ID picks the tenant.
 */

const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');
const { handBackWork } = require(path.join(API_ROOT, 'lib', 'followUpPool.js'));

const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
const APPLY = process.argv.includes('--apply');
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const ID = arg('id');
const NAME = arg('name');

async function main() {
  if (!ID && !NAME) throw new Error('give --id=<staff id> or --name=<part of the name>');
  if (APPLY && !ID) throw new Error('--apply needs --id: the account is named by its id, never by a name that could match two');
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, charset: 'utf8mb4',
  });
  try {
    const [accounts] = ID
      ? await db.query('SELECT id, name, role, branch_id, is_active, email FROM staff WHERE tenant_id=? AND id=?', [TENANT, ID])
      : await db.query('SELECT id, name, role, branch_id, is_active, email FROM staff WHERE tenant_id=? AND name LIKE ? AND deleted_at IS NULL', [TENANT, `%${NAME}%`]);
    if (!accounts.length) { console.log('no account matches'); return; }
    for (const staff of accounts) {
      const [[held]] = await db.query(
        `SELECT (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id=? OR assigned_cs_id=?)) AS leads,
                (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND is_active=1 AND (assigned_sales_id=? OR assigned_cs_id=?)) AS clients`,
        [TENANT, staff.id, staff.id, TENANT, staff.id, staff.id]);
      console.log(`${staff.id}  ${staff.name}  ${staff.role}  active=${staff.is_active}  leads on the name=${held.leads} (open ones move)  active clients=${held.clients}`);
    }
    if (!APPLY) { console.log('\ndry run: nothing written. Add --id=<id> --apply to close one.'); return; }

    const [staff] = accounts;
    if (!staff.is_active) { console.log('already closed: nothing to do'); return; }
    await db.beginTransaction();
    try {
      await db.query('SELECT id FROM staff WHERE id=? AND tenant_id=? FOR UPDATE', [staff.id, TENANT]);
      await db.query('UPDATE staff SET is_active=0 WHERE id=? AND tenant_id=?', [staff.id, TENANT]);
      await db.query('UPDATE users SET is_active=0, session_version=session_version+1 WHERE tenant_id=? AND email=?', [TENANT, staff.email]);
      const handedBack = await handBackWork(db, { tenantId: TENANT, staff, actor: 'الإدارة (بطلب المالك)' });
      await db.commit();
      console.log(`closed ${staff.name}: ${JSON.stringify(handedBack)}`);
    } catch (error) {
      await db.rollback().catch(() => {});
      throw error;
    }
  } finally {
    await db.end();
  }
}

main().catch(error => { console.error(error.message); process.exit(1); });
