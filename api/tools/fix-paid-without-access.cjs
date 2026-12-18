#!/usr/bin/env node
'use strict';
/**
 * Clients who paid for a course or a track and can open nothing (the reconcile check paid_course_no_access_at_all, and the tracks it does not count).
 *
 *   node tools/fix-paid-without-access.cjs                         report: every payment, its state and what would be done
 *   node tools/fix-paid-without-access.cjs --apply --id=pay-1,pay-2 open exactly these, after a backup file
 *
 * The logic is lib/paidWithoutAccess.js, which the admin screen («المالية ← المطابقة») runs too: what it opens, what it leaves with a reason, and why a
 * second run changes nothing.
 */
require('dotenv').config();
const { pool } = require('../lib/db');
const shared = require('../lib/paidWithoutAccess');

const plan = (db, tenantId, ids = null) => shared.plan(db, tenantId, ids);
/** The payments opened, as before: the backup goes to the working folder. */
async function apply(tenantId, ids, { backupDir = process.cwd(), log = console.log } = {}) {
  const planned = (await shared.plan(pool, tenantId, ids)).filter(row => row.action === 'grant');
  if (!planned.length) return [];
  return (await shared.apply(pool, tenantId, ids, { backupDir, log })).done;
}

module.exports = { plan, apply };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const ids = arg('id').split(',').map(value => value.trim()).filter(Boolean);
  const writing = process.argv.includes('--apply');
  (async () => {
    if (writing && !ids.length) throw new Error('--apply needs --id=...');
    if (writing) { console.log(`opened ${(await apply(tenantId, ids)).length} of ${ids.length}`); return; }
    const rows = await plan(pool, tenantId, ids.length ? ids : null);
    for (const row of rows) {
      console.log(`${row.pay.id}\t${row.pay.bundle_id ? `bundle:${row.pay.bundle_id}` : row.pay.course_id}\t${row.pay.amount} ${row.pay.currency}\t`
        + (row.action === 'grant' ? `GRANT ${row.access}${row.paidRatio ? ` ${Math.round(row.paidRatio * 100)}%` : ''} (${row.courses.length})` : `SKIP ${row.reason}`));
    }
    console.log(`${rows.length} payment(s), ${rows.filter(row => row.action === 'grant').length} to open. Dry run: --apply --id=... writes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
