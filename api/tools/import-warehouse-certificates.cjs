#!/usr/bin/env node
'use strict';

/**
 * «شهادات المخزن» (28 Nov 2026, the owner): reads the warehouse's Google Sheet — the tabs «دولي 26» and «محلي 26» — ties every certificate to its client (the number
 * first, then the name; lib/warehouseSheet.js says how), and, with --apply, puts them in warehouse_sheet_certificates (migration 454), which the «شهادات المخزن» tab of the
 * certificates desk shows.
 *
 *   node tools/import-warehouse-certificates.cjs                       # dry run: reads the sheet, matches, prints the counts and writes the review CSV; nothing is written
 *   node tools/import-warehouse-certificates.cjs --apply               # the same, then replaces the two sheets' rows with these (one transaction)
 *   node tools/import-warehouse-certificates.cjs --intl=دولي.csv --local=محلي.csv   # read downloaded CSV files instead of the sheet on Google
 *   --only=INTERNATIONAL | --only=LOCAL                                # one sheet; the other's rows are left as they are
 *   --sheet-id=<id>                                                    # another Google Sheet (shared by link) with the same two tabs
 *
 * The import updates each line in place and adds new ones, so it can be run again whenever the sheet changes; what the desk did (the status, the shipping, a client
 * tied by hand) stays (29 Nov 2026). --apply writes a JSON copy of the rows it touches first
 * (warehouse-certificates-backup-<time>.json in the working directory). The review CSV (warehouse-certificates-review-<time>.csv) lists every row that is not MATCHED.
 * Reads the .env beside it (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME); DEFAULT_TENANT_ID picks the tenant.
 */

const fs = require('fs');
const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');
const { SHEETS, parseCsv, sheetRows, matchRows, replaceSheets } = require(path.join(API_ROOT, 'lib', 'warehouseSheet.js'));

const DEFAULT_SHEET_ID = '1xX3lYH_FSjiXPEh67ywAlMgKLyY0ItqyoOxxcjmioOs';
const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
const APPLY = process.argv.includes('--apply');
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const ONLY = arg('only').toUpperCase();
const FILES = { INTERNATIONAL: arg('intl'), LOCAL: arg('local') };
const SHEET_ID = arg('sheet-id') || DEFAULT_SHEET_ID;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const STATUS_AR = { MATCHED: 'مربوطة بعميل', AMBIGUOUS: 'أكتر من عميل', LEAD_ONLY: 'ليد بس (مش عميل مسجل)', UNMATCHED: 'مش لاقيين العميل' };

const csv = rows => `﻿${rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')}`;

async function readSheet(sheet) {
  if (FILES[sheet]) return fs.readFileSync(FILES[sheet], 'utf8');
  // by the tab's gid when the sheet is ours (the by-name read answered with another tab, 6 Dec 2026), by its name on another sheet
  const url = SHEETS[sheet].gid && SHEET_ID === DEFAULT_SHEET_ID
    ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(SHEET_ID)}/export?format=csv&gid=${SHEETS[sheet].gid}`
    : `https://docs.google.com/spreadsheets/d/${encodeURIComponent(SHEET_ID)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(SHEETS[sheet].title)}`;
  const res = await fetch(url, { redirect: 'follow' });
  const text = await res.text();
  if (!res.ok || /^\s*</.test(text)) throw new Error(`could not read «${SHEETS[sheet].title}» from Google (HTTP ${res.status}); download it as CSV and pass --intl= / --local=`);
  return text;
}

(async () => {
  if (ONLY && !SHEETS[ONLY]) throw new Error('--only is INTERNATIONAL or LOCAL');
  for (const key of ['DB_HOST', 'DB_USER', 'DB_NAME']) if (!process.env[key]) throw new Error(`${key} is not set`);
  const sheets = ONLY ? [ONLY] : Object.keys(SHEETS);
  const rows = [];
  for (const sheet of sheets) rows.push(...sheetRows(sheet, parseCsv(await readSheet(sheet))));

  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME, charset: 'UTF8MB4_UNICODE_CI',
  });
  try {
    const [[table]] = await db.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'warehouse_sheet_certificates'");
    if (!Number(table.n)) throw new Error('warehouse_sheet_certificates is missing: run the migrations (454) first');

    const matched = await matchRows(db, TENANT, rows);
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — database ${process.env.DB_NAME}, tenant ${TENANT}`);
    for (const sheet of sheets) {
      const mine = matched.filter(row => row.sheet === sheet);
      const count = status => mine.filter(row => row.match.status === status).length;
      console.log(`  ${SHEETS[sheet].title}: ${mine.length} rows — ${Object.keys(STATUS_AR).map(status => `${status} ${count(status)}`).join(', ')}`);
      const by = mine.filter(row => row.match.status === 'MATCHED').reduce((acc, row) => ({ ...acc, [row.match.by]: (acc[row.match.by] || 0) + 1 }), {});
      console.log(`    matched by: ${Object.entries(by).map(([key, n]) => `${key} ${n}`).join(', ') || '—'}`);
    }

    const review = matched.filter(row => row.match.status !== 'MATCHED');
    const reviewFile = `warehouse-certificates-review-${stamp}.csv`;
    fs.writeFileSync(reviewFile, csv([
      ['الشيت', 'السطر', 'الاسم', 'الرقم', 'الكورس', 'نوع الشهادة', 'النتيجة', 'العملاء المحتملين'],
      ...review.map(row => [SHEETS[row.sheet].title, row.sheetRow, row.clientName, row.phone, row.course, row.certificateType, STATUS_AR[row.match.status], row.match.candidates.join(' ')]),
    ]));
    console.log(`  review (${review.length} rows not tied to one client): ${reviewFile}`);

    if (!APPLY) { console.log('nothing written — run again with --apply to save'); return; }
    const [old] = await db.query(`SELECT * FROM warehouse_sheet_certificates WHERE tenant_id = ? AND sheet IN (${sheets.map(() => '?').join(',')})`, [TENANT, ...sheets]);
    const backup = `warehouse-certificates-backup-${stamp}.json`;
    fs.writeFileSync(backup, JSON.stringify(old, null, 1));
    console.log(`  backup of the ${old.length} rows being replaced: ${backup}`);
    await replaceSheets(db, TENANT, sheets, matched);
    const [[saved]] = await db.query(`SELECT COUNT(*) AS n FROM warehouse_sheet_certificates WHERE tenant_id = ? AND sheet IN (${sheets.map(() => '?').join(',')})`, [TENANT, ...sheets]);
    console.log(`  saved: ${saved.n} rows`);
  } finally {
    await db.end();
  }
})().catch(error => { console.error(error.message); process.exit(1); });
