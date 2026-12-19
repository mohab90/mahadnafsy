#!/usr/bin/env node
'use strict';

/**
 * The test accounts left in the system, and the Tagamoa accounts while that branch is stopped (2 Dec 2026 live test). Owner-run, report first.
 *
 *   - a test account («Meta Reviewer TEST (حذف بعد المراجعة)», «اختبار QA - محاضر - يحذف», «QA دور …») is marked a test account (staff.is_test,
 *     migration 465 — routing, the executor lists and the staff reports leave it out) and switched off;
 *   - an active Tagamoa manager or receptionist is switched off (the branch is stopped), not marked a test account;
 *   - what they hold goes to the employee named by --to: the clients they own (sales or customer service), the open leads they are on, their open tickets.
 *     A converted lead keeps its seller — whoever sold it sold it.
 *
 *   node tools/test-accounts.cjs                              # the report: who, and what each holds. Writes nothing.
 *   node tools/test-accounts.cjs --to <staff id> --apply      # do it; a JSON backup of every old value is written first
 *   node tools/test-accounts.cjs --undo <backup.json>         # put it all back
 *   --also <staff id,staff id>   more accounts to treat as test accounts      --keep <staff id,…>   leave these out
 *
 * Reads the .env beside it (the server's own, when run on the server). Never run on production without the owner.
 */

const fs = require('fs');
const path = require('path');

// «تحصيل جديد» is not here: it held the new clients for the collection manager, and tools/new-clients-wait.cjs empties it (3 Dec 2026).
const TEST_NAMES = ['Meta Reviewer TEST (حذف بعد المراجعة)', 'اختبار QA - محاضر - يحذف'];
// «موظف تجريبي QA …», «QA TEST STAFF …» and «QA-<role>-<date>» are the rows a test round leaves (report 32a4b5df, 10 Dec 2026: six of the first two kinds were found active on the live site).
// 17 Dec 2026 live test: «QA-تحصيل-20261210», «Meta Reviewer TEST» and «Refund Smoke Collection» still sat in the collection team's table and pickers.
const TEST_NAME_PREFIXES = ['QA دور', 'موظف تجريبي', 'QA TEST STAFF', 'QA-', 'Meta Reviewer TEST', 'Refund Smoke'];
const TEST_EMAILS = ['mmm@mahad.com'];
const STOPPED_ROLES = ['tagamoa_manager', 'reception_tagamoa'];

/** The accounts and what each holds: { accounts: [{ id, name, role, why, clients, leads, tickets }] }. Writes nothing. */
async function planTestAccounts(db, tenantId, { also = [], keep = [] } = {}) {
  const [staff] = await db.query(
    `SELECT id, name, email, role, is_active, is_test FROM staff
      WHERE tenant_id=? AND deleted_at IS NULL
        AND (name IN (?) OR ${TEST_NAME_PREFIXES.map(() => 'name LIKE ?').join(' OR ')} OR LOWER(email) IN (?) OR id IN (?)
             OR (LOWER(role) IN (?) AND is_active=1))`,
    [tenantId, TEST_NAMES, ...TEST_NAME_PREFIXES.map(prefix => `${prefix}%`), TEST_EMAILS, also.length ? also : [''], STOPPED_ROLES]);
  const accounts = [];
  for (const row of staff.filter(person => !keep.includes(person.id))) {
    const isTest = TEST_NAMES.includes(row.name) || TEST_NAME_PREFIXES.some(prefix => String(row.name || '').startsWith(prefix))
      || TEST_EMAILS.includes(String(row.email || '').toLowerCase()) || also.includes(row.id);
    const [[held]] = await db.query(
      `SELECT (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id=? OR assigned_cs_id=?)) AS clients,
              (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND status<>'converted' AND (assigned_sales_id=? OR assigned_cs_id=?)) AS leads,
              (SELECT COUNT(*) FROM support_tickets WHERE tenant_id=? AND deleted_at IS NULL AND status IN ('open','in_progress') AND assigned_to=?) AS tickets`,
      [tenantId, row.id, row.id, tenantId, row.id, row.id, tenantId, row.id]);
    accounts.push({
      id: row.id, name: row.name, role: row.role, wasActive: Number(row.is_active) === 1, wasTest: Number(row.is_test) === 1,
      why: isTest ? 'test' : 'tagamoa-stopped',
      clients: Number(held.clients) || 0, leads: Number(held.leads) || 0, tickets: Number(held.tickets) || 0,
    });
  }
  return { accounts };
}

/** Marks, switches off and re-homes; returns the backup (every old value) — written by the caller BEFORE this runs. */
async function backupOf(db, tenantId, accounts) {
  const ids = accounts.map(account => account.id);
  if (!ids.length) return { staff: [], subscribers: [], leads: [], tickets: [] };
  const [staff] = await db.query('SELECT id, is_active, is_test FROM staff WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
  const [subscribers] = await db.query(
    `SELECT id, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id IN (?) OR assigned_cs_id IN (?))`, [tenantId, ids, ids]);
  const [leads] = await db.query(
    `SELECT id, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name FROM leads
      WHERE tenant_id=? AND deleted_at IS NULL AND status<>'converted' AND (assigned_sales_id IN (?) OR assigned_cs_id IN (?))`, [tenantId, ids, ids]);
  const [tickets] = await db.query(
    "SELECT id, assigned_to FROM support_tickets WHERE tenant_id=? AND deleted_at IS NULL AND status IN ('open','in_progress') AND assigned_to IN (?)", [tenantId, ids]);
  return { staff, subscribers, leads, tickets };
}

async function applyTestAccounts(db, tenantId, accounts, { to }) {
  const ids = accounts.map(account => account.id);
  if (!ids.length) return { staff: 0, subscribers: 0, leads: 0, tickets: 0 };
  const needsHome = accounts.some(account => account.clients || account.leads || account.tickets);
  const [[target]] = to ? await db.query('SELECT id, name FROM staff WHERE tenant_id=? AND id=? AND is_active=1 AND is_test=0 AND deleted_at IS NULL', [tenantId, to]) : [[null]];
  if (needsHome && !target) throw new Error('--to must name an active employee who is not a test account: there are clients, leads or tickets to move');
  if (target && ids.includes(target.id)) throw new Error('--to is one of the accounts being switched off');
  const tests = accounts.filter(account => account.why === 'test').map(account => account.id);
  const [staff] = await db.query(`UPDATE staff SET is_active=0${tests.length ? ', is_test=IF(id IN (?), 1, is_test)' : ''} WHERE tenant_id=? AND id IN (?)`,
    tests.length ? [tests, tenantId, ids] : [tenantId, ids]);
  const done = { staff: staff.affectedRows, subscribers: 0, leads: 0, tickets: 0 };
  if (!target) return done;
  for (const [table, key, extra] of [['subscribers', 'subscribers', ''], ['leads', 'leads', " AND status<>'converted'"]]) {
    const [sales] = await db.query(`UPDATE ${table} SET assigned_sales_id=?, assigned_sales_name=? WHERE tenant_id=? AND deleted_at IS NULL${extra} AND assigned_sales_id IN (?)`,
      [target.id, target.name, tenantId, ids]);
    const [cs] = await db.query(`UPDATE ${table} SET assigned_cs_id=?, assigned_cs_name=? WHERE tenant_id=? AND deleted_at IS NULL${extra} AND assigned_cs_id IN (?)`,
      [target.id, target.name, tenantId, ids]);
    done[key] = sales.affectedRows + cs.affectedRows;
  }
  const [tickets] = await db.query(
    "UPDATE support_tickets SET assigned_to=? WHERE tenant_id=? AND deleted_at IS NULL AND status IN ('open','in_progress') AND assigned_to IN (?)", [target.id, tenantId, ids]);
  done.tickets = tickets.affectedRows;
  return done;
}

async function undoTestAccounts(db, tenantId, backup) {
  for (const row of backup.staff) await db.query('UPDATE staff SET is_active=?, is_test=? WHERE tenant_id=? AND id=?', [row.is_active, row.is_test, tenantId, row.id]);
  for (const table of ['subscribers', 'leads']) {
    for (const row of backup[table]) {
      await db.query(`UPDATE ${table} SET assigned_sales_id=?, assigned_sales_name=?, assigned_cs_id=?, assigned_cs_name=? WHERE tenant_id=? AND id=?`,
        [row.assigned_sales_id, row.assigned_sales_name, row.assigned_cs_id, row.assigned_cs_name, tenantId, row.id]);
    }
  }
  for (const row of backup.tickets) await db.query('UPDATE support_tickets SET assigned_to=? WHERE tenant_id=? AND id=?', [row.assigned_to, tenantId, row.id]);
}

module.exports = { TEST_NAME_PREFIXES, planTestAccounts, backupOf, applyTestAccounts, undoTestAccounts };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const mysql = require('mysql2/promise');
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const arg = name => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
  const listArg = name => String(arg(name) || '').split(',').map(item => item.trim()).filter(Boolean);
  (async () => {
    const db = await mysql.createConnection({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
      password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
    });
    try {
      if (arg('--undo')) {
        await undoTestAccounts(db, TENANT, JSON.parse(fs.readFileSync(arg('--undo'), 'utf8')));
        console.log('put back.');
        return;
      }
      const { accounts } = await planTestAccounts(db, TENANT, { also: listArg('--also'), keep: listArg('--keep') });
      for (const account of accounts) {
        console.log(`${account.why === 'test' ? 'test account   ' : 'Tagamoa stopped'}  ${String(account.name).padEnd(40)} ${account.id}  role ${account.role}  active ${account.wasActive ? 'yes' : 'no'}  clients ${account.clients}  open leads ${account.leads}  open tickets ${account.tickets}`);
      }
      if (!process.argv.includes('--apply')) { console.log(`\n${accounts.length} accounts — report only, nothing was written. Add --to <staff id> --apply to do it.`); return; }
      const backup = await backupOf(db, TENANT, accounts);
      const file = path.join(process.cwd(), `test-accounts-backup-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup));
      await db.beginTransaction();
      try {
        const done = await applyTestAccounts(db, TENANT, accounts, { to: arg('--to') });
        await db.commit();
        console.log(`done: ${JSON.stringify(done)}. backup: ${file}   (undo: node tools/test-accounts.cjs --undo ${file})`);
      } catch (error) { await db.rollback(); throw error; }
    } finally {
      await db.end();
    }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
