#!/usr/bin/env node
'use strict';
/**
 * Certificates held «بانتظار الدفع» by a currency rounding leftover of one unit or less (18 Dec 2026 live test: 579 of 580 SAR). Since then a leftover that
 * small counts as the fee paid (lib/certificatePayments.js certificateFeeCovered), but a request is only re-read when a payment on it changes.
 *
 *   node tools/certificate-rounding-leftovers.cjs                      report: every such request (changes nothing)
 *   node tools/certificate-rounding-leftovers.cjs --apply --id=r1,r2   re-read exactly these from their payments (syncCertificateRequest), after a backup file
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../lib/db');
const { CERT_ROUNDING_TOLERANCE, syncCertificateRequest } = require('../lib/certificatePayments');

async function plan(db, tenantId, ids = null) {
  const [rows] = await db.query(
    `SELECT cr.id, cr.subscriber_id, cr.type, cr.status, cr.price, cr.paid_amount, cr.currency FROM certificate_requests cr
      WHERE cr.tenant_id=? AND cr.status IN ('PENDING','PRICED') AND cr.price > 0 AND cr.paid_amount > 0
        AND cr.paid_amount < cr.price AND cr.price - cr.paid_amount <= ?
        ${ids ? `AND cr.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY cr.requested_at`, [tenantId, CERT_ROUNDING_TOLERANCE, ...(ids || [])]);
  return rows;
}

async function apply(tenantId, ids, { backupDir = process.cwd(), log = console.log } = {}) {
  const rows = await plan(pool, tenantId, ids);
  if (!rows.length) return [];
  const file = path.join(backupDir, `certificate-rounding-leftovers-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(rows, null, 2));
  log(`backup: ${file}`);
  const done = [];
  for (const row of rows) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await syncCertificateRequest(conn, tenantId, row.id);
      await conn.commit();
      done.push(row.id);
      log(`${row.id}: ${result ? result.status : 'not found'}`);
    } catch (error) { await conn.rollback().catch(() => {}); log(`${row.id}: FAILED ${error.message}`); } finally { conn.release(); }
  }
  return done;
}

module.exports = { plan, apply };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const ids = arg('id').split(',').map(value => value.trim()).filter(Boolean);
  const writing = process.argv.includes('--apply');
  (async () => {
    if (writing && !ids.length) throw new Error('--apply needs --id=...');
    if (writing) { console.log(`re-read ${(await apply(tenantId, ids)).length} of ${ids.length}`); return; }
    const rows = await plan(pool, tenantId, ids.length ? ids : null);
    for (const row of rows) console.log(`${row.id}\t${row.subscriber_id}\t${row.type}\t${row.paid_amount} of ${row.price} ${row.currency}\t${row.status}`);
    console.log(`${rows.length} request(s). Dry run: --apply --id=... writes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
