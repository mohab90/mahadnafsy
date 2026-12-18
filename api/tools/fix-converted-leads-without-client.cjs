#!/usr/bin/env node
'use strict';
/**
 * Leads at «converted» with no live client (the reconcile check converted_leads_without_subscriber).
 *
 *   node tools/fix-converted-leads-without-client.cjs                        report: every lead and what would be done (link / reopen / skip)
 *   node tools/fix-converted-leads-without-client.cjs --apply --id=lead-1,... repair exactly these, after a backup file
 *
 * The logic is lib/convertedLeadsWithoutClient.js, which the admin screen («المالية ← المطابقة») runs too.
 */
require('dotenv').config();
const path = require('path');
const { pool } = require('../lib/db');
const shared = require('../lib/convertedLeadsWithoutClient');

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const ids = arg('id').split(',').map(value => value.trim()).filter(Boolean);
  const writing = process.argv.includes('--apply');
  (async () => {
    if (writing && !ids.length) throw new Error('--apply needs --id=...');
    if (writing) {
      const result = await shared.apply(pool, tenantId, ids, { backupDir: path.resolve(process.cwd()), log: console.log });
      console.log(`repaired ${result.done.length} of ${ids.length}`);
      return;
    }
    const rows = await shared.plan(pool, tenantId, ids.length ? ids : null);
    for (const row of shared.describe(rows)) {
      console.log(`${row.leadId}\t${row.name || ''}\t${row.action.toUpperCase()}\t${row.clientName || row.toStatus || row.reason || ''}`);
    }
    console.log(`${rows.length} lead(s). Dry run: --apply --id=... writes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}

module.exports = shared;
