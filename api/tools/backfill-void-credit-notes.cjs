#!/usr/bin/env node
'use strict';

// One-off (17 Dec 2026): the credit notes owed by invoices standing on money that was not received.
//
// Voiding a payment (lib/paymentCorrections.js voidPayment) and sending a confirmed one back to review (lib/unlinkPaymentTransfers.js) reversed its
// journal, commissions, fees and access and left its invoice standing; a correction, which voids the payment it replaces, left the same money on two
// invoices. On 17 Dec 2026 66 invoices (681,124 EGP) stood on voided payments and 8 (6,640 EGP) on payments in review or rejected. Both paths cancel
// the invoice now (lib/financialDocuments.js creditInvoicesOfPayment); this tool cancels the ones already left: a voided payment's dated the day it was
// voided, one in review or rejected dated today. Idempotent: an invoice already cancelled is not listed, so a second run writes nothing.
//
//   node tools/backfill-void-credit-notes.cjs            # lists what it would issue, writes nothing
//   node tools/backfill-void-credit-notes.cjs --apply    # issues them, one transaction per payment

require('dotenv').config();
const { pool } = require('../lib/db');
const { creditInvoicesOfPayment } = require('../lib/financialDocuments');

const APPLY = process.argv.includes('--apply');

async function main() {
  const [rows] = await pool.query(
    `SELECT p.id, p.tenant_id, p.status, p.deleted_at, inv.document_number, inv.currency,
            inv.amount - COALESCE((SELECT SUM(cn.amount) FROM financial_documents cn
                           WHERE cn.tenant_id=inv.tenant_id AND cn.document_type='credit_note' AND cn.related_document_id=inv.id), 0) AS open_amount
       FROM financial_documents inv
       JOIN payments p ON p.tenant_id=inv.tenant_id AND p.id=SUBSTRING_INDEX(inv.source_id, '#', 1)
      WHERE inv.document_type='invoice' AND inv.source_type IN ('payment','payment_reissue')
        AND (p.deleted_at IS NOT NULL OR p.status IN ('pending','failed'))
     HAVING open_amount > 0.004
      ORDER BY p.deleted_at, p.date`);
  const total = rows.reduce((sum, row) => sum + Number(row.open_amount), 0);
  console.log(`${rows.length} invoice(s) standing on money not received, ${Math.round(total * 100) / 100} in all${APPLY ? '' : ' (dry run: nothing is written; --apply issues the credit notes)'}`);
  let issued = 0;
  const done = new Set();
  for (const row of rows) {
    const voided = Boolean(row.deleted_at);
    const when = voided ? (row.deleted_at instanceof Date ? row.deleted_at.toISOString().slice(0, 10) : String(row.deleted_at)) : 'today';
    const line = `${voided ? 'voided   ' : `${row.status.padEnd(9)}`} ${when}  ${row.document_number}  ${Number(row.open_amount)} ${row.currency || 'EGP'}  payment ${row.id}`;
    if (!APPLY) { console.log(`  would cancel  ${line}`); continue; }
    if (done.has(row.id)) continue;
    done.add(row.id);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const notes = await creditInvoicesOfPayment(conn, {
        tenantId: row.tenant_id, paymentId: row.id, reason: voided ? 'payment_void' : 'payment_unconfirm',
        actor: 'backfill-void-credit-notes', issuedAt: voided ? row.deleted_at : new Date(),
      });
      await conn.commit();
      issued += notes.length;
      console.log(notes.length ? `  issued ${notes.map(note => note.document_number).join(', ')}  ${line}` : `  skipped (nothing left to cancel)  ${line}`);
    } catch (error) {
      await conn.rollback().catch(() => {});
      console.error(`  FAILED  ${line}: ${error.message}`);
      process.exitCode = 1;
    } finally {
      conn.release();
    }
  }
  if (APPLY) console.log(`${issued} credit note(s) issued`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
