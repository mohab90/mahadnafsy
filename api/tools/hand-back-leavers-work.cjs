#!/usr/bin/env node
'use strict';
// Leads and clients still on the name of someone who left before «داتا متابعة» existed (15 Nov 2026). Leaving now hands everything back
// (lib/followUpPool.js handBackWork, from the offboarding and from deactivating an account), but the accounts closed earlier kept theirs:
// on 9 Dec 2026 228 open leads sat on five deleted sales accounts and 70 clients on three closed ones, followed by nobody.
//
// This hands each such account's open work back through the same handBackWork: the leads and clients go to «داتا متابعة» for the sales
// manager to distribute, their open tasks to the colleagues left, every move in the lead's timeline and the activity log.
//
// Run on the server:  node api/tools/hand-back-leavers-work.cjs [tenant-id]           (dry run: who and how many, writes nothing)
//                     node api/tools/hand-back-leavers-work.cjs [tenant-id] --apply   (saves the rows' current owners to a JSON file first, then moves them)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { TERMINAL_LIST } = require('../lib/leadStatuses');
const { handBackWork } = require('../lib/followUpPool');

const args = process.argv.slice(2);
const TENANT = args.find(a => !a.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
// Out of the release folder, which every deploy replaces.
const BACKUP_DIR = fs.existsSync('/var/backups/mahad-tools') ? '/var/backups/mahad-tools' : process.cwd();

async function leavers(db) {
  const [rows] = await db.query(
    `SELECT s.id, s.name, s.role, s.branch_id,
            (SELECT COUNT(*) FROM leads l WHERE l.tenant_id=s.tenant_id AND l.deleted_at IS NULL AND l.status NOT IN (?) AND (l.assigned_sales_id=s.id OR l.assigned_cs_id=s.id)) AS leads,
            (SELECT COUNT(*) FROM subscribers c WHERE c.tenant_id=s.tenant_id AND c.deleted_at IS NULL AND (c.assigned_sales_id=s.id OR c.assigned_cs_id=s.id)) AS clients,
            (SELECT COUNT(*) FROM tasks t WHERE t.tenant_id=s.tenant_id AND t.assigned_to=s.id AND t.status IN ('todo','in_progress')) AS tasks
       FROM staff s
      WHERE s.tenant_id=? AND (s.is_active=0 OR s.deleted_at IS NOT NULL)
     HAVING leads > 0 OR clients > 0 OR tasks > 0
      ORDER BY leads DESC, clients DESC`, [TERMINAL_LIST, TENANT]);
  return rows.map(row => ({ ...row, leads: Number(row.leads), clients: Number(row.clients), tasks: Number(row.tasks) }));
}

(async () => {
  const found = await leavers(pool);
  for (const row of found) console.log(`${row.name} (${row.role}): ${row.leads} leads, ${row.clients} clients, ${row.tasks} tasks`);
  console.log(`\n${found.length} closed accounts still hold work.`);
  if (!APPLY || !found.length) { if (!APPLY) console.log('Dry run: nothing written. Add --apply to hand it back.'); return; }

  const ids = found.map(row => row.id);
  const [leadOwners] = await pool.query(
    `SELECT id, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name, followup_pool_at, followup_pool_from FROM leads
      WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id IN (?) OR assigned_cs_id IN (?))`, [TENANT, ids, ids]);
  const [clientOwners] = await pool.query(
    `SELECT id, assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name, followup_pool_at, followup_pool_from FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NULL AND (assigned_sales_id IN (?) OR assigned_cs_id IN (?))`, [TENANT, ids, ids]);
  const [taskOwners] = await pool.query(`SELECT id, assigned_to, assigned_name FROM tasks WHERE tenant_id=? AND assigned_to IN (?)`, [TENANT, ids]);
  const file = path.join(BACKUP_DIR, `hand-back-leavers-work-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ leavers: found, leads: leadOwners, clients: clientOwners, tasks: taskOwners }, null, 1));
  console.log(`\nCurrent owners saved to ${file}`);

  for (const leaver of found) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const moved = await handBackWork(conn, { tenantId: TENANT, staff: leaver, actor: 'أداة تسليم شغل الموظفين القدام' });
      await conn.commit();
      console.log(`${leaver.name}: ${moved.leads} leads and ${moved.clients} clients to «داتا متابعة», ${moved.tasks} tasks to colleagues`);
    } catch (error) {
      await conn.rollback().catch(() => {});
      console.error(`${leaver.name}: not moved — ${error.message}`);
      process.exitCode = 1;
    } finally {
      conn.release();
    }
  }
  console.log(`\n${(await leavers(pool)).length} closed accounts still hold work.`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
