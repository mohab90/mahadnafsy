#!/usr/bin/env node
'use strict';

/**
 * «ليه السيستم مش بيحسب فلوس المحاضرين من خلال محاضراتهم؟» — the Dokki / Tagamoa weeks marked held that have no instructor fee.
 *
 * A held week records a fee only if, at that moment, the round's instructor has a staff account and a rate that pays by the lecture or the hour. Weeks marked before the rate
 * existed (or before its second approver approved it) recorded nothing. This lists them, with what each would earn by the CURRENT rate, and — with --apply — records them through
 * the same function the screen uses (lib/instructorPay.js recordDeliveredLecture): one 'pending' fee per lecture for the accounts team to approve, never twice.
 *
 *   node tools/backfill-instructor-fees.cjs                        # the report; nothing is written
 *   node tools/backfill-instructor-fees.cjs --branch=DAQQI        # one branch
 *   node tools/backfill-instructor-fees.cjs --apply                # record them (a JSON backup of the plan and a rollback .sql are written first)
 *
 * Weeks whose instructor still has no rate (or no staff account, or is paid by revenue share) are listed with the reason and are NOT recorded — fix the rate first, then run again.
 * Reads the .env beside it. Run it on the server, by the owner: it writes to the production database.
 */

const fs = require('fs');
const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');
const { backfillHeldWeeks } = require(path.join(API_ROOT, 'lib', 'instructorFeeBackfill.js'));

const APPLY = process.argv.includes('--apply');
const BRANCH = ((process.argv.find(arg => arg.startsWith('--branch=')) || '').slice('--branch='.length) || '').toUpperCase() || null;
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  try {
    const plan = await backfillHeldWeeks(db, { tenantId: TENANT, branch: BRANCH, apply: false });
    console.log(`${plan.candidates.length} held week(s) would be recorded; ${plan.skipped.length} cannot be (reason below).`);
    for (const entry of plan.candidates) console.log(`  + round ${entry.roundCode} week ${entry.week} ${entry.instructor}: ${entry.fee} ${entry.currency}`);
    for (const entry of plan.skipped) console.log(`  - round ${entry.roundCode} week ${entry.week} ${entry.instructor}: ${entry.reason}`);
    if (!APPLY) { console.log('Dry run: nothing was written. Add --apply to record them.'); return; }
    if (!plan.candidates.length) { console.log('Nothing to record.'); return; }
    const backup = path.join(process.cwd(), `instructor-fees-backfill-${stamp}.json`);
    const rollback = path.join(process.cwd(), `instructor-fees-backfill-${stamp}-rollback.sql`);
    fs.writeFileSync(backup, JSON.stringify({ tenant: TENANT, branch: BRANCH, planned: plan.candidates }, null, 2));
    const keys = plan.candidates.map(entry => db.escape(entry.sourceKey)).join(', ');
    fs.writeFileSync(rollback, `-- removes exactly the fees this run records (still pending ones only)\nDELETE FROM instructor_fees WHERE tenant_id = ${db.escape(TENANT)} AND status = 'pending' AND source_key IN (${keys});\n`);
    console.log(`Backup: ${backup}\nRollback: ${rollback}`);
    await db.beginTransaction();
    const done = await backfillHeldWeeks(db, { tenantId: TENANT, branch: BRANCH, apply: true });
    await db.commit();
    console.log(`Recorded ${done.recorded} fee(s), 'pending' for approval.`);
  } catch (error) {
    await db.rollback().catch(() => {});
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
