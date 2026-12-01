#!/usr/bin/env node
'use strict';
// The certificate requests of Dokki clients still in riyals or dollars (1 Dec 2026, the owner: Dokki is in pounds). Each is put in pounds at today's rate and its price fixed as the client's own.
// One that a payment, a pending one included, was made on in the old currency is left for a person, and so is one already issued or shipped.
// Run on the server:  node api/tools/dokki-foreign-certificates.cjs [tenant-id]      (lists, writes nothing)      … --apply   (writes; the old values are kept in a JSON)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { tenantRates, egpOf } = require('../lib/paymentEgp');
const { certificateDue } = require('../lib/certificatePricing');
const { certificatePricing, freezeDokkiPrice } = require('../lib/certificatePayments');
const { certificatePrices } = require('../lib/itemMoney');

const args = process.argv.slice(2);
const TENANT = args.find(arg => !arg.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const OPEN = new Set(['PENDING', 'PRICED', 'PAID', 'NOT_SENT', 'IN_PROGRESS']);

(async () => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const rates = await tenantRates(TENANT, conn);
    const pricing = await certificatePricing(conn, TENANT);
    const [rows] = await conn.query(
      `SELECT cr.id, cr.subscriber_id, cr.type, cr.status, cr.price, cr.paid_amount, cr.prior_paid, cr.currency, cr.nationality, cr.issued_at, s.client_code,
              (SELECT COUNT(*) FROM payments p WHERE p.tenant_id=cr.tenant_id AND p.certificate_request_id=cr.id AND p.deleted_at IS NULL AND p.status IN ('paid','pending')) AS payments
         FROM certificate_requests cr JOIN subscribers s ON s.id=cr.subscriber_id AND s.tenant_id=cr.tenant_id AND s.deleted_at IS NULL
        WHERE cr.tenant_id=? AND s.branch='DAQQI' AND cr.currency IS NOT NULL AND cr.currency<>'EGP' ORDER BY s.client_code${APPLY ? ' FOR UPDATE' : ''}`, [TENANT]);
    const agreed = await certificatePrices(conn, { tenantId: TENANT, subscriberIds: rows.map(row => row.subscriber_id) });
    const backup = [];
    for (const row of rows) {
      const due = certificateDue(pricing, row, agreed.get(String(row.id)) || 0);
      const pounds = egpOf(due, row.currency, rates);
      const why = Number(row.payments) > 0 ? 'عليها دفعة' : Number(row.paid_amount) > 0 ? 'عليها مدفوع قبل السيستم' : !OPEN.has(row.status) || row.issued_at ? 'صدرت أو اتشحنت' : !(due > 0) ? 'من غير سعر' : pounds === null ? 'مفيش سعر صرف' : null;
      const price = pounds === null ? null : Math.round(pounds * 100) / 100;
      console.log(`${why ? 'PERSON ' : 'CONVERT'}  ${row.client_code}  ${row.id}  ${row.type}  ${row.status}  ${due} ${row.currency}${why ? `  (${why})` : ` → ${price} EGP`}`);
      if (why) continue;
      backup.push({ id: row.id, currency: row.currency, price: row.price, agreed: agreed.get(String(row.id)) || null });
      await conn.query("UPDATE certificate_requests SET currency='EGP', price=? WHERE id=? AND tenant_id=?", [price, row.id, TENANT]);
      await freezeDokkiPrice(conn, { tenantId: TENANT, subscriberId: row.subscriber_id, requestId: row.id, price });
    }
    console.log(`${rows.length} requests not in pounds: ${backup.length} to convert, ${rows.length - backup.length} for a person.`);
    if (!APPLY) { await conn.rollback(); console.log('Dry run — nothing was written. Add --apply to write.'); return; }
    if (backup.length) { const file = path.join(process.cwd(), `dokki-certificates-${Date.now()}.json`); fs.writeFileSync(file, JSON.stringify(backup, null, 2)); console.log(`The old values: ${file}`); }
    await conn.commit();
    console.log('Written.');
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
})().then(() => pool.end()).catch(error => { console.error(error.message); process.exitCode = 1; return pool.end(); });
