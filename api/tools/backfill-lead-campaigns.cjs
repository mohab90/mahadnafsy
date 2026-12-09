#!/usr/bin/env node
'use strict';

/**
 * The ad each old lead came from (9 Dec 2026). The sheet sync now keeps a Meta lead-ads row's campaign, ad set, ad, form and platform on the lead it makes
 * (lib/sheets.js); the leads it made before kept none of it — not one of 41,531 had a campaign. This reads every configured sheet once more and writes those
 * fields on the lead of the same number that came from that sheet (its source is the sheet's name) and has no campaign yet. Nothing else on a lead changes;
 * a number with two such leads gets both.
 *
 *   node tools/backfill-lead-campaigns.cjs            # the report: how many rows carry an ad, how many leads would take it. Writes nothing.
 *   node tools/backfill-lead-campaigns.cjs --apply    # writes; a JSON backup of the touched leads' old values is written first
 *
 * Reads the .env beside it (the server's own, when run on the server).
 */

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const APPLY = process.argv.includes('--apply');
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';

(async () => {
  const { pool } = require('../lib/db');
  const { readSheetTab } = require('../lib/sheets');
  const { getTenantSetting } = require('../lib/tenantSettings');
  const { toIdentity } = require('../lib/phoneNumber');
  try {
    const settings = await getTenantSetting('crm_settings', { tenantId: TENANT, fallback: {} });
    const sheets = (Array.isArray(settings?.sheets) ? settings.sheets : []).filter(sheet => /^[A-Za-z0-9_-]{20,120}$/.test(String(sheet.sheetId || '')));
    const plan = [];
    let rowsWithAd = 0;
    for (const sheet of sheets) {
      const gids = Array.isArray(sheet.gids) ? sheet.gids : String(sheet.gid || '').split(',').map(g => g.trim()).filter(Boolean);
      for (const gid of gids.length ? gids : ['']) {
        const tab = await readSheetTab(sheet, gid);
        for (const row of tab.rows || []) {
          if (!row.ad?.campaign) continue;
          rowsWithAd += 1;
          const phone = toIdentity(row.phone);
          if (phone) plan.push({ source: String(sheet.name || '').trim(), phone, ad: row.ad });
        }
      }
    }
    const touched = [];
    for (const { source, phone, ad } of plan) {
      const [leads] = await pool.query(
        `SELECT id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, fb_form_id, fb_form_name FROM leads
          WHERE tenant_id=? AND phone=? AND source=? AND (utm_campaign IS NULL OR utm_campaign='')`, [TENANT, phone, source]);
      for (const lead of leads) touched.push({ lead, ad });
    }
    console.log(`sheets read: ${sheets.length} · rows with an ad: ${rowsWithAd} · leads that take it: ${touched.length}`);
    const byCampaign = new Map();
    for (const { ad } of touched) byCampaign.set(ad.campaign, (byCampaign.get(ad.campaign) || 0) + 1);
    for (const [campaign, n] of [...byCampaign].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${n}\t${campaign}`);
    if (!APPLY) { console.log('\nreport only: nothing written. Add --apply to write.'); return; }
    const backupDir = '/var/backups/mahad-tools';
    const dir = fs.existsSync(backupDir) ? backupDir : __dirname;
    const file = path.join(dir, `backfill-lead-campaigns-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(touched.map(({ lead }) => lead)));
    console.log(`backup: ${file}`);
    let written = 0;
    for (const { lead, ad } of touched) {
      const [result] = await pool.query(
        `UPDATE leads SET utm_source=COALESCE(NULLIF(utm_source,''), ?), utm_medium=COALESCE(NULLIF(utm_medium,''), 'paid'), utm_campaign=?, utm_content=COALESCE(NULLIF(utm_content,''), ?),
                utm_term=COALESCE(NULLIF(utm_term,''), ?), fb_form_id=COALESCE(fb_form_id, ?), fb_form_name=COALESCE(fb_form_name, ?)
          WHERE tenant_id=? AND id=? AND (utm_campaign IS NULL OR utm_campaign='')`,
        [ad.platform, ad.campaign, ad.adName, ad.adset, ad.formId, ad.formName, TENANT, lead.id]);
      written += result.affectedRows;
    }
    console.log(`written: ${written}`);
  } finally {
    await pool.end();
  }
})().catch(error => { console.error(error.message); process.exit(1); });
