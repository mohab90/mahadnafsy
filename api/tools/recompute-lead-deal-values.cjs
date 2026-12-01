#!/usr/bin/env node
'use strict';
// Recomputes leads.deal_value from the one rule (1 Dec 2026, lib/leadDealValue.js): what the lead's client paid and the accounts confirmed, in pounds, less the refunds. The card
// gateway's writer counted payments waiting, failed and refunded too. Only leads tied to a client who has a paid or refunded payment; every other lead keeps its figure.
//
// Run on the server:  node api/tools/recompute-lead-deal-values.cjs [tenant-id]           (dry run: lists, writes nothing)
//                     node api/tools/recompute-lead-deal-values.cjs [tenant-id] --apply   (one transaction; the old values in ./lead-deal-values-<time>.json)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { syncLeadDealValue } = require('../lib/leadDealValue');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');

(async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT s.id, s.lead_id, l.deal_value FROM subscribers s JOIN leads l ON l.id = s.lead_id AND l.tenant_id = s.tenant_id
        WHERE s.tenant_id = ? AND s.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id = s.tenant_id AND p.subscriber_id = s.id AND p.status IN ('paid', 'refunded'))`, [TENANT]);
    const backup = [];
    let up = 0; let down = 0;
    for (const row of rows) {
      await syncLeadDealValue(conn, row.id, TENANT, true);
      const [[now]] = await conn.query('SELECT deal_value FROM leads WHERE id = ? AND tenant_id = ?', [row.lead_id, TENANT]);
      const was = Number(row.deal_value) || 0; const value = Number(now.deal_value) || 0;
      if (Math.abs(was - value) < 0.005) continue;
      if (value > was) up += 1; else down += 1;
      console.log(`${row.lead_id}  ${was} → ${value}`);
      backup.push({ id: row.lead_id, deal_value: row.deal_value, now: now.deal_value });
    }
    console.log(`${rows.length} leads with a paying client: ${backup.length} change (${up} up, ${down} down).`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    if (backup.length) {
      const file = path.join(process.cwd(), `lead-deal-values-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup, null, 2));
      console.log(`The old values: ${file}`);
    }
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
