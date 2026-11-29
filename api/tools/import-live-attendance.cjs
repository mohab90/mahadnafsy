#!/usr/bin/env node
'use strict';

/**
 * 29 Nov 2026, the owner: the attendance of the lives, from his Google Sheet (a tab per course: name, number, course).
 *
 *   node tools/import-live-attendance.cjs                          # report: every tab's counts, the lives on the system, and the review CSV; writes nothing
 *   node tools/import-live-attendance.cjs --map=<tab>:<live id> …  # the same for these tabs, each on its live (repeat --map)
 *   … --apply                                                      # records them; a JSON of the rows added is written first, for the undo
 *   --file=<book.xlsx>                                             # a downloaded copy instead of the sheet on Google
 *
 * A row is recorded only when its number is ONE client's and the first names agree: a number shared by a family, or a name that differs, goes to the review CSV for a
 * person. Attendance also keeps the client off the «جديد» notices of the same course's next lives (lib/liveStreams.js), so a tab on the wrong live is not harmless.
 * Reads the .env beside it; DEFAULT_TENANT_ID picks the tenant.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const API_ROOT = path.join(__dirname, '..');
const { matchingSpellings, toIdentity } = require(path.join(API_ROOT, 'lib', 'phoneNumber.js'));
const { uuidv4 } = require(path.join(API_ROOT, 'lib', 'id.js'));

const SHEET = '1kJoOL7ISOiJosIsbH2tDXhhFJA85gr1hPRvBzChfgUw';

/** [{ name, rows: [{ A, B, C… }] }] of an .xlsx. */
function readWorkbook(bytes) {
  const files = {};
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('الملف مش xlsx — اتأكد إن الشيت متشارك باللينك');
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [method, size, nameLength, extra, comment, offset] = [bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30), bytes.readUInt16LE(at + 32), bytes.readUInt32LE(at + 42)];
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    const raw = bytes.subarray(start, start + size);
    files[bytes.toString('utf8', at + 46, at + 46 + nameLength)] = (method ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    at += 46 + nameLength + extra + comment;
  }
  const plain = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const texts = xml => plain([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(match => match[1]).join(''));
  const shared = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(match => texts(match[1]));
  const attr = (tag, name) => (new RegExp(`${name}="([^"]*)"`).exec(tag) || [])[1];
  const targets = new Map([...files['xl/_rels/workbook.xml.rels'].matchAll(/<Relationship [^>]*>/g)].map(match => [attr(match[0], 'Id'), attr(match[0], 'Target')]));
  return [...files['xl/workbook.xml'].matchAll(/<sheet [^>]*>/g)].map(match => ({
    name: plain(attr(match[0], 'name')).trim(),
    rows: [...files[`xl/${targets.get(attr(match[0], 'r:id')).replace(/^\/xl\//, '')}`].matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map(row => Object.fromEntries(
      [...row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(cell => {
        const value = /<v>([\s\S]*?)<\/v>/.exec(cell[3] || '');
        return [cell[1], (value ? (attr(cell[2], ' t') === 's' ? shared[Number(value[1])] : plain(value[1])) : texts(cell[3] || '')).trim()];
      }).filter(([, value]) => value))),
  }));
}

const firstName = name => String(name || '').trim().split(/\s+/)[0].replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[ً-ْـ]/g, '');
/** The numbers of a cell: a sheet keeps a number typed as one in exponent form (1.012345678E9), and a person types two with a slash between. */
function numbersOf(raw) {
  const text = String(raw || '').replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).trim();
  if (/^\d(?:\.\d+)?E\+?\d+$/i.test(text)) return [Number(text).toFixed(0)];
  return text.split(/[\\/،,]/).map(part => part.replace(/[^\d+]/g, '')).filter(part => part.length >= 8);
}
const identitiesOf = raw => [...new Set(numbersOf(raw).map(number => toIdentity(number)).filter(identity => identity && identity.length >= 8))];

/** What becomes of one tab's rows: { matched: [{ row, client }], review: [{ row, why, clients }] }. `clients`: [{ id, name, name_ar, phone, phone2 }]. */
function matchTab(rows, clients) {
  const bySpelling = new Map();
  for (const client of clients) {
    for (const phone of [client.phone, client.phone2].map(value => value && toIdentity(value)).filter(Boolean)) {
      bySpelling.set(phone, [...new Set([...(bySpelling.get(phone) || []), client])]);
    }
  }
  const matched = new Map();
  const review = [];
  for (const row of rows.filter(item => item.A)) {
    const identities = identitiesOf(row.B);
    const found = identities.length ? [...new Set(identities.flatMap(identity => bySpelling.get(identity) || []))] : null;
    if (found === null) review.push({ row, why: 'من غير رقم صالح', clients: [] });
    else if (!found.length) review.push({ row, why: 'الرقم مش لعميل على السيستم', clients: [] });
    else if (found.length > 1) review.push({ row, why: 'الرقم لأكتر من عميل', clients: found });
    else if (![found[0].name, found[0].name_ar].some(name => firstName(name) === firstName(row.A))) review.push({ row, why: 'الرقم مطابق والاسم مختلف', clients: found });
    else matched.set(found[0].id, { row, client: found[0] });
  }
  return { matched: [...matched.values()], review };
}

async function main() {
  require('dotenv').config({ path: path.join(API_ROOT, '.env') });
  const mysql = require('mysql2/promise');
  const APPLY = process.argv.includes('--apply');
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const args = name => process.argv.filter(value => value.startsWith(`--${name}=`)).map(value => value.slice(name.length + 3));
  const map = new Map(args('map').map(pair => [pair.slice(0, pair.lastIndexOf(':')).trim(), pair.slice(pair.lastIndexOf(':') + 1).trim()]));
  if (APPLY && !map.size) throw new Error('--apply محتاج --map=<تاب>:<لايف> لكل تاب هيتسجل');
  let bytes;
  if (args('file')[0]) bytes = fs.readFileSync(args('file')[0]);
  else {
    const response = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET}/export?format=xlsx`, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`الشيت ماتقراش (${response.status})`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  const tabs = readWorkbook(bytes);
  for (const name of map.keys()) if (!tabs.some(tab => tab.name === name)) throw new Error(`مفيش تاب اسمه «${name}»`);
  const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  try {
    const [lives] = await db.query("SELECT id, title, DATE_FORMAT(scheduled_at, '%Y-%m-%d') AS day, status, target_course_ids_json AS courses FROM live_streams WHERE tenant_id=? ORDER BY scheduled_at DESC", [TENANT]);
    for (const id of map.values()) if (!lives.some(live => live.id === id)) throw new Error(`مفيش لايف رقمه ${id}`);
    const spellings = [...new Set(tabs.flatMap(tab => tab.rows).flatMap(row => identitiesOf(row.B)).flatMap(phone => [phone, ...matchingSpellings(phone)]))];
    const [clients] = await db.query('SELECT id, name, name_ar, phone, phone2 FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND (phone IN (?) OR phone2 IN (?))', [TENANT, spellings, spellings]);
    const review = [];
    const add = [];
    for (const tab of tabs.filter(item => !map.size || map.has(item.name))) {
      const result = matchTab(tab.rows, clients);
      console.log(`${tab.name}: ${tab.rows.filter(row => row.A).length} سطر — هيتسجل ${result.matched.length} — للمراجعة ${result.review.length}${map.has(tab.name) ? ` — على لايف ${map.get(tab.name)}` : ''}`);
      review.push(...result.review.map(item => [tab.name, item.row.A, item.row.B || '', item.why, item.clients.map(client => client.name).join(' / ')]));
      if (map.has(tab.name)) add.push(...result.matched.map(({ client }) => ({ stream: map.get(tab.name), subscriber: client.id })));
    }
    const csv = [['التاب', 'الاسم في الشيت', 'الرقم', 'السبب', 'العميل على السيستم'], ...review].map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const file = path.join(process.cwd(), `live-attendance-review-${stamp}.csv`);
    fs.writeFileSync(file, `﻿${csv}`);
    console.log(`\nللمراجعة: ${review.length} سطر في ${file}`);
    if (!map.size) {
      console.log('\nاللايفات على السيستم:');
      const [courses] = await db.query("SELECT id, COALESCE(NULLIF(title_ar, ''), title) AS title FROM courses WHERE tenant_id=?", [TENANT]);
      const titles = new Map(courses.map(course => [String(course.id), course.title]));
      const coursesOf = live => { try { return (JSON.parse(live.courses || '[]') || []).map(id => titles.get(String(id)) || id).join('، '); } catch { return ''; } };
      for (const live of lives) console.log(`  ${live.id} | ${live.day} | ${live.status} | ${live.title} | ${coursesOf(live) || 'كل المشتركين'}`);
    }
    if (!APPLY) { console.log('\nتقرير بس — مفيش حاجة اتكتبت.'); return; }
    await db.beginTransaction();
    const [have] = await db.query('SELECT stream_id, subscriber_id FROM live_stream_attendance WHERE tenant_id=? AND stream_id IN (?) FOR UPDATE', [TENANT, [...map.values()]]);
    const held = new Set(have.map(row => `${row.stream_id}|${row.subscriber_id}`));
    const rows = [...new Map(add.filter(item => !held.has(`${item.stream}|${item.subscriber}`)).map(item => [`${item.stream}|${item.subscriber}`, { id: uuidv4(), ...item }])).values()];
    const undo = path.join(process.cwd(), `live-attendance-added-${stamp}.json`);
    fs.writeFileSync(undo, JSON.stringify(rows, null, 1));
    for (const row of rows) {
      await db.query("INSERT INTO live_stream_attendance (id, tenant_id, stream_id, subscriber_id, via, joined_at) SELECT ?, ?, id, ?, 'sheet', scheduled_at FROM live_streams WHERE id=? AND tenant_id=?", [row.id, TENANT, row.subscriber, row.stream, TENANT]);
    }
    await db.commit();
    console.log(`\nاتسجل ${rows.length} حضور (${add.length - rows.length} كانوا متسجلين أو مكررين). اللي اتضاف: ${undo}`);
  } finally { await db.end(); }
}

module.exports = { firstName, matchTab, readWorkbook };
if (require.main === module) main().catch(error => { console.error(error.message); process.exit(1); });
