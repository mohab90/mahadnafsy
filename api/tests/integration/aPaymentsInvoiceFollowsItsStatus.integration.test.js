'use strict';
/**
 * 17 Dec 2026: an invoice stands only on money received. Confirmed, a payment is invoiced; sent back to review (lib/unlinkPaymentTransfers.js) its
 * invoice is cancelled by a credit note; confirmed again it is invoiced again, once, and the receipt and the client's page show the new number; voided
 * (lib/paymentCorrections.js) whatever invoice stands is cancelled. The daily check finds an invoice left standing on money not received, and the
 * backfill's function clears it without issuing twice. Real MariaDB. Only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-invstatus-it';
let pool;

const inTransaction = async work => {
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
};
const confirm = (id, amount = 500) => require('../../lib/finance').postPaymentJournal({ paymentId: id, amount, currency: 'EGP', payType: 'COURSE', date: '2026-12-01', actor: 'it', tenantId: TENANT }, pool);
const insertPaid = async (id, amount = 500) => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, amount_egp, payment_type, payment_method, status, date, created_at)
     VALUES (?, ?, 'sub-invst', ?, 'EGP', ?, 'COURSE', 'خزنة', 'paid', '2026-12-01', NOW())`, [id, TENANT, amount, amount]);
  assert.ok(await confirm(id, amount), 'the payment journal posts');
};
const documents = async id => {
  const [rows] = await pool.query(
    `SELECT document_type, source_type, source_id, amount, document_number, related_document_id FROM financial_documents
      WHERE tenant_id=? AND (source_id=? OR source_id LIKE CONCAT(?, '#%')) ORDER BY created_at, document_number`, [TENANT, id, id]);
  return rows.map(row => ({ ...row, amount: Number(row.amount) }));
};
const standing = async id => (await require('../../lib/financialDocuments').invoicesOfPayment(pool, TENANT, id)).filter(inv => inv.open_amount > 0.004);
const checkCount = async () => {
  const check = require('../../lib/reconcileChecks').CHECKS.find(c => c.key === 'invoice_standing_on_money_not_received');
  const [[row]] = await pool.query(`${check.sql} AND inv.tenant_id=?`, [TENANT]);
  return Number(row.n);
};
const unlink = id => inTransaction(conn => require('../../lib/unlinkPaymentTransfers').unlinkPaymentTransfers(conn, { tenantId: TENANT, paymentId: id, actor: { name: 'المحاسب' }, ownerPowers: true }));

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [TENANT]).catch(() => {});
  await pool.query('UPDATE financial_documents SET related_document_id=NULL WHERE tenant_id=?', [TENANT]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'financial_documents', 'finance_document_sequences', 'incoming_transfers', 'notifications', 'payments', 'subscribers']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await require('./support/http').ensureTenant(pool, TENANT);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, email, phone) VALUES ('sub-invst', ?, 'عميل', 'invst@example.test', '01066699770')", [TENANT]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('confirmed, back to review, confirmed again: one invoice stands at a time, and the receipt shows the one that stands', { skip }, async () => {
  await insertPaid('pay-invst-1');
  // Confirmed against a transfer, the way «فك الربط» finds it.
  await pool.query(
    `INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, sender_name, received_on, payment_id, linked_at)
     VALUES ('tr-invst-1', ?, 500, 'EGP', 'خزنة', '77001122', 'المحوِّل', CURDATE(), 'pay-invst-1', NOW())`, [TENANT]);
  await pool.query("UPDATE payments SET linked_transfer_id='tr-invst-1' WHERE tenant_id=? AND id='pay-invst-1'", [TENANT]);
  const [first] = await standing('pay-invst-1');
  assert.match(first.document_number, /^INV-\d{4}-\d{6}$/);

  await unlink('pay-invst-1');
  assert.deepEqual(await standing('pay-invst-1'), [], 'back in review, no invoice stands');
  const unconfirmNote = (await documents('pay-invst-1')).find(doc => doc.source_type === 'payment_unconfirm');
  assert.deepEqual([unconfirmNote.document_type, unconfirmNote.amount, unconfirmNote.related_document_id], ['credit_note', 500, first.id]);
  assert.equal(await checkCount(), 0, 'the daily check is quiet: the invoice was cancelled');

  await pool.query("UPDATE payments SET status='paid' WHERE tenant_id=? AND id='pay-invst-1'", [TENANT]);
  await confirm('pay-invst-1');
  const now = await standing('pay-invst-1');
  assert.equal(now.length, 1, 'confirmed again, it is invoiced again — once');
  assert.notEqual(now[0].id, first.id);
  assert.equal(now[0].source_type, 'payment_reissue');
  assert.equal(now[0].open_amount, 500);
  await confirm('pay-invst-1');
  assert.equal((await standing('pay-invst-1')).length, 1, 'a second posting does not invoice it a third time');

  const { currentInvoiceNumberSql } = require('../../lib/financialDocuments');
  const [[shown]] = await pool.query(`SELECT ${currentInvoiceNumberSql('p')} AS n FROM payments p WHERE p.tenant_id=? AND p.id='pay-invst-1'`, [TENANT]);
  assert.equal(shown.n, now[0].document_number, 'the receipt and the client\'s page show the invoice that stands, not the cancelled one');

  const voided = await inTransaction(conn => require('../../lib/paymentCorrections').voidPayment(conn, { tenantId: TENANT, paymentId: 'pay-invst-1', actor: 'admin', reason: 'غلط' }));
  assert.ok(voided.creditNote, 'voiding cancels the reissued invoice');
  assert.deepEqual(await standing('pay-invst-1'), []);
});

test('the daily check finds an invoice left standing on a voided payment; the backfill function clears it once', { skip }, async () => {
  await insertPaid('pay-invst-2', 700);
  // Voided the way it was before 17 Dec 2026: the row archived, the invoice left alone.
  await pool.query("UPDATE payments SET deleted_at=NOW() WHERE tenant_id=? AND id='pay-invst-2'", [TENANT]);
  assert.equal(await checkCount(), 1);
  const { creditInvoicesOfPayment } = require('../../lib/financialDocuments');
  const notes = await inTransaction(conn => creditInvoicesOfPayment(conn, { tenantId: TENANT, paymentId: 'pay-invst-2', reason: 'payment_void', actor: 'backfill' }));
  assert.deepEqual(notes.map(note => Number(note.amount)), [700]);
  assert.equal(await checkCount(), 0);
  const again = await inTransaction(conn => creditInvoicesOfPayment(conn, { tenantId: TENANT, paymentId: 'pay-invst-2', reason: 'payment_void', actor: 'backfill' }));
  assert.deepEqual(again, [], 'a second run issues nothing');
});
