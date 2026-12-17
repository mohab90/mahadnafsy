'use strict';
/**
 * A payment confirmed, sent back to review and confirmed again holds its money in the books once — and taking it back again takes it back once
 * (lib/paymentJournalNet.js, 9 Dec 2026). Mirroring every 'payment' entry it ever had reversed the first confirmation twice: pay-1794600725843
 * (500 EGP) read paid with zero revenue and zero cash. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-netrev-it';
let pool; let postJournalEntry; let unlinkPaymentTransfers; let netPaymentLines;

const LINES = amount => [
  { account_code: '1100', account_name: 'النقدية', debit: amount, credit: 0 },
  { account_code: '4100', account_name: 'إيرادات الكورسات', debit: 0, credit: amount },
];
const swap = lines => lines.map(line => ({ ...line, debit: line.credit, credit: line.debit }));

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [TENANT]).catch(() => {});
  for (const table of ['journal_entries', 'payment_audit_log', 'financial_audit_log', 'incoming_transfers', 'payments', 'subscribers']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}
const net = async (paymentId, account) => {
  const [[row]] = await pool.query(
    `SELECT COALESCE(SUM(jel.debit - jel.credit), 0) AS net FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
      WHERE je.tenant_id=? AND je.ref_id=? AND jel.account_code=?`, [TENANT, paymentId, account]);
  return Number(row.net);
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ postJournalEntry } = require('../../lib/finance'));
  ({ unlinkPaymentTransfers } = require('../../lib/unlinkPaymentTransfers'));
  ({ netPaymentLines } = require('../../lib/paymentJournalNet'));
  await clean();
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('a payment confirmed twice and sent back once holds its amount once', { skip }, async () => {
  const id = 'pay-netrev-1';
  await postJournalEntry('payment', id, '2026-11-13', 'دفعة', LINES(500), 'it', pool, TENANT);
  await postJournalEntry('payment_unconfirm', id, '2026-11-23', 'رجوع', swap(LINES(500)), 'it', pool, TENANT);
  await postJournalEntry('payment', id, '2026-11-24', 'دفعة تاني', LINES(500), 'it', pool, TENANT);
  const held = await netPaymentLines(pool, TENANT, id);
  assert.deepEqual(held.lines.map(line => [line.account_code, line.debit, line.credit]).sort(), [['1100', 500, 0], ['4100', 0, 500]]);
  assert.equal(held.entryDate, '2026-11-24');
});

test('«فك الربط» on a payment confirmed twice takes it back once: cash and revenue at zero, not −500', { skip }, async () => {
  const id = 'pay-netrev-2';
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, email, phone) VALUES ('sub-netrev', ?, 'عميل', 'netrev@example.test', '01000000000')", [TENANT]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, linked_transfer_id, created_at)
     VALUES (?, ?, 'sub-netrev', 500, 'EGP', 'COURSE', 'فودافون كاش 4645', 'paid', '2026-11-13', 'tr-netrev-2', NOW())`, [id, TENANT]);
  await postJournalEntry('payment', id, '2026-11-13', 'دفعة', LINES(500), 'it', pool, TENANT);
  await postJournalEntry('payment_unconfirm', id, '2026-11-23', 'رجوع', swap(LINES(500)), 'it', pool, TENANT);
  await postJournalEntry('payment', id, '2026-11-24', 'دفعة تاني', LINES(500), 'it', pool, TENANT);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await unlinkPaymentTransfers(conn, { tenantId: TENANT, paymentId: id, actor: { name: 'الإدارة' }, changesConfirmed: true });
    await conn.commit();
    assert.equal(result.returnedToReview, true);
  } finally { conn.release(); }

  assert.equal(await net(id, '1100'), 0);
  assert.equal(await net(id, '4100'), 0);
  const [[payment]] = await pool.query('SELECT status FROM payments WHERE tenant_id=? AND id=?', [TENANT, id]);
  assert.equal(payment.status, 'pending');
  // Confirmed a third time, it holds its 500 once — the books agree with «مدفوعة».
  await postJournalEntry('payment', id, '2026-11-24', 'دفعة تالت', LINES(500), 'it', pool, TENANT);
  assert.equal(await net(id, '1100'), 500);
  assert.equal(await net(id, '4100'), -500);
});
