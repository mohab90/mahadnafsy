#!/usr/bin/env node
'use strict';
/**
 * Candidates left behind by a deleted job application (17 Dec 2026 live test): every website application makes its candidate (job_applicants,
 * stage «applied») the moment it arrives, and deleting the application used to keep the candidate, turned into source=manual, on no screen
 * and with no delete. A deletion now takes such a candidate too (lib/recruitmentLink.js removeOrUnlinkApplicant); this lists the ones from
 * before, the same rows the interviews screen shows under «لسه متقدّم — من غير طلب».
 *
 *   node tools/unheld-job-applicants.cjs                          report: every candidate at «applied» that no application holds
 *   node tools/unheld-job-applicants.cjs --apply --id=a-1,a-2      delete exactly these, after a backup file
 *
 * A candidate added by hand at «applied» looks the same (no application ever held it), so nothing is deleted without its id. Each delete is
 * checked again in its own statement: a candidate moved on, hired or tied to an application since the report is left alone.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../lib/db');
const { UNHELD_APPLIED_SQL } = require('../lib/recruitmentLink');

const COLUMNS = 'a.id, a.job_id, a.name, a.phone, a.email, a.specialty, a.applicant_type, a.branch, a.source, a.source_id, a.stage, a.created_at, a.updated_at, a.updated_by';

async function plan(db, tenantId, ids = null) {
  const [rows] = await db.query(
    `SELECT ${COLUMNS} FROM job_applicants a WHERE a.tenant_id=? AND ${UNHELD_APPLIED_SQL}
      ${ids ? `AND a.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY a.created_at`, [tenantId, ...(ids || [])]);
  return rows;
}

async function apply(tenantId, ids, { backupDir = process.cwd(), log = console.log } = {}) {
  const rows = await plan(pool, tenantId, ids);
  if (!rows.length) return [];
  const file = path.join(backupDir, `unheld-job-applicants-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const [full] = await pool.query(`SELECT * FROM job_applicants WHERE tenant_id=? AND id IN (${rows.map(() => '?').join(',')})`, [tenantId, ...rows.map(row => row.id)]);
  fs.writeFileSync(file, JSON.stringify({ tenantId, applicants: full }, null, 2));
  log(`backup: ${file}`);
  const done = [];
  for (const row of rows) {
    try {
      const [deleted] = await pool.query(`DELETE a FROM job_applicants a WHERE a.id=? AND a.tenant_id=? AND ${UNHELD_APPLIED_SQL}`, [row.id, tenantId]);
      if (deleted.affectedRows) { done.push(row.id); log(`${row.id}: deleted (${row.name})`); } else log(`${row.id}: changed since the report, left`);
    } catch (error) { log(`${row.id}: FAILED ${error.message}`); }
  }
  return done;
}

module.exports = { plan, apply };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const ids = arg('id').split(',').map(value => value.trim()).filter(Boolean);
  const writing = process.argv.includes('--apply');
  (async () => {
    if (writing && !ids.length) throw new Error('--apply needs --id=...');
    if (writing) { console.log(`deleted ${(await apply(tenantId, ids)).length} of ${ids.length}`); return; }
    const rows = await plan(pool, tenantId, ids.length ? ids : null);
    for (const row of rows) {
      console.log(`${row.id}\t${row.name}\t${row.phone || '—'}\t${row.applicant_type || '—'}\t${row.source || '—'}\t${new Date(row.created_at).toISOString().slice(0, 10)}`);
    }
    console.log(`${rows.length} candidate(s) at «applied» with no application. Dry run: --apply --id=... deletes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
