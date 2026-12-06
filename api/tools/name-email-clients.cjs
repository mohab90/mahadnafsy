#!/usr/bin/env node
'use strict';
// Clients whose name is their e-mail («…@mahad.com») are given the name their lead carries (6 Dec 2026 report, U17: they were listed by mailbox in the reports, the late
// payers among them). The lead is the one with the same phone; a client whose leads disagree on the name, or who has none, is listed for a person and not touched.
// Run on the server:  node api/tools/name-email-clients.cjs [tenant-id]   (lists, writes nothing)      … --apply   (writes; the old names are kept in a JSON beside it)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const isEmail = name => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(name ?? '').trim());

/** clients: [{ id, name, phone_digits }], leads: [{ name, phone_digits }] → { rename: [{ id, was, now }], unsure: [{ id, was, names }] }. */
function plan(clients, leads) {
  const namesByPhone = new Map();
  for (const lead of leads) {
    const name = String(lead.name ?? '').trim().replace(/\s+/g, ' ');
    if (!lead.phone_digits || !name || isEmail(name)) continue;
    if (!namesByPhone.has(lead.phone_digits)) namesByPhone.set(lead.phone_digits, new Set());
    namesByPhone.get(lead.phone_digits).add(name);
  }
  const rename = []; const unsure = [];
  for (const client of clients) {
    if (!isEmail(client.name)) continue;
    const names = [...(namesByPhone.get(client.phone_digits) || [])];
    if (names.length === 1) rename.push({ id: client.id, was: client.name, now: names[0] });
    else unsure.push({ id: client.id, was: client.name, names });
  }
  return { rename, unsure };
}

async function main() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [clients] = await conn.query("SELECT id, name, phone_digits FROM subscribers WHERE tenant_id = ? AND name LIKE '%@%' FOR UPDATE", [TENANT]);
    const phones = [...new Set(clients.map(c => c.phone_digits).filter(Boolean))];
    const [leads] = phones.length ? await conn.query('SELECT name, phone_digits FROM leads WHERE tenant_id = ? AND phone_digits IN (?)', [TENANT, phones]) : [[]];
    const { rename, unsure } = plan(clients, leads);
    console.log(`${clients.length} clients named by e-mail: ${rename.length} take their lead's name, ${unsure.length} for a person.`);
    for (const row of rename) console.log(`   ${row.id}  «${row.was}» ← «${row.now}»`);
    for (const row of unsure) console.log(`   ?  ${row.id}  «${row.was}»  ${row.names.length ? 'leads disagree: ' + row.names.join(' / ') : 'no lead with this phone'}`);
    if (!APPLY || !rename.length) { await conn.rollback(); if (!APPLY) console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    for (const row of rename) await conn.query('UPDATE subscribers SET name = ? WHERE id = ? AND tenant_id = ? AND name = ?', [row.now, row.id, TENANT, row.was]);
    const file = path.join(process.cwd(), `email-names-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(rename));
    await conn.commit();
    console.log(`Written: ${rename.length} clients. The old names: ${file}`);
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
}

if (require.main === module) main().then(() => pool.end()).catch(error => { console.error(error.message); process.exitCode = 1; return pool.end(); });
module.exports = { plan };
