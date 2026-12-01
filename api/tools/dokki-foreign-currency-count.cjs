#!/usr/bin/env node
'use strict';
// What the Dokki branch holds in a currency other than the pound (1 Dec 2026, the owner: «الدقي مينفعش يكون عنده عملة غير الجنيه»): payments, instalment plans and certificate
// requests, counted by currency and status. Read-only: nothing is written, whatever it is run with.
// Run on the server:  node api/tools/dokki-foreign-currency-count.cjs [tenant-id] [--list]   (--list: each payment, for the accounts to correct one by one)
require('dotenv').config();
const { pool } = require('../lib/db');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';

(async () => {
  const show = (title, rows) => { console.log(`\n${title}: ${rows.length ? '' : 'none'}`); for (const row of rows) console.log('  ' + Object.entries(row).map(([key, value]) => `${key}=${value}`).join('  ')); };
  const [payments] = await pool.query(
    `SELECT currency, status, COUNT(*) AS n, SUM(amount) AS amount, SUM(amount_egp IS NULL) AS no_pound_value FROM payments
      WHERE tenant_id = ? AND deleted_at IS NULL AND (branch = 'DAQQI' OR branch_id = 'branch-daqqi') AND currency <> 'EGP' GROUP BY currency, status ORDER BY 1, 2`, [TENANT]);
  show('Payments filed under Dokki', payments);
  const [plans] = await pool.query(
    `SELECT ip.currency, ip.status, COUNT(*) AS n, SUM(ip.total_amount) AS total FROM installment_plans ip JOIN subscribers s ON s.id = ip.subscriber_id AND s.tenant_id = ip.tenant_id
      WHERE ip.tenant_id = ? AND s.deleted_at IS NULL AND s.branch = 'DAQQI' AND ip.currency <> 'EGP' GROUP BY ip.currency, ip.status ORDER BY 1, 2`, [TENANT]);
  show('Instalment plans of Dokki clients', plans);
  const [requests] = await pool.query(
    `SELECT cr.currency, cr.status, COUNT(*) AS n, SUM(cr.paid_amount) AS paid FROM certificate_requests cr JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id = cr.tenant_id
      WHERE cr.tenant_id = ? AND s.deleted_at IS NULL AND s.branch = 'DAQQI' AND cr.currency <> 'EGP' GROUP BY cr.currency, cr.status ORDER BY 1, 2`, [TENANT]);
  show('Certificate requests of Dokki clients', requests);
  if (args.includes('--list')) {
    const [rows] = await pool.query(
      `SELECT p.id, p.payment_no, DATE_FORMAT(p.date, '%Y-%m-%d') AS day, p.amount, p.currency, p.amount_egp, p.status, s.client_code FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND (p.branch = 'DAQQI' OR p.branch_id = 'branch-daqqi') AND p.currency <> 'EGP' ORDER BY p.date, p.id`, [TENANT]);
    show('Each payment', rows);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
