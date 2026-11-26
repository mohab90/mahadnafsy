#!/usr/bin/env node
'use strict';

/**
 * S8 (review of 25 Nov 2026) — «تذكرة لحساب QA + 5 حسابات اختبار في الإنتاج». READ-ONLY: a read-only transaction, only SELECTs; it lists, it never deletes or changes.
 *
 *   node tools/list-test-accounts.cjs                 # the report on screen
 *   node tools/list-test-accounts.cjs --csv           # and test-accounts-<time>.csv beside you, for the owner to go through
 *   node tools/list-test-accounts.cjs --extra=زبون_تجربة,xyz   # more words to look for
 *
 * What looks like a test or QA record: an e-mail on a throw-away or example domain (example.com, test.com, mailinator…), or a name / e-mail / ticket subject containing
 * qa, test, demo, dummy, fake, تجربة, تجريبي, اختبار, تست. Looked for in: site accounts (users), clients (subscribers), staff, leads, and support tickets.
 * A match is a CANDIDATE, not a verdict: the owner reads the list and decides; each row says how much real activity hangs on it (payments, enrolments, tickets), so
 * a test account that has paid money is not mistaken for an empty one.
 * Reads the .env beside it.
 */

const fs = require('fs');
const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');

const CSV = process.argv.includes('--csv');
const EXTRA = ((process.argv.find(item => item.startsWith('--extra=')) || '').slice(8)).split(',').map(word => word.trim()).filter(Boolean);
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const WORDS = ['qa', 'test', 'demo', 'dummy', 'fake', 'تجربة', 'تجريبي', 'تجريبى', 'اختبار', 'تست', ...EXTRA];
const DOMAINS = ['example.com', 'example.org', 'example.test', 'test.com', 'test.test', 'mailinator.com', 'yopmail.com', 'tempmail.com', 'guerrillamail.com', 'perf.test', 'qa.local'];
// qa and test inside a longer Latin word (quality, latest, contest) are not meant: Latin words match on word edges, Arabic ones anywhere.
const wordPattern = word => (/^[a-z]+$/i.test(word) ? `(^|[^a-z])${word}([^a-z]|$)` : word);
const WORDS_REGEXP = `(${WORDS.map(wordPattern).join('|')})`;
const DOMAIN_REGEXP = `@(${DOMAINS.map(domain => domain.replace(/\./g, '[.]')).join('|')})$`;

const csv = rows => rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  await db.query('SET SESSION TRANSACTION READ ONLY');
  const out = [['kind', 'id', 'name', 'email', 'phone', 'created_at', 'activity', 'why']];
  const section = (title, rows) => {
    console.log(`\n${title}: ${rows.length}`);
    for (const row of rows.slice(0, 60)) console.log(`   ${String(row[2] || '').slice(0, 26).padEnd(26)} ${String(row[3] || '').padEnd(34)} ${String(row[6] || '').padEnd(34)} ${row[7]}`);
    if (rows.length > 60) console.log(`   … and ${rows.length - 60} more (all of them are in the CSV with --csv)`);
    out.push(...rows);
  };
  const why = row => [row.email_hit ? 'e-mail/domain' : '', row.name_hit ? 'name' : ''].filter(Boolean).join(' + ');
  const anyOf = (nameCol, emailCol) => `(${nameCol} REGEXP ? OR ${emailCol} REGEXP ? OR ${emailCol} REGEXP ?)`;

  console.log(`Test / QA candidates — tenant ${TENANT} (read-only; nothing is changed)`);

  const [users] = await db.query(
    `SELECT u.id, u.name, u.email, u.phone, u.created_at, u.role,
            (u.email REGEXP ?) AS email_hit, (u.name REGEXP ? OR u.email REGEXP ?) AS name_hit,
            (SELECT COUNT(*) FROM subscribers s WHERE s.tenant_id = u.tenant_id AND s.firebase_uid = u.id AND s.deleted_at IS NULL) AS clients,
            (SELECT COUNT(*) FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
               WHERE s.tenant_id = u.tenant_id AND s.firebase_uid = u.id AND p.deleted_at IS NULL) AS payments
       FROM users u WHERE u.tenant_id = ? AND ${anyOf('u.name', 'u.email')} ORDER BY u.created_at DESC`,
    [DOMAIN_REGEXP, WORDS_REGEXP, WORDS_REGEXP, TENANT, WORDS_REGEXP, WORDS_REGEXP, DOMAIN_REGEXP]);
  section('site accounts (users)', users.map(row => ['user', row.id, row.name, row.email, row.phone, row.created_at, `role ${row.role}, clients ${row.clients}, payments ${row.payments}`, why(row)]));

  const [clients] = await db.query(
    `SELECT s.id, s.name, s.email, s.phone, s.created_at, (s.email REGEXP ?) AS email_hit, (s.name REGEXP ? OR s.email REGEXP ?) AS name_hit,
            (SELECT COUNT(*) FROM payments p WHERE p.tenant_id = s.tenant_id AND p.subscriber_id = s.id AND p.deleted_at IS NULL) AS payments,
            (SELECT COUNT(*) FROM enrollments e WHERE e.tenant_id = s.tenant_id AND e.subscriber_id = s.id) AS enrolments
       FROM subscribers s WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND ${anyOf('s.name', 's.email')} ORDER BY s.created_at DESC`,
    [DOMAIN_REGEXP, WORDS_REGEXP, WORDS_REGEXP, TENANT, WORDS_REGEXP, WORDS_REGEXP, DOMAIN_REGEXP]);
  section('clients (subscribers)', clients.map(row => ['client', row.id, row.name, row.email, row.phone, row.created_at, `payments ${row.payments}, enrolments ${row.enrolments}`, why(row)]));

  const [staff] = await db.query(
    `SELECT id, name, email, phone, role, is_active, joined_at, (email REGEXP ?) AS email_hit, (name REGEXP ? OR email REGEXP ?) AS name_hit
       FROM staff WHERE tenant_id = ? AND deleted_at IS NULL AND ${anyOf('name', 'email')} ORDER BY joined_at DESC`,
    [DOMAIN_REGEXP, WORDS_REGEXP, WORDS_REGEXP, TENANT, WORDS_REGEXP, WORDS_REGEXP, DOMAIN_REGEXP]);
  section('staff', staff.map(row => ['staff', row.id, row.name, row.email, row.phone, row.joined_at, `role ${row.role}, ${row.is_active ? 'active' : 'inactive'}`, why(row)]));

  const [leads] = await db.query(
    `SELECT id, name, email, phone, created_at, status, (email REGEXP ?) AS email_hit, (name REGEXP ? OR email REGEXP ?) AS name_hit
       FROM leads WHERE tenant_id = ? AND ${anyOf('name', 'email')} ORDER BY created_at DESC LIMIT 500`,
    [DOMAIN_REGEXP, WORDS_REGEXP, WORDS_REGEXP, TENANT, WORDS_REGEXP, WORDS_REGEXP, DOMAIN_REGEXP]);
  section('leads', leads.map(row => ['lead', row.id, row.name, row.email, row.phone, row.created_at, `status ${row.status}`, why(row)]));

  const [tickets] = await db.query(
    `SELECT t.id, t.subject, t.status, t.created_at, s.name AS client_name, s.email AS client_email,
            (s.email REGEXP ?) AS email_hit, (t.subject REGEXP ? OR s.name REGEXP ? OR s.email REGEXP ?) AS name_hit
       FROM support_tickets t LEFT JOIN subscribers s ON s.id = t.subscriber_id AND s.tenant_id = t.tenant_id
      WHERE t.tenant_id = ? AND t.deleted_at IS NULL AND (t.subject REGEXP ? OR s.name REGEXP ? OR s.email REGEXP ? OR s.email REGEXP ?) ORDER BY t.created_at DESC LIMIT 500`,
    [DOMAIN_REGEXP, WORDS_REGEXP, WORDS_REGEXP, WORDS_REGEXP, TENANT, WORDS_REGEXP, WORDS_REGEXP, WORDS_REGEXP, DOMAIN_REGEXP]);
  section('support tickets', tickets.map(row => ['ticket', row.id, `${row.subject || ''}`.slice(0, 80), row.client_email, '', row.created_at, `${row.status}${row.client_name ? `, client ${row.client_name}` : ''}`, why(row)]));

  if (CSV) {
    const file = `test-accounts-${stamp}.csv`;
    fs.writeFileSync(file, `﻿${csv(out)}`);
    console.log(`\nwritten: ${file}`);
  }
  await db.end();
})().catch(error => { console.error(error.message); process.exit(1); });
