'use strict';
/**
 * The live data's repeats that no other tool lists, for the owner to go through one by one (14 Dec 2026: «اعملي معالجه للمشاكل دا»,
 * «انها ما تتكرررش تاني»). READ-ONLY: it writes nothing to the database, ever. The code now stops both from happening again
 * (routes/subscriber-payments.js asks before a same-day twin; lib/sameApplicant.js keeps one application per person per opening).
 *
 *   payments      the same client, amount, currency, day and item (type, course, bundle, certificate type), money (paid or pending), on
 *                 more than one payment. Some were typed twice, some are real second payments: each group is the owner's to decide, and a
 *                 copy is voided from the admin (الحسابات ← إلغاء دفعة), which takes its books, commission and access with it.
 *   applications  one person (the number in any spelling, or the email in any case) on one opening more than once, rejected ones left out.
 *                 The oldest is the one to keep; the later ones are listed with their stage, so one that went further is seen.
 *
 *   DB_HOST=… DB_PORT=… DB_USER=… DB_PASSWORD=… DB_NAME=… node tools/repeat-records-review.cjs [--only=payments|applications] [--tenant=ID] [--csv=DIR] [--json]
 *
 * Starts only when the DB_* variables are in the environment (no .env is read). Exit code: 0 = nothing repeated, 1 = repeats listed, 2 = could not run.
 * Other repeats have their own tools: clients (tools/merge-duplicate-clients.cjs), site accounts with no client (tools/link-site-accounts.cjs),
 * operation numbers (tools/duplicate-transaction-ids.cjs); leads have the admin's «العملاء المكررين» screen (merge and undo).
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const day = value => (value instanceof Date ? value.toISOString() : String(value || '')).slice(0, 10);

async function sameDayTwinPayments(conn, { tenantId = null } = {}) {
  const [rows] = await conn.query(
    `SELECT p.id, p.tenant_id, p.subscriber_id, p.amount, p.currency, DATE(p.\`date\`) AS day, p.payment_type, p.course_id, p.bundle_id, p.cert_type,
            p.payment_method, p.transaction_id, p.receipt_no, p.staff_name, p.status, p.note, p.created_at, s.name AS client_name, s.client_code
       FROM payments p
       JOIN (SELECT tenant_id, subscriber_id, amount, currency, DATE(\`date\`) AS day, COALESCE(payment_type, '') AS t, COALESCE(course_id, '') AS c,
                    COALESCE(bundle_id, '') AS b, COALESCE(cert_type, '') AS ct
               FROM payments
              WHERE deleted_at IS NULL AND status IN ('paid', 'pending') AND subscriber_id IS NOT NULL AND amount > 0 ${tenantId ? 'AND tenant_id = ?' : ''}
              GROUP BY tenant_id, subscriber_id, amount, currency, DATE(\`date\`), t, c, b, ct HAVING COUNT(*) > 1) g
         ON g.tenant_id = p.tenant_id AND g.subscriber_id = p.subscriber_id AND g.amount = p.amount AND g.currency = p.currency AND g.day = DATE(p.\`date\`)
        AND g.t = COALESCE(p.payment_type, '') AND g.c = COALESCE(p.course_id, '') AND g.b = COALESCE(p.bundle_id, '') AND g.ct = COALESCE(p.cert_type, '')
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.deleted_at IS NULL AND p.status IN ('paid', 'pending')
      ORDER BY p.tenant_id, p.subscriber_id, DATE(p.\`date\`), p.amount, p.created_at, p.id`, tenantId ? [tenantId] : []);
  const groups = new Map();
  for (const row of rows) {
    const key = [row.tenant_id, row.subscriber_id, row.amount, row.currency, day(row.day), row.payment_type, row.course_id, row.bundle_id, row.cert_type].join('\u0000');
    if (!groups.has(key)) groups.set(key, { tenantId: row.tenant_id, client: row.client_name, clientCode: row.client_code, amount: Number(row.amount), currency: row.currency, day: day(row.day), payments: [] });
    groups.get(key).payments.push(row);
  }
  return [...groups.values()];
}

async function repeatApplications(conn, { tenantId = null } = {}) {
  const [rows] = await conn.query(
    `SELECT a.id, a.tenant_id, a.job_id, jp.title AS job_title, a.name, a.phone, a.email, a.stage, a.applicant_type, a.created_at,
            REGEXP_REPLACE(COALESCE(a.phone, ''), '[^0-9]', '') AS digits, LOWER(TRIM(COALESCE(a.email, ''))) AS mail
       FROM job_applicants a
       LEFT JOIN job_postings jp ON jp.id = a.job_id AND jp.tenant_id = a.tenant_id
       LEFT JOIN join_us_applications j ON j.tenant_id = a.tenant_id AND j.id = a.source_id
      WHERE COALESCE(a.stage, 'applied') <> 'rejected' AND COALESCE(j.status, '') <> 'REJECTED' ${tenantId ? 'AND a.tenant_id = ?' : ''}
      ORDER BY a.tenant_id, a.job_id, a.created_at, a.id`, tenantId ? [tenantId] : []);
  // One person: the last nine digits of the number (0100…, +20100… and 20100… are one), or the email; joined when either repeats.
  const person = row => {
    const digits = String(row.digits || '');
    return { phone: digits.length >= 9 ? digits.slice(-9) : '', mail: row.mail || '' };
  };
  const groups = [];
  const byJob = new Map();
  for (const row of rows) {
    const key = `${row.tenant_id}\u0000${row.job_id}\u0000${row.applicant_type || ''}`;
    if (!byJob.has(key)) byJob.set(key, []);
    byJob.get(key).push(row);
  }
  for (const list of byJob.values()) {
    const owner = new Map();
    const sets = [];
    for (const row of list) {
      const { phone, mail } = person(row);
      const keys = [phone && `p:${phone}`, mail && `m:${mail}`].filter(Boolean);
      const found = [...new Set(keys.map(key => owner.get(key)).filter(index => index !== undefined))];
      let index;
      if (!found.length) { index = sets.push([row]) - 1; }
      else {
        index = Math.min(...found);
        sets[index].push(row);
        for (const other of found) if (other !== index) { sets[index].push(...sets[other]); sets[other] = []; for (const [k, v] of owner) if (v === other) owner.set(k, index); }
      }
      for (const key of keys) owner.set(key, index);
    }
    for (const set of sets) if (set.length > 1) {
      set.sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || (a.id < b.id ? -1 : 1));
      groups.push({ tenantId: set[0].tenant_id, jobId: set[0].job_id, job: set[0].job_title, name: set[0].name, applications: set });
    }
  }
  return groups;
}

const csvCell = value => { const text = value == null ? '' : String(value instanceof Date ? value.toISOString() : value); return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
const writeCsv = (file, header, lines) => fs.writeFileSync(file, `﻿${[header, ...lines].map(line => line.map(csvCell).join(',')).join('\n')}\n`);

async function main() {
  const missing = ['DB_HOST', 'DB_USER', 'DB_NAME'].filter(key => !process.env[key]);
  if (missing.length) { console.error(`Set ${missing.join(', ')} in the environment (no .env is read).`); process.exit(2); }
  const arg = name => (process.argv.find(item => item.startsWith(`--${name}=`)) || '').slice(name.length + 3) || null;
  const only = arg('only');
  const tenantId = arg('tenant');
  const csvDir = arg('csv');
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME,
  });
  let found = 0;
  try {
    await conn.query('SET SESSION TRANSACTION READ ONLY');
    const out = {};
    if (!only || only === 'payments') out.payments = await sameDayTwinPayments(conn, { tenantId });
    if (!only || only === 'applications') out.applications = await repeatApplications(conn, { tenantId });
    if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
    if (out.payments) {
      found += out.payments.length;
      if (!process.argv.includes('--json')) {
        for (const group of out.payments) {
          console.log(`\n${group.client || '-'} ${group.clientCode || ''} — ${group.amount} ${group.currency} on ${group.day}, ${group.payments.length} payments`);
          group.payments.forEach(p => console.log(`  ${p.id} | ${p.payment_method || '-'} | ${p.transaction_id || 'no number'} | receipt ${p.receipt_no || '-'} | ${p.staff_name || '-'} | ${p.status} | ${String(p.note || '').slice(0, 60)}`));
        }
        console.log(`\n${out.payments.length} group(s) of payments with the same client, amount, day and item. Nothing was changed.`);
      }
      if (csvDir) writeCsv(path.join(csvDir, 'same-day-twin-payments.csv'),
        ['group', 'client', 'client_code', 'day', 'amount', 'currency', 'payment_id', 'method', 'operation_number', 'receipt_no', 'recorded_by', 'status', 'note'],
        out.payments.flatMap((g, i) => g.payments.map(p => [i + 1, g.client, g.clientCode, g.day, g.amount, g.currency, p.id, p.payment_method, p.transaction_id, p.receipt_no, p.staff_name, p.status, p.note])));
    }
    if (out.applications) {
      found += out.applications.length;
      if (!process.argv.includes('--json')) {
        for (const group of out.applications) {
          console.log(`\n${group.name || '-'} — «${group.job || group.jobId}», ${group.applications.length} applications`);
          group.applications.forEach((a, index) => console.log(`  ${index === 0 ? 'keep ' : 'later'} ${a.id} | ${a.phone || '-'} | ${a.email || '-'} | ${a.stage || 'applied'} | ${day(a.created_at)}`));
        }
        console.log(`\n${out.applications.length} person(s) on one opening more than once. Nothing was changed.`);
      }
      if (csvDir) writeCsv(path.join(csvDir, 'repeat-job-applications.csv'),
        ['group', 'job', 'name', 'application_id', 'keep_or_later', 'phone', 'email', 'stage', 'applied_on'],
        out.applications.flatMap((g, i) => g.applications.map((a, index) => [i + 1, g.job || g.jobId, a.name, a.id, index === 0 ? 'keep' : 'later', a.phone, a.email, a.stage || 'applied', day(a.created_at)])));
    }
    process.exitCode = found ? 1 : 0;
  } finally { await conn.end(); }
}

module.exports = { sameDayTwinPayments, repeatApplications };
if (require.main === module) main().catch(error => { console.error(error.message); process.exit(2); });
