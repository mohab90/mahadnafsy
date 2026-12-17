#!/usr/bin/env node
'use strict';

// One-off (17 Dec 2026): the credit notes refunds have owed since 24 Nov 2026.
//
// When every refund became its own negative row (lib/refunds.js insertRefundRow) the credit note the old path
// issued went with it, so a refund out of a recorded payment left that payment's invoice with nothing against
// it. insertRefundRow issues one again from now on; this tool issues the ones already missed, each dated the day
// its refund went out and linked to its payment's invoice (issued first if the payment never had one, as the old
// path did). It is idempotent: a refund that already has its note is skipped, so a second run writes nothing.
//
//   node tools/backfill-refund-credit-notes.cjs            # lists what it would issue, writes nothing
//   node tools/backfill-refund-credit-notes.cjs --apply    # issues them, one transaction per refund

require('dotenv').config();
const { pool } = require('../lib/db');
const { issueRefundCreditNote } = require('../lib/refunds');

const APPLY = process.argv.includes('--apply');

async function main() {
  const [rows] = await pool.query(
    `SELECT r.id, r.tenant_id, r.refund_of_payment_id, r.amount, r.currency, r.date
       FROM payments r
      WHERE r.source='refund' AND r.amount<0 AND r.refund_of_payment_id IS NOT NULL AND r.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM financial_documents cn
           WHERE cn.tenant_id=r.tenant_id AND cn.document_type='credit_note'
             AND cn.source_type='payment_refund' AND cn.source_id=r.id)
      ORDER BY r.date, r.created_at`);
  console.log(`${rows.length} refund(s) without a credit note${APPLY ? '' : ' (dry run: nothing is written; --apply issues them)'}`);
  let issued = 0;
  for (const row of rows) {
    const line = `${row.date instanceof Date ? row.date.toISOString().slice(0, 10) : row.date}  ${-Number(row.amount)} ${row.currency || 'EGP'}  refund ${row.id} of payment ${row.refund_of_payment_id}`;
    if (!APPLY) { console.log(`  would issue  ${line}`); continue; }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const note = await issueRefundCreditNote(conn, {
        tenantId: row.tenant_id, refundId: row.id, sourcePaymentId: row.refund_of_payment_id,
        amount: -Number(row.amount), currency: row.currency, date: row.date, actor: 'backfill-refund-credit-notes',
      });
      await conn.commit();
      if (note) { issued += 1; console.log(`  issued ${note.document_number}  ${line}`); }
      else console.log(`  skipped (its payment is gone or not positive)  ${line}`);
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
