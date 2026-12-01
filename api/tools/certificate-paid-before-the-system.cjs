#!/usr/bin/env node
'use strict';
// Moves the money a certificate carries with no payment behind it (the ones imported «مدفوعة» from the sheets) into its «مدفوع قبل السيستم» (1 Dec 2026, migration 461):
// paid_amount minus the payments that were ever paid on the request — a voided or refunded payment was money of the system, so it is not read as paid before it. What the
// request says is paid does not change, up or down; only where it came from is written. A client with a paid certificate payment tied to no request is left for a person:
// it may be this very money (run link-certificate-payments.cjs first).
//
// Run on the server:  node api/tools/certificate-paid-before-the-system.cjs [tenant-id]           (dry run: lists, writes nothing)
//                     node api/tools/certificate-paid-before-the-system.cjs [tenant-id] --apply   (one transaction; the old values in ./certificate-prior-paid-<time>.json)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { priorPaidOf } = require('../lib/certificateData');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');

(async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT cr.id, cr.status, cr.paid_amount, cr.prior_paid, cr.currency, s.client_code, ${priorPaidOf(0)} AS prior,
              EXISTS (SELECT 1 FROM payments u WHERE u.tenant_id = cr.tenant_id AND u.subscriber_id = cr.subscriber_id AND u.payment_type = 'CERTIFICATE'
                         AND u.certificate_request_id IS NULL AND u.status = 'paid' AND u.amount > 0 AND u.deleted_at IS NULL) AS unlinked
         FROM certificate_requests cr LEFT JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id = cr.tenant_id
        WHERE cr.tenant_id = ? AND cr.paid_amount > 0 FOR UPDATE`, [TENANT]);
    const due = rows.filter(row => Number(row.prior) - Number(row.prior_paid) > 0.001);
    const backup = [];
    const totals = new Map();
    let left = 0;
    for (const row of due) {
      const line = `${row.id}  ${row.client_code || '-'}  ${row.status}  paid ${row.paid_amount} ${row.currency || 'EGP'}  before the system ${row.prior_paid} → ${row.prior}`;
      if (Number(row.unlinked)) { left += 1; console.log(`${line}  LEFT: the client has a certificate payment tied to no request`); continue; }
      console.log(line);
      backup.push({ id: row.id, prior_paid: row.prior_paid, paid_amount: row.paid_amount, now: row.prior });
      totals.set(row.currency || 'EGP', (totals.get(row.currency || 'EGP') || 0) + Number(row.prior) - Number(row.prior_paid));
      await conn.query('UPDATE certificate_requests SET prior_paid = ? WHERE id = ? AND tenant_id = ?', [row.prior, row.id, TENANT]);
    }
    console.log(`${rows.length} requests with money on them: ${backup.length} to write (${[...totals].map(([currency, sum]) => `${sum} ${currency}`).join(', ') || 0}), ${left} left for a person.`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    if (backup.length) {
      const file = path.join(process.cwd(), `certificate-prior-paid-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup, null, 2));
      console.log(`The old values: ${file}`);
    }
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
