#!/usr/bin/env node
'use strict';

/**
 * Bring the pictures hosted on top4top.io home.
 *
 * The courses', bundles' and therapists' pictures are addresses on a free file host (d.top4top.io, g.top4top.io …). If that host
 * removes a file or goes down, the public pages lose their pictures and nothing on our side can bring them back. This downloads
 * each picture once, stores it as a WebP file in our own media store (lib/mediaImages.js, the same place an uploaded picture goes) and
 * writes the new address (/api/media/<tenant>/<name>.webp) where the old one was.
 *
 *   node tools/move-top4top-images.cjs                 # the report: where the addresses are, how many pictures. Nothing is written.
 *   node tools/move-top4top-images.cjs --apply         # download, store, rewrite
 *   node tools/move-top4top-images.cjs --apply --only=therapists   # just the people: a photo ends at most 480 px wide, quality 72 (~10-25 KB)
 *                                                                  # --photo-px= --photo-quality= --cover-px= --cover-quality= change that
 *
 * It looks in EVERY text column of every table that has an `id` (so a picture in a content setting or a JSON column is found too),
 * except logs, audit trails, backups, outboxes, queues and sessions, and tables of more than 200,000 rows (--include-big to
 * look in those as well). Whatever it replaces is replaced inside the value, so a column holding a JSON list of addresses keeps its shape.
 *
 * Safe to run: --apply writes a JSON backup of every value it changes (and the old→new address list) before the first write, mode 600;
 * each UPDATE only runs while the row still holds the value it read, so a row somebody edited meanwhile is left alone; a picture that
 * cannot be downloaded stays at its old address and is listed at the end (exit code 2); running it again only touches what is left.
 * To undo: the backup file holds the old value of each row.
 *
 * Run it where the media store is the one the site serves (the VPS, in the api folder: it reads the .env beside it). Check afterwards:
 *   curl -s https://<site>/api/courses | grep -c top4top     # 0 when everything moved
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const API_ROOT = path.join(__dirname, '..');

// An address on top4top, up to the first character that cannot be part of it (a quote, a space, a bracket, a backslash).
const URL_RE = /https?:\/\/(?:[a-z0-9-]+\.)*top4top\.[a-z]{2,}\/[^\s"'\\<>)\]]+/gi;
// Tables that are history or machinery, not content: rewriting an address in a log helps nobody.
const SKIPPED_TABLE_RE = /(^|_)(logs?|audit|audits|backups?|history|outbox|queues?|sessions?|events_raw|route_usage)(_|$)/i;
const MAX_ROWS = 200000;
const MAX_BYTES = 40 * 1024 * 1024;
const TEXT_TYPES = ['char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext', 'json'];

function findUrls(text) {
  return [...new Set(String(text || '').match(URL_RE) || [])];
}

function replaceUrls(text, replacements) {
  let out = String(text);
  // Longest first, so an address that is the start of a longer one is never cut short.
  for (const from of Object.keys(replacements).sort((a, b) => b.length - a.length)) out = out.split(from).join(replacements[from]);
  return out;
}

function skipTable(name) { return SKIPPED_TABLE_RE.test(String(name)); }

/** A person's picture is kept smaller than a cover. */
function kindFor(table, column) {
  return /(^|_)(therapists?|testimonials?|instructors?|lecturers?|staff|employees?)$/i.test(table) || /avatar|photo/i.test(column) ? 'photo' : 'cover';
}

function numberFlag(argv, prefix, fallback) {
  const given = argv.find(a => a.startsWith(prefix));
  const n = given ? Number(given.slice(prefix.length)) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseArgs(argv) {
  const only = argv.find(a => a.startsWith('--only='));
  return {
    apply: argv.includes('--apply'),
    includeBig: argv.includes('--include-big'),
    only: only ? only.slice('--only='.length).split(',').map(s => s.trim()).filter(Boolean) : null,
    // The lightest file that still looks right where it is shown: a person at most 500 px wide, a cover at most ~900.
    photoPx: numberFlag(argv, '--photo-px=', 480), photoQuality: numberFlag(argv, '--photo-quality=', 72),
    coverPx: numberFlag(argv, '--cover-px=', 960), coverQuality: numberFlag(argv, '--cover-quality=', 75),
  };
}

// top4top's own certificates lapse (g.top4top.io and i.top4top.io expired on 30 Oct 2026, which is also why a browser refuses those
// pictures today). What is downloaded here is a public picture that sharp re-encodes, so an expired certificate is accepted for it —
// and only that failure: a name mismatch or an untrusted issuer still stops the download.
function download(address, redirects = 0, lenient = false) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(address.replace(/^http:/i, 'https:')); } catch { return reject(new Error('bad address')); }
    if (!/(^|\.)top4top\.[a-z]{2,}$/i.test(url.hostname)) return reject(new Error('not a top4top address'));
    // No User-Agent of our own: the host drops a connection that carries an unknown one (socket hang up).
    const request = https.get(url, { timeout: 30000, rejectUnauthorized: !lenient }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.resume();
        if (redirects >= 4) return reject(new Error('too many redirects'));
        return download(new URL(response.headers.location, url).toString(), redirects + 1, lenient).then(resolve, reject);
      }
      if (response.statusCode !== 200) { response.resume(); return reject(new Error(`HTTP ${response.statusCode}`)); }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) { request.destroy(); reject(new Error('file larger than 40 MB')); } else chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.on('timeout', () => { request.destroy(); reject(new Error('timeout')); });
    request.on('error', error => {
      if (!lenient && error.code === 'CERT_HAS_EXPIRED') return download(address, redirects, true).then(resolve, reject);
      reject(error);
    });
  });
}

async function main() {
  const { apply, includeBig, only, photoPx, photoQuality, coverPx, coverQuality } = parseArgs(process.argv.slice(2));
  require('dotenv').config({ path: path.join(API_ROOT, '.env') });
  const mysql = require('mysql2/promise');
  const sharp = require('sharp');
  const { storeMediaImage } = require(path.join(API_ROOT, 'lib', 'mediaImages.js'));

  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });

  const [columns] = await db.query(
    `SELECT c.TABLE_NAME t, c.COLUMN_NAME c, c.DATA_TYPE d, COALESCE(t.TABLE_ROWS, 0) n
       FROM information_schema.COLUMNS c JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'`);
  const byTable = new Map();
  for (const row of columns) {
    if (!byTable.has(row.t)) byTable.set(row.t, { cols: [], rows: Number(row.n) });
    byTable.get(row.t).cols.push({ name: row.c, type: String(row.d).toLowerCase() });
  }

  const found = [];          // { table, column, id, tenant, value, urls }
  const notes = [];
  for (const [table, info] of byTable) {
    const names = new Set(info.cols.map(c => c.name));
    if (only && !only.includes(table)) continue;
    if (!names.has('id')) continue;
    if (skipTable(table)) continue;
    if (info.rows > MAX_ROWS && !includeBig) { notes.push(`skipped ${table}: about ${info.rows} rows (--include-big to look)`); continue; }
    for (const col of info.cols.filter(c => TEXT_TYPES.includes(c.type))) {
      const tenantSql = names.has('tenant_id') ? 'tenant_id' : "'tenant-default'";
      const [rows] = await db.query(
        `SELECT id, ${tenantSql} AS tenant_id, CAST(\`${col.name}\` AS CHAR) AS value FROM \`${table}\` WHERE \`${col.name}\` LIKE '%top4top.%'`);
      for (const row of rows) {
        const urls = findUrls(row.value);
        if (!urls.length) notes.push(`${table}.${col.name} ${row.id}: mentions top4top but holds no address this tool can read — left alone`);
        else found.push({ table, column: col.name, id: row.id, tenant: row.tenant_id, value: row.value, urls });
      }
    }
  }

  const unique = new Map(); // key -> { url, tenant, kind }
  for (const f of found) for (const url of f.urls) {
    const kind = kindFor(f.table, f.column);
    unique.set(`${f.tenant}|${kind}|${url}`, { url, tenant: f.tenant, kind });
  }
  const perColumn = {};
  for (const f of found) perColumn[`${f.table}.${f.column}`] = (perColumn[`${f.table}.${f.column}`] || 0) + 1;
  console.log(`rows holding a top4top address: ${found.length}; distinct pictures to move: ${new Set([...unique.values()].map(u => u.url)).size}`);
  console.table(Object.entries(perColumn).map(([place, rows]) => ({ place, rows })));
  for (const note of notes) console.log(`note: ${note}`);
  if (!found.length || !apply) {
    if (found.length) console.log('\ndry run -- nothing written. Run again with --apply to move them.');
    await db.end();
    return 0;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.resolve(`top4top-backup-${stamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(found.map(({ table, column, id, value }) => ({ table, column, id, value })), null, 1), { mode: 0o600 });
  console.log(`old values saved: ${backup}`);

  const moved = new Map();   // key -> new address
  const failures = [];
  const entries = [...unique.entries()];
  for (let i = 0; i < entries.length; i += 3) {
    await Promise.all(entries.slice(i, i + 3).map(async ([key, { url, tenant, kind }]) => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const raw = await download(url);
          // Some of them are huge TIFFs named .jpg: sharp reads what the extension claims not to be.
          const webp = await sharp(raw, { failOn: 'error', limitInputPixels: 100_000_000 })
            .rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
          const stored = await storeMediaImage({
            tenantId: tenant, dataUrl: `data:image/webp;base64,${webp.toString('base64')}`, kind,
            maxPx: kind === 'photo' ? photoPx : coverPx, quality: kind === 'photo' ? photoQuality : coverQuality,
          });
          moved.set(key, stored.url);
          console.log(`ok   ${url} -> ${stored.url} (${Math.round(stored.size / 1024)} KB)`);
          return;
        } catch (error) {
          if (attempt === 3) { failures.push({ url, reason: error.message }); console.error(`FAIL ${url}: ${error.message}`); }
        }
      }
    }));
  }
  fs.writeFileSync(path.resolve(`top4top-map-${stamp}.json`), JSON.stringify(Object.fromEntries(
    [...moved.entries()].map(([key, to]) => [unique.get(key).url, to])), null, 1), { mode: 0o600 });

  const touched = new Set();
  let updated = 0;
  let leftAlone = 0;
  for (const f of found) {
    const kind = kindFor(f.table, f.column);
    const replacements = {};
    for (const url of f.urls) { const to = moved.get(`${f.tenant}|${kind}|${url}`); if (to) replacements[url] = to; }
    if (!Object.keys(replacements).length) continue;
    const next = replaceUrls(f.value, replacements);
    if (next === f.value) continue;
    await db.query(`UPDATE \`${f.table}\` SET \`${f.column}\` = ? WHERE id = ? AND CAST(\`${f.column}\` AS CHAR) = ?`, [next, f.id, f.value]);
    // affectedRows counts matches, not changes: what really happened is read back below.
    const [[row]] = await db.query(`SELECT CAST(\`${f.column}\` AS CHAR) AS value FROM \`${f.table}\` WHERE id = ?`, [f.id]);
    if (row && row.value === next) { updated++; touched.add(`${f.table}.${f.column}`); } else leftAlone++;
  }
  console.log(`\nrows rewritten: ${updated}; edited meanwhile, left alone: ${leftAlone}; pictures that could not be moved: ${failures.length}`);
  for (const place of touched) {
    const [table, column] = place.split('.');
    const [[{ n }]] = await db.query(`SELECT COUNT(*) n FROM \`${table}\` WHERE \`${column}\` LIKE '%top4top.%'`);
    console.log(`still holding top4top in ${place}: ${n}`);
  }
  if (failures.length) console.log('\nnot moved (still at their old address):\n' + failures.map(f => `  ${f.url}  (${f.reason})`).join('\n'));
  await db.end();
  return failures.length || leftAlone ? 2 : 0;
}

module.exports = { findUrls, replaceUrls, skipTable, kindFor, parseArgs };

if (require.main === module) main().then(code => process.exit(code), error => { console.error(error); process.exit(1); });
