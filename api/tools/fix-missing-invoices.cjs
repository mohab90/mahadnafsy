#!/usr/bin/env node
'use strict';
/**
 * Paid or refunded payments with no numbered invoice (the reconcile check payment_without_invoice).
 *
 *   node tools/fix-missing-invoices.cjs                          report
 *   node tools/fix-missing-invoices.cjs --apply --id=pay-1,pay-2 issue exactly these, after a backup file
 *
 * A refund row (negative, source 'refund') has no invoice by design — its document is the credit note. A payment with no journal entry is not finished by an invoice:
 * it is listed and left. The invoice is issued by the same function every payment goes through, dated the payment's own day; a second run issues nothing.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../lib/db');
const { ensureInvoiceForPayment } = require('../lib/financialDocuments');

async function plan(db, tenantId, ids = null) {
  const [rows] = await db.query(
    `SELECT p.id, p.tenant_id, p.branch_id, p.subscriber_id, p.amount, p.currency, p.status, p.source, p.date, p.created_at,
            EXISTS (SELECT 1 FROM journal_entries j WHERE j.tenant_id=p.tenant_id AND j.ref_type='payment' AND j.ref_id=p.id) AS journal
       FROM payments p
      WHERE p.tenant_id=? AND p.status IN ('paid','refunded') AND p.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM financial_documents fd WHERE fd.tenant_id=p.tenant_id AND fd.document_type='invoice' AND fd.source_type='payment' AND fd.source_id=p.id)
        ${ids ? `AND p.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY p.date`, [tenantId, ...(ids || [])]);
  return rows.map(pay => {
    const reason = pay.source === 'refund' || Number(pay.amount) <= 0 ? 'سطر استرداد أو مبلغ صفر — ملوش فاتورة (مستنده إشعار دائن)'
      : !Number(pay.journal) ? 'ملهاش قيد في اليومية — محتاجة مراجعة المحاسب الأول'
        : !(pay.date || pay.created_at) ? 'من غير تاريخ' : null;
    return reason ? { pay, action: 'skip', reason } : { pay, action: 'invoice' };
  });
}

async function apply(tenantId, ids, { backupDir = process.cwd(), log = console.log } = {}) {
  const planned = (await plan(pool, tenantId, ids)).filter(row => row.action === 'invoice');
  if (!planned.length) return [];
  const file = path.join(backupDir, `missing-invoices-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(planned, null, 2));
  log(`backup: ${file}`);
  const done = [];
  for (const { pay } of planned) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT id FROM payments WHERE id=? AND tenant_id=? FOR UPDATE', [pay.id, tenantId]);
      const [now] = await plan(conn, tenantId, [pay.id]);
      if (now?.action !== 'invoice') { await conn.rollback(); log(`${pay.id}: already done`); continue; }
      const invoice = await ensureInvoiceForPayment(conn, now.pay, 'fix-missing-invoices');
      await conn.commit();
      done.push(pay.id);
      log(`${pay.id}: ${invoice.document_number}`);
    } catch (error) { await conn.rollback().catch(() => {}); log(`${pay.id}: FAILED ${error.message}`); } finally { conn.release(); }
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
    if (writing) { console.log(`issued ${(await apply(tenantId, ids)).length} of ${ids.length}`); return; }
    const rows = await plan(pool, tenantId, ids.length ? ids : null);
    for (const row of rows) console.log(`${row.pay.id}\t${row.pay.amount} ${row.pay.currency}\t${row.pay.status}\t${row.action === 'invoice' ? 'ISSUE INVOICE' : `SKIP ${row.reason}`}`);
    console.log(`${rows.length} payment(s), ${rows.filter(row => row.action === 'invoice').length} to issue. Dry run: --apply --id=... writes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
