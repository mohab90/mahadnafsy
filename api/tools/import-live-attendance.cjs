#!/usr/bin/env node
'use strict';

/**
 * 29 Nov 2026, the owner: the attendance of the lives, from his Google Sheet (a tab per course: name, number, course).
 *
 *   node tools/import-live-attendance.cjs                          # report: every tab's counts, the lives on the system, and the review CSV; writes nothing
 *   node tools/import-live-attendance.cjs --map=<tab>:<live id> …  # the same for these tabs, each on its live (repeat --map)
 *   node tools/import-live-attendance.cjs --create=<tab>:<course id> …  # the tab has no live: an ENDED one is made for the course (no notice goes out; its day is the day of
 *                                                                  # the recording and it says so). Run again, the same live is found, not made twice.
 *                                                                  # a track's tab is given once per course of the track (30 Nov 2026).
 *   … --apply                                                      # records them; a JSON of the rows added is written first, for the undo
 *   --file=<book.xlsx>                                             # a downloaded copy instead of the sheet on Google
 *
 * A row is recorded only when its number is ONE client's and the names agree — spelt alike, the same name in Latin letters
 * (مريم / Mariam), one letter apart, or two of its words: a number shared by a family, or another person's name, goes to the review CSV for a person. Attendance also keeps the client off the «جديد» notices of the same course's next lives (lib/liveStreams.js), so a tab on the wrong live is not harmless.
 * Reads the .env beside it; DEFAULT_TENANT_ID picks the tenant.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const API_ROOT = path.join(__dirname, '..');
const { toIdentity } = require(path.join(API_ROOT, 'lib', 'phoneNumber.js'));
const { transliterateArabicName } = require(path.join(API_ROOT, 'lib', 'englishNameAuto.js'));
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

/** A name's words as sounds: Arabic put in Latin letters, then the consonants alone, so «ساره مصطفي» and «Sara mostafa» are the same words. */
const soundsOf = name => {
  const text = String(name || '').replace(/عبد\s+ال/g, 'عبدال').trim();
  // A Latin «g» is ج or the غ of «gh»; «ph», «ou» and doubled letters are spellings, not sounds.
  const latin = /[\u0600-\u06FF]/.test(text) ? text.split(/\s+/).map(word => transliterateArabicName(word)).join(' ') : text;
  return latin.toLowerCase().replace(/[^a-z ]/g, '').split(/\s+/).filter(word => word.length > 1)
    .map(word => word.replace(/ph/g, 'f').replace(/gh|j/g, 'g').replace(/sh|ch/g, '$').replace(/th|z|dh/g, 'z').replace(/kh|ck|q|c/g, 'k').replace(/[aeiouywh]/g, '').replace(/(.)\1+/g, '$1')).filter(Boolean);
};
const oneApart = (a, b) => {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length < 4 || long.length - short.length > 1) return false;
  let i = 0; while (i < short.length && short[i] === long[i]) i += 1;
  if (short.length < long.length) return short.slice(i) === long.slice(i + 1);
  return short.slice(i + 1) === long.slice(i + 1) || (short[i] === long[i + 1] && short[i + 1] === long[i] && short.slice(i + 2) === long.slice(i + 2));
};
/** Whether two names on ONE number are the same person's. */
function sameName(rawTyped, rawHeld) {
  const [typed, held] = [rawTyped, rawHeld].map(name => String(name || '').replace(/["\t]/g, ' ').replace(/چ/g, 'ج').trim().replace(/^(دكتور[هة]?|د\/|dr\.?)\s+/i, ''));
  if (!held) return false;
  if (firstName(typed) === firstName(held) || oneApart(firstName(typed), firstName(held))) return true;
  const a = soundsOf(typed); const b = soundsOf(held);
  if (a.length && b.length && a[0] === b[0] && a[0].length >= 2) return true;
  // One-consonant first names (هبه، علا، ولاء) and nicknames: the family words decide.
  const first = name => (/[؀-ۿ]/.test(name) ? transliterateArabicName(name) : String(name)).trim().toLowerCase().replace(/^[aeiou]/, 'a')[0];
  if (first(typed) !== first(held)) return false;
  return a.filter(word => word.length >= 2 && b.includes(word)).length >= 2
    || (a.length > 1 && b.length > 1 && a[0] === b[0] && a.slice(1).some(word => word.length >= 2 && b.slice(1).includes(word)));
}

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
    else if (![found[0].name, found[0].name_ar].some(name => sameName(row.A, name))) review.push({ row, why: 'الرقم مطابق والاسم مختلف', clients: found });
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
  const pairs = name => args(name).map(pair => [pair.slice(0, pair.lastIndexOf(':')).trim(), pair.slice(pair.lastIndexOf(':') + 1).trim()]);
  /** tab → the lives its rows are recorded on. */
  const map = new Map();
  const put = (tab, live) => map.set(tab, [...new Set([...(map.get(tab) || []), live])]);
  for (const [tab, live] of pairs('map')) put(tab, live);
  // One live per course, always the same id: a second run finds it.
  const create = pairs('create');
  const createdCourses = [...new Set(create.map(([, course]) => course))];
  const liveOf = course => `sheet-${require('crypto').createHash('sha256').update(`${TENANT}|${course}`).digest('hex').slice(0, 30)}`;
  for (const [tab, course] of create) put(tab, liveOf(course));
  if (APPLY && !map.size) throw new Error('--apply محتاج --map أو --create لكل تاب هيتسجل');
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
    for (const [, id] of pairs('map')) if (!lives.some(live => live.id === id)) throw new Error(`مفيش لايف رقمه ${id}`);
    const [named] = createdCourses.length ? await db.query("SELECT id, COALESCE(NULLIF(title_ar, ''), title) AS title FROM courses WHERE tenant_id=? AND deleted_at IS NULL AND id IN (?)", [TENANT, createdCourses]) : [[]];
    const courseTitle = new Map(named.map(course => [String(course.id), course.title]));
    for (const course of createdCourses) if (!courseTitle.has(course)) throw new Error(`مفيش كورس رقمه ${course}`);
    // Every client, compared by the number's identity: one stored in another spelling is found, and a number two people hold is seen to be two people's.
    const [clients] = await db.query('SELECT id, name, name_ar, phone, phone2 FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL', [TENANT]);
    const review = [];
    const add = [];
    for (const tab of tabs.filter(item => !map.size || map.has(item.name))) {
      const result = matchTab(tab.rows, clients);
      console.log(`${tab.name}: ${tab.rows.filter(row => row.A).length} سطر — هيتسجل ${result.matched.length} — للمراجعة ${result.review.length}${map.has(tab.name) ? ` — على ${map.get(tab.name).length} لايف` : ''}`);
      review.push(...result.review.map(item => [tab.name, item.row.A, item.row.B || '', item.why, item.clients.map(client => client.name).join(' / ')]));
      for (const [, course] of create.filter(([name]) => name === tab.name)) {
        const ids = result.matched.map(item => item.client.id);
        const [[held]] = ids.length ? await db.query("SELECT COUNT(DISTINCT subscriber_id) AS n FROM enrollments WHERE tenant_id=? AND course_id=? AND status='active' AND subscriber_id IN (?)", [TENANT, course, ids]) : [[{ n: 0 }]];
        console.log(`    ← ${courseTitle.get(course)}: ${held.n} من ${ids.length} اشتراكهم شغال في الكورس`);
      }
      for (const stream of map.get(tab.name) || []) add.push(...result.matched.map(({ client }) => ({ stream, subscriber: client.id })));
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
    const made = [];
    for (const course of createdCourses) {
      const [done] = await db.query(
        `INSERT IGNORE INTO live_streams (id, tenant_id, title, instructor_name, scheduled_at, ended_at, stream_url, visibility, target_course_ids_json, status, description)
         VALUES (?, ?, ?, 'غير محدد', NOW(), NOW(), '', 'COURSE_SUBSCRIBERS', ?, 'ENDED', 'حضور سابق اتسجل من الشيت — التاريخ هو يوم التسجيل مش يوم اللايف')`,
        [liveOf(course), TENANT, `حضور سابق — ${courseTitle.get(course)}`.slice(0, 500), JSON.stringify([course])]);
      if (done.affectedRows) made.push(liveOf(course));
    }
    const [have] = await db.query('SELECT stream_id, subscriber_id FROM live_stream_attendance WHERE tenant_id=? AND stream_id IN (?) FOR UPDATE', [TENANT, [...map.values()].flat()]);
    const held = new Set(have.map(row => `${row.stream_id}|${row.subscriber_id}`));
    const rows = [...new Map(add.filter(item => !held.has(`${item.stream}|${item.subscriber}`)).map(item => [`${item.stream}|${item.subscriber}`, { id: uuidv4(), ...item }])).values()];
    const undo = path.join(process.cwd(), `live-attendance-added-${stamp}.json`);
    fs.writeFileSync(undo, JSON.stringify({ lives: made, attendance: rows }, null, 1));
    for (const row of rows) {
      await db.query("INSERT INTO live_stream_attendance (id, tenant_id, stream_id, subscriber_id, via, joined_at) SELECT ?, ?, id, ?, 'sheet', scheduled_at FROM live_streams WHERE id=? AND tenant_id=?", [row.id, TENANT, row.subscriber, row.stream, TENANT]);
    }
    await db.commit();
    console.log(`\nاتعمل ${made.length} لايف واتسجل ${rows.length} حضور (${add.length - rows.length} كانوا متسجلين أو مكررين). اللي اتضاف: ${undo}`);
  } finally { await db.end(); }
}

module.exports = { firstName, matchTab, readWorkbook, sameName };
if (require.main === module) main().catch(error => { console.error(error.message); process.exit(1); });
