#!/usr/bin/env node
'use strict';

/**
 * Works out every client's list facts again (client_list_facts, lib/clientListFacts.js) — what «عملاء الأونلاين» and «عملاء الدقي»
 * read. The lists keep them fresh on their own (each client's signature is compared on use); run this after the table is made
 * (migration 427), so the first list does not build it, or to start clean.
 *
 *   node tools/rebuild-client-list-facts.cjs              # dry run: how many clients would be worked out (nothing written)
 *   node tools/rebuild-client-list-facts.cjs --apply      # work out the clients whose signature moved, and the new ones
 *   node tools/rebuild-client-list-facts.cjs --apply --all   # every client
 *   node tools/rebuild-client-list-facts.cjs --tenant=<id>
 *
 * Writes only client_list_facts, 500 clients per statement (no long lock on any table; the clients' own tables are only read).
 * Safe to run again: a second run finds nothing to do. ~30 s for 30,000 clients on the lab. Reads the .env beside it.
 */

const path = require('path');
const API_ROOT = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });

const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.split('=')[1];
const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';

(async () => {
  const { pool } = require('../lib/db');
  const { refreshFacts } = require('../lib/clientListFacts');
  const { staffClientTools } = require('../routes/admin/stafflists');
  const started = Date.now();
  const result = await refreshFacts(pool, {
    tenantId, force: process.argv.includes('--all'), dryRun: !process.argv.includes('--apply'),
    catalogue: await staffClientTools.scopeCatalogue(tenantId),
    shapeLite: ids => staffClientTools.shapeLiteByIds(tenantId, ids),
  });
  const verb = result.dryRun ? 'would be' : 'were';
  console.log(`[client-list-facts] ${tenantId}: ${result.checked} clients checked; ${result.changed} ${verb} worked out, ${result.removed} ${verb} removed — ${Math.round((Date.now() - started) / 1000)} s${result.dryRun ? ' (dry run: add --apply to write)' : ''}`);
  await pool.end();
})().catch(error => { console.error('[client-list-facts] failed:', error.message); process.exit(1); });
