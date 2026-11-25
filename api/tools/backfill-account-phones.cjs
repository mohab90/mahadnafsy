#!/usr/bin/env node
'use strict';

/**
 * Site accounts with no phone (S11, review of 25 Nov 2026) — «الدخول بالرقم بيفشل لحساب أنشأه المكتب».
 *
 * Sign-in by number reads users.phone. An account the desk made before 25 Nov (enrollment-welcome, or a password given to a client) was
 * written without it, so the client types their number and is told it is unknown. The code now writes the number from now on
 * (routes/admin/subscribers.js); this fills it in for the accounts that exist.
 *
 *   node tools/backfill-account-phones.cjs            # the report; nothing is written
 *   node tools/backfill-account-phones.cjs --apply    # fill users.phone
 *
 * An account is filled only when ALL hold:
 *   - users.phone is empty,
 *   - a live client record holds it (subscribers.firebase_uid = users.id) and that client has a plausible number,
 *   - no other account already holds that number (users.phone is unique per institute), and no other account in this run would get the same one.
 * What it does NOT do: it never sets phone_verified_at. The number came from the desk's file, not from a code the client received, and a
 * verified number is what ties a new account to an old client's file (lib/subscriberIdentity.js, F21) — so these numbers sign the client in
 * but prove nothing; the client proves it the first time they ask for the WhatsApp code.
 *
 * --apply writes a JSON backup of every users row it touches first (id, phone before) and only updates a row still empty. The skipped
 * accounts (number held elsewhere, two accounts for one number, no usable number) go to a CSV. Writes no audit events: the backup is the record.
 * Reads the .env beside it.
 */

const fs = require('fs');
const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');
const { toIdentity, isPlausible, completeForBranch } = require(path.join(API_ROOT, 'lib', 'phoneNumber.js'));

const APPLY = process.argv.includes('--apply');
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const csv = rows => rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });

  const [accounts] = await db.query(
    `SELECT u.id AS user_id, u.email, s.id AS client_id, s.name, s.phone AS client_phone, s.branch
       FROM users u
       JOIN subscribers s ON s.firebase_uid = u.id AND s.tenant_id = u.tenant_id AND s.deleted_at IS NULL
      WHERE u.tenant_id = ? AND u.is_active = 1 AND (u.phone IS NULL OR u.phone = '')
        AND s.phone IS NOT NULL AND s.phone <> ''
      ORDER BY s.created_at ASC`, [TENANT]);
  const [[empty]] = await db.query("SELECT COUNT(*) AS n FROM users WHERE tenant_id = ? AND is_active = 1 AND (phone IS NULL OR phone = '')", [TENANT]);
  const [held] = await db.query("SELECT phone FROM users WHERE tenant_id = ? AND phone IS NOT NULL AND phone <> ''", [TENANT]);
  const taken = new Set(held.map(row => row.phone));

  const fill = [];
  const skipped = [];
  for (const account of accounts) {
    const identity = toIdentity(completeForBranch(account.client_phone, account.branch) || account.client_phone);
    if (!isPlausible(identity)) { skipped.push({ ...account, why: 'client number not usable' }); continue; }
    if (taken.has(identity)) { skipped.push({ ...account, identity, why: 'number held by another account (or by an earlier one in this run)' }); continue; }
    taken.add(identity);
    fill.push({ ...account, identity });
  }

  console.log(`accounts with no phone ................ ${empty.n}`);
  console.log(`  of them tied to a client with a number ${accounts.length}`);
  console.log(`  will be filled ...................... ${fill.length}${APPLY ? '' : '  (dry run: nothing written)'}`);
  console.log(`  skipped ............................. ${skipped.length}`);
  for (const row of fill.slice(0, 8)) console.log(`    ${String(row.name || '').slice(0, 24).padEnd(24)} ${String(row.email || '').padEnd(32)} -> ${row.identity}`);
  fs.writeFileSync(`account-phones-skipped-${stamp}.csv`, `﻿${csv([['user_id', 'email', 'client_id', 'client_name', 'client_phone', 'why'], ...skipped.map(r => [r.user_id, r.email, r.client_id, r.name, r.client_phone, r.why])])}`);
  console.log(`skipped list: account-phones-skipped-${stamp}.csv`);
  if (!APPLY || !fill.length) { await db.end(); return; }

  const backup = `backfill-account-phones-backup-${stamp}.json`;
  fs.writeFileSync(backup, JSON.stringify(fill.map(row => ({ user_id: row.user_id, phone_before: null, phone_after: row.identity })), null, 1));
  console.log(`backup: ${backup}`);
  let written = 0;
  for (const row of fill) {
    try {
      const [result] = await db.query(
        "UPDATE users SET phone = ? WHERE id = ? AND tenant_id = ? AND (phone IS NULL OR phone = '')", [row.identity, row.user_id, TENANT]);
      written += result.affectedRows;
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      console.log(`  skipped ${row.user_id}: the number was taken meanwhile`);
    }
  }
  const [[after]] = await db.query(`SELECT COUNT(*) AS n FROM users WHERE tenant_id = ? AND id IN (${fill.map(() => '?').join(',')}) AND phone IS NOT NULL AND phone <> ''`, [TENANT, ...fill.map(r => r.user_id)]);
  console.log(`filled: ${written} (re-counted with a SELECT: ${after.n} of ${fill.length} now carry a number)`);
  await db.end();
})().catch(error => { console.error(error.message); process.exit(1); });
