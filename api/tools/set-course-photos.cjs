#!/usr/bin/env node
'use strict';

/**
 * Give every course and every bundle (track) a real photograph instead of the drawn illustration.
 *
 * The photographs are in api/assets/photos (courses/<slug>.webp, bundles/<id>.webp), each cropped to the 16:10 of the site's cards, 960 px
 * wide, about 50-110 KB, with no EXIF. manifest.json beside them records, for every one, the Pexels page, the photographer and the licence
 * (the Pexels licence: free for commercial use, no attribution needed). Each is stored in our own media store (lib/mediaImages.js, the same
 * place an upload goes) and its address is written to the row's `thumbnail` as /api/media/<tenant>/<name>.webp.
 *
 *   node tools/set-course-photos.cjs                 # the report: which row gets which photo, and what it holds now. Nothing is written.
 *   node tools/set-course-photos.cjs --apply         # replace the thumbnail of every course and bundle that has a photo here
 *   node tools/set-course-photos.cjs --apply --only-empty   # fill only the rows that have no picture (a picture that is there is kept)
 *   node tools/set-course-photos.cjs --undo <backup.json>          # the report of what going back would do
 *   node tools/set-course-photos.cjs --undo <backup.json> --apply  # put the old thumbnails back
 *
 * A course matches by its slug, a bundle by its id (or its slug). A row with no photo here is left alone and listed. --apply writes a
 * JSON backup (mode 600) of every thumbnail it replaces BEFORE the first UPDATE, and each UPDATE only runs while the row still holds the
 * value it read. The photos have a fixed name from their content, so running it twice changes nothing the second time. --undo restores
 * only the rows that still hold the photo this tool wrote; a row edited since is left alone and listed.
 * Reads the .env beside it; run it where the media store is the one the site serves (the VPS, in the api folder, from a folder that a
 * release does not wipe, such as /root, so the backup survives).
 */

const fs = require('fs');
const path = require('path');

const API_ROOT = path.join(__dirname, '..');
const PHOTOS = path.join(API_ROOT, 'assets', 'photos');

function parseArgs(argv) {
  const at = argv.indexOf('--undo');
  const undo = at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : null;
  return { apply: argv.includes('--apply'), onlyEmpty: argv.includes('--only-empty'), undo, undoWithoutFile: at >= 0 && !undo };
}

/** The photo for a row: a course by slug, a bundle by id first and then by slug. Null when there is none. */
function pick(manifest, kind, row) {
  const list = kind === 'bundles' ? manifest.bundles : manifest.courses;
  const keys = kind === 'bundles' ? [row.id, row.slug] : [row.slug];
  for (const key of keys) {
    const hit = key && list.find(entry => entry.slug === key);
    if (hit) return hit;
  }
  return null;
}

/** Whether a row should be left as it is under --only-empty: it has a picture already. */
function hasPicture(value) { return Boolean(String(value || '').trim()); }

function connect() {
  require('dotenv').config({ path: path.join(API_ROOT, '.env') });
  return require('mysql2/promise').createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
}

async function undoFrom(file, apply) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows) || rows.some(r => !r || !['courses', 'bundles'].includes(r.table) || !r.id || !r.to)) throw new Error('this is not a backup written by set-course-photos');
  const db = await connect();
  let restored = 0;
  let skipped = 0;
  for (const r of rows) {
    const [[row]] = await db.query(`SELECT thumbnail FROM \`${r.table}\` WHERE id = ?`, [r.id]);
    if (!row || row.thumbnail !== r.to) { skipped++; console.log(`left   ${r.table} ${r.id}: no longer holds the photo this tool wrote`); continue; }
    if (!apply) { restored++; console.log(`would restore ${r.table} ${r.id} -> ${r.thumbnail || '(none)'}`); continue; }
    // Guarded by the value it read, so a row edited a second ago is not overwritten.
    await db.query(`UPDATE \`${r.table}\` SET thumbnail = ? WHERE id = ? AND thumbnail <=> ?`, [r.thumbnail, r.id, r.to]);
    const [[after]] = await db.query(`SELECT thumbnail FROM \`${r.table}\` WHERE id = ?`, [r.id]);
    if (after && after.thumbnail === r.thumbnail) { restored++; console.log(`ok     ${r.table} ${r.id} restored`); } else { skipped++; console.error(`SKIP   ${r.table} ${r.id}: edited meanwhile, left alone`); }
  }
  console.log(`\n${apply ? 'restored' : 'would restore'}: ${restored}; left alone: ${skipped}${apply ? '' : '\n\ndry run -- nothing written. Run again with --apply.'}`);
  await db.end();
  return 0;
}

async function main() {
  const { apply, onlyEmpty, undo, undoWithoutFile } = parseArgs(process.argv.slice(2));
  if (undoWithoutFile) { console.error('--undo needs the backup file: --undo <backup.json>'); return 1; }
  if (undo) return undoFrom(path.resolve(undo), apply);
  const manifest = JSON.parse(fs.readFileSync(path.join(PHOTOS, 'manifest.json'), 'utf8'));
  const { storeMediaImage } = require(path.join(API_ROOT, 'lib', 'mediaImages.js'));
  const db = await connect();

  const plan = [];
  const without = [];
  for (const kind of ['courses', 'bundles']) {
    const [rows] = await db.query(`SELECT id, tenant_id, slug, thumbnail FROM \`${kind}\``);
    for (const row of rows) {
      const entry = pick(manifest, kind, row);
      if (!entry) { without.push(`${kind} ${row.slug || row.id}`); continue; }
      if (onlyEmpty && hasPicture(row.thumbnail)) continue;
      plan.push({ table: kind, id: row.id, tenant: row.tenant_id, key: row.slug || row.id, entry, old: row.thumbnail });
    }
  }

  console.log(`rows that get a photo: ${plan.length}`);
  console.table(plan.map(p => ({ table: p.table, row: String(p.key).slice(0, 38), now: String(p.old || '(none)').slice(0, 42), photo: p.entry.file, by: p.entry.photographer })));
  if (without.length) console.log(`no photo here (left alone): ${without.join(', ')}`);
  if (!plan.length || !apply) {
    if (plan.length) console.log('\ndry run -- nothing written. Run again with --apply.');
    await db.end();
    return 0;
  }

  // The files go into the media store first (a file with a content name is harmless if nothing points at it), so the backup can say what
  // each row will hold and --undo can tell a row that still holds our photo from one edited since.
  let bytes = 0;
  const stored = [];
  for (const p of plan) {
    const webp = fs.readFileSync(path.join(PHOTOS, p.entry.file));
    const result = await storeMediaImage({ tenantId: p.tenant, dataUrl: `data:image/webp;base64,${webp.toString('base64')}`, kind: 'cover', maxPx: 960, quality: 82 });
    bytes += result.size;
    stored.push({ ...p, url: result.url, size: result.size });
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.resolve(`course-photos-backup-${stamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(stored.map(({ table, id, old, url }) => ({ table, id, thumbnail: old, to: url })), null, 1), { mode: 0o600 });
  console.log(`old thumbnails saved: ${backup}  (undo: node tools/set-course-photos.cjs --undo ${path.basename(backup)} --apply)`);

  let changed = 0;
  let unchanged = 0;
  let failed = 0;
  for (const p of stored) {
    try {
      if (p.old === p.url) { unchanged++; continue; }
      // Guarded by the value that was read; a NULL-safe comparison because a bundle may hold none.
      await db.query(`UPDATE \`${p.table}\` SET thumbnail = ? WHERE id = ? AND tenant_id = ? AND thumbnail <=> ?`, [p.url, p.id, p.tenant, p.old]);
      // affectedRows counts matches, not changes: what really happened is read back.
      const [[row]] = await db.query(`SELECT thumbnail FROM \`${p.table}\` WHERE id = ? AND tenant_id = ?`, [p.id, p.tenant]);
      if (row && row.thumbnail === p.url) { changed++; console.log(`ok   ${p.table} ${p.key} -> ${p.url} (${Math.round(p.size / 1024)} KB)`); }
      else { failed++; console.error(`SKIP ${p.table} ${p.key}: edited meanwhile, left alone`); }
    } catch (error) {
      failed++;
      console.error(`FAIL ${p.table} ${p.key}: ${error.message}`);
    }
  }
  console.log(`\nchanged: ${changed}; already this photo: ${unchanged}; failed or skipped: ${failed}; total weight of the photos: ${Math.round(bytes / 1024)} KB`);
  await db.end();
  return failed ? 2 : 0;
}

module.exports = { parseArgs, pick, hasPicture };

if (require.main === module) main().then(code => process.exit(code), error => { console.error(error); process.exit(1); });
