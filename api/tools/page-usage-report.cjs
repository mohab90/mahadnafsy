#!/usr/bin/env node
'use strict';
/**
 * READ-ONLY. Which panel screens are opened, how often, by how many people and which roles — and which screens nobody opened (table page_views,
 * lib/pageViews.js). «اكتشف ايه اكتر الصفحات الغير مستخدمه نهائيا» (the owner, 18 Nov 2026).
 *
 *   node tools/page-usage-report.cjs [--days=30] [--tenant=tenant-default] [--known=a,b,c | --known-file=keys.txt] [--json]
 *
 * --known lists every screen key the panel has (the server has no copy of the panel's source): the report then names the ones with no opening at all.
 * The report says how many days the table covers; with fewer than asked, «nobody opened it» is not yet «nobody uses it».
 */
require('dotenv').config();
const fs = require('fs');
const { pool } = require('../lib/db');
const { pageUsage } = require('../lib/pageViews');

const arg = name => (process.argv.find(a => a.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=');
const DAYS = Number(arg('days')) || 30;
const TENANT = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const known = (arg('known') || (arg('known-file') ? fs.readFileSync(arg('known-file'), 'utf8') : '')).split(/[\s,]+/).filter(Boolean);

(async () => {
  const report = await pageUsage(pool, { tenantId: TENANT, days: DAYS });
  const opened = new Set(report.pages.map(p => p.page));
  const never = known.filter(key => !opened.has(key)).sort();
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ ...report, days: DAYS, never }, null, 2)); return; }
  console.log(`screens opened in the last ${DAYS} days: ${report.pages.length}   the table covers ${report.coveredDays} day(s) since ${report.firstDay || '—'}`);
  if (report.coveredDays < DAYS) console.log(`!! fewer than ${DAYS} days are counted: a screen missing below has not been opened SO FAR`);
  for (const p of report.pages) console.log(`${String(p.opens).padStart(7)}  ${String(p.people).padStart(3)} people  ${p.page.padEnd(32)} ${p.roles.join(',')}`);
  if (known.length) console.log(`\nnever opened (${never.length} of ${known.length} known screens):\n  ${never.join('\n  ') || '—'}`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
