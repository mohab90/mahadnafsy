#!/usr/bin/env node
'use strict';
// The old clients who «owe» because their money was never brought over (6 Dec 2026 report, L2): 2,330 clients «لسه مادفعش خالص» on the late lists, joined as far back
// as 2019 with nothing paid — C143375 «متأخرة 2,852 يوم». A client who joined before the given day and has no paid payment at all has what they owe on each item written
// as «مدفوع قبل السيستم» (lib/agreedPrice.js setPriorPaid: no payment, no box, no journal — the plans follow as they do a price), so they leave the late lists and the alert.
// A client with any paid payment is left as they are: their debt may be real.
//
// It is the owner's decision (the report's L2), so this reports first:
//   node api/tools/old-debts-before-the-system.cjs --before=2025-01-01 [tenant-id]            lists, writes nothing; the whole list in ./old-debts-<time>.csv
//   node api/tools/old-debts-before-the-system.cjs --before=2025-01-01 [tenant-id] --apply    one transaction; the old values in ./old-debts-<time>.json
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const BEFORE = (args.find(arg => arg.startsWith('--before=')) || '').slice(9);

/** clients: [{ row, items }] (lib/outstandingBalances.js), paidOnce: Set of client ids with a paid payment → [{ id, code, name, joined, items: [{ item, currency, prior, now }] }]. */
function plan(clients, paidOnce, before) {
  const out = [];
  for (const { row, items } of clients) {
    const joined = row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : '';
    if (!joined || joined >= before || paidOnce.has(String(row.id))) continue;
    // a course inside a track is owed through the track: writing on both would count it twice
    const owed = items.filter(item => item.remaining > 0 && !item.partOf)
      .map(item => ({ item: item.item, currency: item.currency, prior: Number(item.priorPaid) || 0, now: Math.round(((Number(item.priorPaid) || 0) + item.remaining) * 100) / 100 }));
    if (owed.length) out.push({ id: row.id, code: row.client_code || '', name: row.name || '', joined, items: owed });
  }
  return out.sort((a, b) => (a.joined < b.joined ? -1 : a.joined > b.joined ? 1 : 0));
}

async function main() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(BEFORE)) throw new Error('--before=YYYY-MM-DD is required: the day the system started taking the money');
  const { pool } = require('../lib/db');
  const { loadClientBalances } = require('../lib/outstandingBalances');
  const { setPriorPaid } = require('../lib/agreedPrice');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const { clients } = await loadClientBalances(conn, { tenantId: TENANT, where: ' AND s.created_at < ?', params: [BEFORE] });
    const [paid] = await conn.query(
      "SELECT DISTINCT subscriber_id FROM payments WHERE tenant_id = ? AND deleted_at IS NULL AND COALESCE(NULLIF(status, ''), 'paid') = 'paid' AND amount > 0 AND subscriber_id IS NOT NULL", [TENANT]);
    const rows = plan(clients, new Set(paid.map(row => String(row.subscriber_id))), BEFORE);
    const totals = {};
    for (const client of rows) for (const item of client.items) totals[item.currency || 'EGP'] = (totals[item.currency || 'EGP'] || 0) + item.now - item.prior;
    const stamp = Date.now();
    const csv = ['client_code,name,joined,item,currency,before_the_system_was,becomes']
      .concat(rows.flatMap(client => client.items.map(item => [client.code, `"${client.name.replace(/"/g, '""')}"`, client.joined, item.item, item.currency, item.prior, item.now].join(','))));
    const csvFile = path.join(process.cwd(), `old-debts-${stamp}.csv`);
    fs.writeFileSync(csvFile, `﻿${csv.join('\n')}`);
    console.log(`${rows.length} clients joined before ${BEFORE} with no paid payment and something owed — ${Object.entries(totals).map(([c, v]) => `${Math.round(v).toLocaleString('en-US')} ${c}`).join(' + ') || '0'}`);
    for (const client of rows.slice(0, 20)) console.log(`   ${client.code || client.id}  ${client.joined}  ${client.items.map(item => `${item.item}: ${item.prior} → ${item.now} ${item.currency}`).join(' · ')}`);
    console.log(`The whole list: ${csvFile}`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    for (const client of rows) {
      for (const item of client.items) {
        const bundleId = item.item.startsWith('bundle:') ? item.item.slice(7) : null;
        await setPriorPaid(conn, { tenantId: TENANT, subscriberId: client.id, courseId: bundleId ? null : item.item, bundleId, amount: item.now });
      }
    }
    const backup = path.join(process.cwd(), `old-debts-${stamp}.json`);
    fs.writeFileSync(backup, JSON.stringify(rows));
    await conn.commit();
    console.log(`Written: ${rows.length} clients. The old values: ${backup}`);
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); await pool.end(); }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { plan };
