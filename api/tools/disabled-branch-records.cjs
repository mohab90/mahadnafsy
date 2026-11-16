#!/usr/bin/env node
'use strict';
// READ-ONLY. What is still filed under a branch that is switched off in الإعدادات ← الفروع
// (Tagamoa, today): the counts and the list of its leads, clients and payments.
//
// Run on the server:  node api/tools/disabled-branch-records.cjs [tenant-id] [--limit=50] [--json]
//
// It writes nothing. The manager moves the records from «سجلات فرع مقفول» in الإعدادات.
require('dotenv').config();
const { pool } = require('../lib/db');
const { disabledBranchRecords } = require('../lib/disabledBranchRecords');

const args = process.argv.slice(2);
const TENANT = args.find(a => !a.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const LIMIT = Number((args.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 50;
const AS_JSON = args.includes('--json');
const day = value => (value ? new Date(value).toISOString().slice(0, 10) : '');

(async () => {
  const report = await disabledBranchRecords(pool, TENANT, { limit: LIMIT });
  if (AS_JSON) { console.log(JSON.stringify(report, null, 2)); return; }
  if (!report.branches.length) { console.log('No branch is switched off: nothing to review.'); return; }
  console.log(`Switched-off branches: ${report.branches.map(b => `${b.label} (${b.key})`).join(', ')}`);
  console.log(`Leads: ${report.counts.leads}   Clients: ${report.counts.clients}   Payments: ${report.counts.payments}`);
  console.log(`Paid on them: ${Object.entries(report.paidByCurrency).map(([c, v]) => `${v} ${c}`).join(' + ') || '0'}`);
  console.log(`\n--- Leads (latest ${report.leads.length}) ---`);
  for (const l of report.leads) console.log(`${day(l.created_at)}  ${l.branch}  ${l.name || ''}  ${l.phone || ''}  [${l.status}]  ${l.assigned_sales_name || 'unassigned'}`);
  console.log(`\n--- Clients (latest ${report.clients.length}) ---`);
  for (const c of report.clients) console.log(`${day(c.created_at)}  ${c.branch}  ${c.client_code || ''}  ${c.name || ''}  ${c.phone || ''}  ${c.is_active ? '' : '(inactive)'}`);
  console.log(`\n--- Payments (latest ${report.payments.length}) ---`);
  for (const p of report.payments) console.log(`${day(p.date)}  ${p.branch}  ${p.amount} ${p.currency}  ${p.status}  ${p.payment_type || ''}  ${p.client_name || ''}`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
