#!/usr/bin/env node
'use strict';
// Ties the certificate payments that carry no request to the request they paid (1 Dec 2026, the owner: «في دفعات بتتسجل مش بتظهر في حساب الشهاده»): site orders confirmed on
// the orders screen, paid by card or by a receipt recorded the money without it (lib/certificatePayments.js payCertificateOrder ties the new ones).
//
//   order   the payment's order names the request (orders.item_id), and it is the same client's
//   only    no order does, and the client has exactly one request in the payment's currency (of its type and course, when the payment says them)
// Anything else is counted and left for a person. Paid on the request becomes what its confirmed payments add up to when that is MORE than it says; a figure that is
// already as much (a receipt was counted, or the money came with the sheet) is never lowered. A request at PENDING/PRICED that this completes becomes PAID; no other stage moves.
//
// Run on the server:  node api/tools/link-certificate-payments.cjs [tenant-id]           (dry run: lists, writes nothing)
//                     node api/tools/link-certificate-payments.cjs [tenant-id] --apply   (one transaction; the old values are kept in ./certificate-payments-<time>.json)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { certificatePricing } = require('../lib/certificatePayments');
const { certificateDue } = require('../lib/certificatePricing');
const { certificatePrices } = require('../lib/itemMoney');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');

async function requestOf(conn, payment) {
  const [byOrder] = await conn.query(
    `SELECT DISTINCT cr.id FROM orders o JOIN certificate_requests cr ON cr.id = o.item_id AND cr.tenant_id = o.tenant_id AND cr.subscriber_id = ?
      WHERE o.tenant_id = ? AND o.type = 'CERTIFICATE' AND (o.transaction_id = ? OR CONCAT('paymob-', o.id) = ?)`,
    [payment.subscriber_id, TENANT, payment.transaction_id || '-', payment.id]);
  if (byOrder.length === 1) return { id: byOrder[0].id, how: 'order' };
  const [mine] = await conn.query(
    `SELECT id FROM certificate_requests WHERE tenant_id = ? AND subscriber_id = ? AND UPPER(COALESCE(currency, 'EGP')) = UPPER(?)
        AND (? IS NULL OR UPPER(type) = UPPER(?)) AND (? IS NULL OR COALESCE(course_id, bundle_id, ?) = ?)`,
    [TENANT, payment.subscriber_id, payment.currency || 'EGP', payment.cert_type, payment.cert_type, payment.item_id, payment.item_id, payment.item_id]);
  return mine.length === 1 ? { id: mine[0].id, how: 'only' } : null;
}

(async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [payments] = await conn.query(
      `SELECT id, subscriber_id, transaction_id, currency, amount, status, cert_type, COALESCE(course_id, bundle_id) AS item_id FROM payments
        WHERE tenant_id = ? AND payment_type = 'CERTIFICATE' AND certificate_request_id IS NULL AND deleted_at IS NULL AND status IN ('paid', 'pending') AND subscriber_id IS NOT NULL`, [TENANT]);
    const backup = { payments: [], requests: [] };
    const touched = new Set();
    let left = 0;
    for (const payment of payments) {
      const request = await requestOf(conn, payment);
      if (!request) { left += 1; continue; }
      console.log(`${payment.id}  ${payment.amount} ${payment.currency} (${payment.status})  ${request.how}  → request ${request.id}`);
      backup.payments.push({ id: payment.id, certificate_request_id: null, now: request.id });
      touched.add(request.id);
      await conn.query('UPDATE payments SET certificate_request_id = ? WHERE id = ? AND tenant_id = ?', [request.id, payment.id, TENANT]);
    }
    const pricing = await certificatePricing(conn, TENANT);
    for (const id of touched) {
      const [[request]] = await conn.query('SELECT id, subscriber_id, type, status, price, paid_amount, prior_paid, currency, nationality FROM certificate_requests WHERE id = ? AND tenant_id = ? FOR UPDATE', [id, TENANT]);
      const [[sum]] = await conn.query(
        `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE certificate_request_id = ? AND tenant_id = ? AND status = 'paid' AND deleted_at IS NULL
            AND UPPER(currency) = UPPER(?)`, [id, TENANT, request.currency || 'EGP']);
      const paid = Math.max(Number(request.paid_amount) || 0, Number(sum.paid) || 0);
      // Its own «مدفوع قبل السيستم» may be this very money: a person says which.
      if (Number(request.prior_paid) > 0) console.log(`   request ${id}: REVIEW — it also carries ${request.prior_paid} paid before the system; check it is not the same money`);
      const due = certificateDue(pricing, request, (await certificatePrices(conn, { tenantId: TENANT, subscriberIds: [request.subscriber_id] })).get(String(id)));
      const status = ['PENDING', 'PRICED'].includes(request.status) && due > 0 && paid >= due ? 'PAID' : request.status;
      if (paid === Number(request.paid_amount) && status === request.status) continue;
      console.log(`   request ${id}: paid ${request.paid_amount} → ${paid}, ${request.status} → ${status}`);
      backup.requests.push({ id, paid_amount: request.paid_amount, status: request.status });
      await conn.query('UPDATE certificate_requests SET paid_amount = ?, status = ? WHERE id = ? AND tenant_id = ?', [paid, status, id, TENANT]);
    }
    console.log(`${payments.length} certificate payments carry no request: ${backup.payments.length} tied, ${left} left for a person.`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    if (backup.payments.length) {
      const file = path.join(process.cwd(), `certificate-payments-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup, null, 2));
      console.log(`The old values: ${file}`);
    }
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
