#!/usr/bin/env node
'use strict';

/**
 * Give every course and every bundle (track) its own drawn picture.
 *
 * The pictures are the SVG files in api/assets/illustrations (made by tools/make-illustrations.mjs, one per course slug and per bundle id).
 * Each is drawn at 960 x 540, stored as a WebP of about 8 KB in our own media store (lib/mediaImages.js, the same place an upload goes) and
 * written to the row's `thumbnail` as /api/media/<tenant>/<name>.webp.
 *
 *   node tools/set-illustrations.cjs                 # the report: which row gets which picture, and what it holds now. Nothing is written.
 *   node tools/set-illustrations.cjs --apply         # replace the thumbnail of every course and bundle that has a picture here
 *   node tools/set-illustrations.cjs --apply --only-empty   # fill only the rows that have no picture (or one that is not ours yet is kept)
 *
 * A course matches by its slug, a bundle by its id (or its slug). A row with no drawing here is left alone and listed. --apply writes a
 * JSON backup of every thumbnail it replaces first (mode 600), and each UPDATE only runs while the row still holds the value it read.
 * The pictures have a fixed name from their content, so running it twice changes nothing the second time.
 * Reads the .env beside it; run it where the media store is the one the site serves (the VPS, in the api folder, from a folder that a
 * release does not wipe, such as /root, so the backup survives).
 */

const fs = require('fs');
const path = require('path');

const API_ROOT = path.join(__dirname, '..');
const ILLUSTRATIONS = path.join(API_ROOT, 'assets', 'illustrations');

function parseArgs(argv) {
  return { apply: argv.includes('--apply'), onlyEmpty: argv.includes('--only-empty') };
}

/** The drawing for a row: a course by slug, a bundle by id first and then by slug. Null when there is none. */
function pick(index, kind, row) {
  const list = kind === 'bundles' ? index.bundles : index.courses;
  const keys = kind === 'bundles' ? [row.id, row.slug] : [row.slug];
  for (const key of keys) {
    const hit = key && list.find(entry => entry.slug === key);
    if (hit) return hit;
  }
  return null;
}

/** Whether a row should be left as it is under --only-empty: it has a picture already. */
function hasPicture(value) { return Boolean(String(value || '').trim()); }

async function main() {
  const { apply, onlyEmpty } = parseArgs(process.argv.slice(2));
  require('dotenv').config({ path: path.join(API_ROOT, '.env') });
  const mysql = require('mysql2/promise');
  const sharp = require('sharp');
  const { storeMediaImage } = require(path.join(API_ROOT, 'lib', 'mediaImages.js'));
  const index = JSON.parse(fs.readFileSync(path.join(ILLUSTRATIONS, 'index.json'), 'utf8'));

  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });

  const plan = [];
  const without = [];
  for (const [table, kind] of [['courses', 'courses'], ['bundles', 'bundles']]) {
    const [rows] = await db.query(`SELECT id, tenant_id, slug, thumbnail FROM \`${table}\``);
    for (const row of rows) {
      const entry = pick(index, kind, row);
      if (!entry) { without.push(`${table} ${row.slug || row.id}`); continue; }
      if (onlyEmpty && hasPicture(row.thumbnail)) continue;
      plan.push({ table, id: row.id, tenant: row.tenant_id, key: row.slug || row.id, entry, old: row.thumbnail });
    }
  }

  console.log(`rows that get a drawing: ${plan.length}`);
  console.table(plan.map(p => ({ table: p.table, row: String(p.key).slice(0, 38), now: String(p.old || '(none)').slice(0, 42), drawing: p.entry.file })));
  if (without.length) console.log(`no drawing here (left alone): ${without.join(', ')}`);
  if (!plan.length || !apply) {
    if (plan.length) console.log('\ndry run -- nothing written. Run again with --apply.');
    await db.end();
    return 0;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.resolve(`illustrations-backup-${stamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(plan.map(({ table, id, old }) => ({ table, id, thumbnail: old })), null, 1), { mode: 0o600 });
  console.log(`old thumbnails saved: ${backup}`);

  let changed = 0;
  let unchanged = 0;
  let failed = 0;
  let bytes = 0;
  for (const p of plan) {
    try {
      const png = await sharp(path.join(ILLUSTRATIONS, p.entry.file), { density: 96 }).resize(960, 540).png().toBuffer();
      const stored = await storeMediaImage({ tenantId: p.tenant, dataUrl: `data:image/png;base64,${png.toString('base64')}`, kind: 'cover', maxPx: 960, quality: 75 });
      bytes += stored.size;
      if (p.old === stored.url) { unchanged++; continue; }
      // Guarded by the value that was read; a NULL-safe comparison because a bundle may hold none.
      await db.query(`UPDATE \`${p.table}\` SET thumbnail = ? WHERE id = ? AND tenant_id = ? AND thumbnail <=> ?`, [stored.url, p.id, p.tenant, p.old]);
      // affectedRows counts matches, not changes: what really happened is read back.
      const [[row]] = await db.query(`SELECT thumbnail FROM \`${p.table}\` WHERE id = ? AND tenant_id = ?`, [p.id, p.tenant]);
      if (row && row.thumbnail === stored.url) { changed++; console.log(`ok   ${p.table} ${p.key} -> ${stored.url} (${Math.round(stored.size / 1024)} KB)`); }
      else { failed++; console.error(`SKIP ${p.table} ${p.key}: edited meanwhile, left alone`); }
    } catch (error) {
      failed++;
      console.error(`FAIL ${p.table} ${p.key}: ${error.message}`);
    }
  }
  console.log(`\nchanged: ${changed}; already this picture: ${unchanged}; failed or skipped: ${failed}; total weight of the pictures: ${Math.round(bytes / 1024)} KB`);
  await db.end();
  return failed ? 2 : 0;
}

module.exports = { parseArgs, pick, hasPicture };

if (require.main === module) main().then(code => process.exit(code), error => { console.error(error); process.exit(1); });
