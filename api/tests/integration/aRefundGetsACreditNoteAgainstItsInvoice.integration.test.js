'use strict';
/** 17 Dec 2026: money that goes back out of a recorded payment gets a numbered credit note linked to that payment's invoice — one per refund,
 *  so a payment refunded in two parts has two — and the reconcile check reads refunds of the shape written since 24 Nov 2026 (their own
 *  negative row), which it used to miss entirely. A refund with no payment behind it has no invoice to credit. Real MariaDB. Only with DB_*. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-refund-cn-it';
let pool;

const inTransaction = async work => {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
};
const refund = (paymentId, amount) => inTransaction(conn => require('../../lib/refunds').applyRefundReversal(
  { paymentId, subscriberId: 'sub-cn', refundAmount: amount, refundCurrency: 'EGP', tenantId: T, actor: 'a', box: 'خزنة' }, conn));
const pay = (id, no) => pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status) VALUES (?, ?, 'sub-cn', '2026-11-05', ?, 1000, 'EGP', 1000, 'COURSE', 'خزنة', 'paid')", [id, T, no]);
const notesOf = async paymentId => {
  const [rows] = await pool.query(
    `SELECT cn.document_number, cn.amount, cn.source_id, inv.source_id AS invoice_of
       FROM financial_documents cn
       JOIN payments r ON r.id=cn.source_id AND r.tenant_id=cn.tenant_id
       LEFT JOIN financial_documents inv ON inv.id=cn.related_document_id AND inv.document_type='invoice'
      WHERE cn.tenant_id=? AND cn.document_type='credit_note' AND cn.source_type='payment_refund' AND r.refund_of_payment_id=?
      ORDER BY cn.document_number`, [T, paymentId]);
  return rows;
};
const missingByCheck = async () => {
  const check = require('../../lib/reconcileChecks').CHECKS.find(c => c.key === 'refund_without_credit_note');
  const [[row]] = await pool.query(check.sql);
  return Number(row.n);
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-cn', ?, 'عميلة', '01066699551', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('a refund in two parts: two credit notes, each for its part, both against the payment\'s invoice', { skip }, async () => {
  await pay('p-cn1', 7975510);
  await refund('p-cn1', 400);
  await refund('p-cn1', 600);
  const notes = await notesOf('p-cn1');
  assert.equal(notes.length, 2);
  assert.deepEqual(notes.map(n => Number(n.amount)).sort((a, b) => a - b), [400, 600]);
  for (const note of notes) {
    assert.match(note.document_number, /^CN-\d{4}-\d{6}$/);
    assert.equal(note.invoice_of, 'p-cn1', 'linked to the invoice of the payment the money came back from');
  }
  const [[invoice]] = await pool.query("SELECT COUNT(*) AS n FROM financial_documents WHERE tenant_id=? AND document_type='invoice' AND source_type='payment' AND source_id='p-cn1'", [T]);
  assert.equal(Number(invoice.n), 1, 'the payment has exactly one invoice, issued with the first refund');
});

test('the reconcile check sees a refund row with no note, and stops seeing it once the note is issued', { skip }, async () => {
  await pay('p-cn2', 7975520);
  const before = await missingByCheck();
  // A refund row written the way insertRefundRow wrote them from 24 Nov to 17 Dec: no credit note.
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, date, amount, currency, amount_egp, payment_type, payment_method, status, source, refund_of_payment_id) VALUES ('r-cn2', ?, 'sub-cn', '2026-11-25', -300, 'EGP', -300, 'COURSE', 'خزنة', 'paid', 'refund', 'p-cn2')", [T]);
  assert.equal(await missingByCheck(), before + 1, 'the check counts the refund row without a note');
  const note = await inTransaction(conn => require('../../lib/refunds').issueRefundCreditNote(conn,
    { tenantId: T, refundId: 'r-cn2', sourcePaymentId: 'p-cn2', amount: 300, currency: 'EGP', date: '2026-11-25', actor: 'backfill' }));
  assert.match(note.document_number, /^CN-2026-\d{6}$/, 'dated the day the money went back');
  assert.equal(await missingByCheck(), before);
  const again = await inTransaction(conn => require('../../lib/refunds').issueRefundCreditNote(conn,
    { tenantId: T, refundId: 'r-cn2', sourcePaymentId: 'p-cn2', amount: 300, currency: 'EGP', date: '2026-11-25', actor: 'backfill' }));
  assert.equal(again.document_number, note.document_number, 'a second run issues nothing new');
});

test('a refund with no payment behind it gets no credit note', { skip }, async () => {
  const note = await inTransaction(conn => require('../../lib/refunds').issueRefundCreditNote(conn,
    { tenantId: T, refundId: 'r-cn3', sourcePaymentId: null, amount: 100, currency: 'EGP', date: '2026-12-01', actor: 'a' }));
  assert.equal(note, null);
});
