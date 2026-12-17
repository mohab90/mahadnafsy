'use strict';

const { uuidv4 } = require('./id');

const PREFIX = { invoice: 'INV', credit_note: 'CN' };

function issuedDate(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) throw new Error('Invalid financial document date');
  return date;
}

async function issueFinancialDocument(db, {
  tenantId, branchId = null, documentType, sourceType, sourceId,
  amount, currency, issuedAt, actor, relatedDocumentId = null,
}) {
  if (!PREFIX[documentType]) throw new Error('Unsupported financial document type');
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) throw new Error('Invalid financial document amount');
  const [[existing]] = await db.query(
    `SELECT * FROM financial_documents
      WHERE tenant_id=? AND document_type=? AND source_type=? AND source_id=?
      LIMIT 1 FOR UPDATE`,
    [tenantId, documentType, sourceType, sourceId]
  );
  if (existing) return existing;

  const date = issuedDate(issuedAt);
  const year = date.getUTCFullYear();
  const branchScope = branchId || '__CENTRAL__';
  await db.query(
    `INSERT INTO finance_document_sequences
       (tenant_id,branch_scope,document_type,document_year,next_number)
     VALUES (?,?,?,?,2)
     ON DUPLICATE KEY UPDATE next_number=next_number+1`,
    [tenantId, branchScope, documentType, year]
  );
  const [[sequence]] = await db.query(
    `SELECT next_number FROM finance_document_sequences
      WHERE tenant_id=? AND branch_scope=? AND document_type=? AND document_year=?
      LIMIT 1 FOR UPDATE`,
    [tenantId, branchScope, documentType, year]
  );
  const number = Number(sequence.next_number) - 1;
  const documentNumber = `${PREFIX[documentType]}-${year}-${String(number).padStart(6, '0')}`;
  const id = uuidv4();
  await db.query(
    `INSERT INTO financial_documents
       (id,tenant_id,branch_id,document_type,document_number,source_type,source_id,
        related_document_id,amount,currency,issued_at,issued_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, tenantId, branchId, documentType, documentNumber, sourceType, sourceId,
     relatedDocumentId, numericAmount, currency, date, actor || 'system']
  );
  return {
    id, tenant_id: tenantId, branch_id: branchId, document_type: documentType,
    document_number: documentNumber, source_type: sourceType, source_id: sourceId,
    related_document_id: relatedDocumentId, amount: numericAmount, currency,
  };
}

// What an invoice still stands at: its amount less every credit note against it (a refund's, a void's, an unconfirmation's).
const OPEN_SQL = `inv.amount - COALESCE((SELECT SUM(cn.amount) FROM financial_documents cn
                    WHERE cn.tenant_id=inv.tenant_id AND cn.document_type='credit_note' AND cn.related_document_id=inv.id), 0)`;
const round2 = value => Math.round(Number(value) * 100) / 100;

/** Every invoice a payment was given — its first («payment») and any issued again after a confirmation was undone («payment_reissue», «<id>#n») — oldest first, with what each still stands at. */
async function invoicesOfPayment(db, tenantId, paymentId) {
  const [rows] = await db.query(
    `SELECT inv.*, ${OPEN_SQL} AS open_amount,
            EXISTS (SELECT 1 FROM financial_documents u WHERE u.tenant_id=inv.tenant_id AND u.document_type='credit_note'
                     AND u.source_type='payment_unconfirm' AND u.related_document_id=inv.id) AS unconfirmed
       FROM financial_documents inv
      WHERE inv.tenant_id=? AND inv.document_type='invoice'
        AND ((inv.source_type='payment' AND inv.source_id=?) OR (inv.source_type='payment_reissue' AND inv.source_id LIKE CONCAT(?, '#%')))
      ORDER BY inv.issued_at, inv.created_at FOR UPDATE`,
    [tenantId, paymentId, paymentId]);
  return (rows || []).map(row => ({ ...row, open_amount: round2(row.open_amount) || 0, unconfirmed: Boolean(Number(row.unconfirmed)) }));
}

/**
 * The invoice a paid payment stands on: its first one, or — when a confirmation was undone and its invoice cancelled (lib/unlinkPaymentTransfers.js) —
 * one issued again for the payment as it is now. One invoice stands per payment at a time, so a payment confirmed, unconfirmed and confirmed again is
 * invoiced once, not never (17 Dec 2026: 59 payments were confirmed again on the invoice their unconfirmation should have cancelled).
 */
async function ensureInvoiceForPayment(db, payment, actor) {
  const tenantId = payment.tenant_id;
  const invoices = await invoicesOfPayment(db, tenantId, payment.id);
  const latest = invoices[invoices.length - 1];
  if (latest && !(latest.unconfirmed && latest.open_amount <= 0.004)) return latest;
  return issueFinancialDocument(db, {
    tenantId,
    branchId: payment.branch_id || null,
    documentType: 'invoice',
    sourceType: latest ? 'payment_reissue' : 'payment',
    sourceId: latest ? `${payment.id}#${invoices.length + 1}` : payment.id,
    amount: payment.amount,
    currency: payment.currency,
    issuedAt: latest ? new Date() : (payment.date || payment.created_at),
    actor,
  });
}

/**
 * Money that is no longer the client's payment no longer stands on an invoice: every invoice of the payment still open is cancelled by a credit note
 * against it, for what it still stands at. `reason` is why: «payment_void» (the payment was voided, lib/paymentCorrections.js — a correction voids the
 * payment it replaces there too) or «payment_unconfirm» (its confirmation was undone and it waits for review again). 17 Dec 2026: voiding and
 * unconfirming reversed the journal, commissions, fees and access and left the invoice standing — 66 invoices, 681,124 EGP, on voided payments and 8 on
 * payments back in review, and a correction left the same money on two invoices. Resolves the credit notes issued ([] when none was open). Idempotent.
 */
async function creditInvoicesOfPayment(db, { tenantId, paymentId, reason, actor, issuedAt = new Date() }) {
  if (!['payment_void', 'payment_unconfirm'].includes(reason)) throw new Error('Unsupported credit note reason');
  const notes = [];
  for (const invoice of await invoicesOfPayment(db, tenantId, paymentId)) {
    if (!(invoice.open_amount > 0.004)) continue;
    notes.push(await issueFinancialDocument(db, {
      tenantId,
      branchId: invoice.branch_id || null,
      documentType: 'credit_note',
      sourceType: reason,
      // One note of each kind per invoice: the first invoice's under the payment's id, a reissued one's under its own «<id>#n».
      sourceId: invoice.source_type === 'payment' ? paymentId : invoice.source_id,
      relatedDocumentId: invoice.id,
      amount: invoice.open_amount,
      currency: invoice.currency,
      issuedAt,
      actor,
    }));
  }
  return notes;
}

/** The number of the invoice payment `alias` stands on now: its latest one, the first or one issued again (one place for the receipt, the client's page and the lists). */
const currentInvoiceNumberSql = alias => `(SELECT fd.document_number FROM financial_documents fd
    WHERE fd.tenant_id=${alias}.tenant_id AND fd.document_type='invoice'
      AND ((fd.source_type='payment' AND fd.source_id=${alias}.id) OR (fd.source_type='payment_reissue' AND fd.source_id LIKE CONCAT(${alias}.id, '#%')))
    ORDER BY fd.issued_at DESC, fd.created_at DESC LIMIT 1)`;

module.exports = { currentInvoiceNumberSql, creditInvoicesOfPayment, ensureInvoiceForPayment, invoicesOfPayment, issueFinancialDocument, OPEN_SQL };
