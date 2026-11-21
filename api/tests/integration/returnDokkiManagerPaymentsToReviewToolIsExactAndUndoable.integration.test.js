'use strict';
/**
 * 19 Nov 2026: tools/return-dokki-manager-payments-to-review.cjs puts the payments the Dokki manager recorded as confirmed (without a transfer, outside the two
 * desk boxes) back to «pending». On a private database: without --apply nothing is written, not even a backup file; --apply writes the backup first and
 * reverses exactly what each payment's confirmation made (the journal entry by an equal and opposite one, the unpaid commission and share, the order) and touches
 * no other payment; --undo puts every table back as it was (the books carry the reversal and its reversal: their net per account is what it was).
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const { ensureTenant } = require('./support/http');

const T = 'tenant-dokkitool-it';
const TOOL = path.resolve(__dirname, '..', '..', 'tools', 'return-dokki-manager-payments-to-review.cjs');
let pool; let workDir;

const TABLES = ['payments', 'crm_commissions', 'instructor_fees', 'orders', 'incoming_transfers', 'installment_plans', 'subscribers', 'enrollments',
  'certificate_requests', 'payment_audit_log', 'financial_audit_log', 'journal_entries'];
const LEDGER = ['journal_entries', 'journal_entry_lines'];
const AUDIT = ['payment_audit_log', 'financial_audit_log'];

const rowsOf = async (table, where = '') => (await pool.query(`SELECT * FROM \`${table}\` WHERE tenant_id=? ${where} ORDER BY id`, [T]))[0];
async function snapshot() {
  const out = {};
  for (const table of TABLES) out[table] = JSON.stringify(await rowsOf(table));
  const [lines] = await pool.query(
    `SELECT jel.* FROM journal_entry_lines jel JOIN journal_entries je ON je.id = jel.entry_id WHERE je.tenant_id=? ORDER BY jel.entry_id, jel.account_code, jel.debit, jel.credit`, [T]);
  out.journal_entry_lines = JSON.stringify(lines);
  return out;
}
// what the books say per payment and account (debit minus credit), the reversal and its reversal included
async function ledgerNet() {
  const [rows] = await pool.query(
    `SELECT je.ref_id, jel.account_code, ROUND(SUM(jel.debit - jel.credit), 2) AS net FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
      WHERE je.tenant_id=? GROUP BY je.ref_id, jel.account_code ORDER BY je.ref_id, jel.account_code`, [T]);
  return JSON.stringify(rows);
}
const sameTables = (a, b, skipTables, why) => {
  for (const table of Object.keys(a).filter(name => !skipTables.includes(name))) assert.equal(b[table], a[table], `${why}: ${table} is as it was`);
};
const run = (...args) => execFileSync(process.execPath, [TOOL, '--tenant', T, ...args], { cwd: workDir, env: process.env, encoding: 'utf8' });
const paymentRow = id => pool.query('SELECT * FROM payments WHERE id=? AND tenant_id=?', [id, T]).then(([rows]) => rows[0]);

async function pay(id, { method = 'انستا باي', recordedBy = 'dm@dokki.test', course = 'co-dt-1', subscriber = 'dt-sub' } = {}) {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, date, status, note)
     VALUES (?, ?, ?, ?, 1500, 'EGP', 'COURSE', ?, '2026-11-10 10:00:00', 'paid', 'ملاحظة أصلية')`, [id, T, subscriber, course, method]);
  await pool.query(
    `INSERT INTO payment_audit_log (id, tenant_id, payment_id, action, old_status, new_status, amount, subscriber_id, actor) VALUES (UUID(), ?, ?, 'create', NULL, 'paid', 1500, ?, ?)`,
    [T, id, subscriber, recordedBy]);
  const { postJournalEntry } = require('../../lib/finance');
  const entry = await postJournalEntry('payment', id, '2026-11-10', `دفعة ${id}`, [
    { account_code: '1100', account_name: 'نقدية وبنوك', debit: 1500, credit: 0 },
    { account_code: '4100', account_name: 'إيرادات كورسات', debit: 0, credit: 1500 },
  ], 'seed', pool, T, { branch: 'DAQQI' });
  assert.ok(entry, 'the seeded journal entry was accepted');
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkitool-'));
  for (const id of ['co-dt-1', 'co-dt-2']) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar)
       VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000, 600)`, [id, T]);
  }
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, branch_id) VALUES
       ('st-dt-mgr', ?, 'مديرة الدقي', 'dm@dokki.test', '1011112222', 'daqqi_manager', 1, '2025-01-01', 'branch-other'),
       ('st-dt-acc', ?, 'المحاسب', 'acc@dokki.test', '1011112223', 'accountant', 1, '2025-01-01', 'branch-other')`, [T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES
       ('dt-sub', ?, 'عميلة', '01055500001', 'dt@x.test', 'DAQQI', 1, '2026-01-01 10:00:00'),
       ('dt-sub-plan', ?, 'عميلة بخطة', '01055500002', 'dt2@x.test', 'DAQQI', 1, '2026-01-01 10:00:00')`, [T, T]);
  // A: the one that goes back — a commission and a share not yet paid, an order, a certificate-free course payment
  await pay('p-dt-a');
  await pool.query("INSERT INTO crm_commissions (id, tenant_id, staff_id, payment_id, payment_amount, commission_amount, month, year, status) VALUES ('cm-dt-a', ?, 'st-dt-acc', 'p-dt-a', 1500, 75, 11, 2026, 'PENDING')", [T]);
  await pool.query("INSERT INTO instructor_fees (id, tenant_id, staff_id, fee_type, total_amount, currency, period_month, period_year, status, source_payment_id) VALUES ('if-dt-a', ?, 'st-dt-acc', 'lecture', 200, 'EGP', 11, 2026, 'pending', 'p-dt-a')", [T]);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, created_at, updated_at)
     VALUES ('p-dt-a', ?, 'COURSE', 'co-dt-1', 'كورس', 1500, 'EGP', 'انستا باي', 'عميلة', 'PAID', 'dt-sub', '2026-11-10 10:00:00', '2026-11-10 11:00:00')`, [T]);
  // B: a desk box — stays confirmed. C: a transfer is linked. D: its commission is in a payroll run. E: recorded by the accountant. F: its item has an instalment plan.
  await pay('p-dt-b', { method: 'خزنة الدقي - كاش' });
  await pay('p-dt-c');
  await pool.query("INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, received_on, payment_id) VALUES ('tr-dt-c', ?, 1500, 'EGP', 'انستا باي', 'DT-C', '2026-11-10', 'p-dt-c')", [T]);
  await pay('p-dt-d');
  await pool.query("INSERT INTO crm_commissions (id, tenant_id, staff_id, payment_id, payment_amount, commission_amount, month, year, status) VALUES ('cm-dt-d', ?, 'st-dt-acc', 'p-dt-d', 1500, 75, 11, 2026, 'INCLUDED_IN_PAYROLL')", [T]);
  await pay('p-dt-e', { recordedBy: 'acc@dokki.test' });
  await pay('p-dt-f', { course: 'co-dt-2', subscriber: 'dt-sub-plan' });
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, total_amount, installments_count, installment_amounts, due_dates, paid_dates)
     VALUES ('ip-dt-f', ?, 'dt-sub-plan', 'co-dt-2', 3000, 2, '[1500,1500]', '["2026-11-10","2027-01-01"]', '["2026-11-10",null]')`, [T]);
});
after(async () => {
  if (!ENABLED) return;
  await pool.end().catch(() => {});
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

test('without --apply nothing is written, not even a backup file', { skip }, async () => {
  const seeded = await snapshot();
  const out = run();
  assert.match(out, /p-dt-a/, 'the payment that would go back is listed');
  assert.doesNotMatch(out, /p-dt-b|p-dt-c|p-dt-e/, 'the desk box, the linked and the accountant\'s payment are not');
  sameTables(seeded, await snapshot(), [], 'dry run');
  assert.deepEqual(fs.readdirSync(workDir), [], 'no file was written');
});

test('--apply reverses exactly what the confirmation made, backs up first, and touches no other payment; --undo puts everything back', { skip }, async () => {
  const seeded = await snapshot();
  const seededNet = await ledgerNet();
  const backupFile = path.join(workDir, 'backup.json');
  const out = run('--apply', '--backup', backupFile);
  assert.match(out, /p-dt-d.*مسير مرتبات/, 'the payroll-held one is listed as left');
  assert.match(out, /p-dt-f.*خطة أقساط/, 'the one on an item with an instalment plan is listed as left');

  // the backup: complete, and written for the payment that went back only
  const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  assert.deepEqual(backup.entries.map(entry => entry.payment.id), ['p-dt-a']);
  const [saved] = backup.entries;
  assert.equal(saved.applied, true);
  assert.equal(saved.journal.length, 2);
  assert.deepEqual(saved.commissions.map(row => row.id), ['cm-dt-a']);
  assert.deepEqual(saved.fees.map(row => row.id), ['if-dt-a']);
  assert.deepEqual(saved.orders.map(row => [row.id, row.status]), [['p-dt-a', 'PAID']]);

  // what changed
  const after = await snapshot();
  const a = await paymentRow('p-dt-a');
  assert.equal(a.status, 'pending');
  assert.match(a.note, /ملاحظة أصلية/);
  assert.equal((await rowsOf('crm_commissions', "AND payment_id='p-dt-a'")).length, 0, 'the unpaid commission is gone');
  assert.equal((await rowsOf('instructor_fees', "AND source_payment_id='p-dt-a'")).length, 0, 'the unpaid share is gone');
  assert.equal((await rowsOf('orders', "AND id='p-dt-a'"))[0].status, 'PENDING');
  const [[reversal]] = await pool.query("SELECT id FROM journal_entries WHERE tenant_id=? AND ref_type='payment_unconfirm' AND ref_id='p-dt-a'", [T]);
  const [reversed] = await pool.query('SELECT account_code, debit, credit FROM journal_entry_lines WHERE entry_id=? ORDER BY account_code', [reversal.id]);
  assert.deepEqual(reversed.map(line => [line.account_code, Number(line.debit), Number(line.credit)]), [['1100', 0, 1500], ['4100', 1500, 0]], 'the same lines the other way round');
  const net = JSON.parse(await ledgerNet()).filter(row => row.ref_id === 'p-dt-a');
  assert.ok(net.length === 2 && net.every(row => Number(row.net) === 0), 'the books net to nothing for the payment');
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM payment_audit_log WHERE tenant_id=? AND payment_id='p-dt-a' AND action='update'", [T]))[0][0].n, 1);
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM financial_audit_log WHERE tenant_id=? AND entity_id='p-dt-a' AND action='return_to_review'", [T]))[0][0].n, 1);

  // nothing else was touched: every row of the other payments, in every table, is as it was
  for (const id of ['p-dt-b', 'p-dt-c', 'p-dt-d', 'p-dt-e', 'p-dt-f']) assert.equal((await paymentRow(id)).status, 'paid', `${id} is still confirmed`);
  for (const table of ['incoming_transfers', 'installment_plans', 'subscribers', 'enrollments', 'certificate_requests']) assert.equal(after[table], seeded[table], `${table} is as it was`);
  assert.equal(JSON.stringify(await rowsOf('crm_commissions', "AND payment_id<>'p-dt-a'")), JSON.stringify(JSON.parse(seeded.crm_commissions).filter(row => row.payment_id !== 'p-dt-a')));
  const paymentsOtherThanA = rows => JSON.stringify(rows.filter(row => row.id !== 'p-dt-a'));
  assert.equal(paymentsOtherThanA(JSON.parse(after.payments)), paymentsOtherThanA(JSON.parse(seeded.payments)));

  // undo: every table as seeded, except that the books and the audit trails only grow
  const undone = run('--undo', backupFile);
  assert.match(undone, /اتراجع عن 1 من 1/);
  const restored = await snapshot();
  sameTables(seeded, restored, [...LEDGER, ...AUDIT], 'undo');
  assert.equal(await ledgerNet(), seededNet, 'the books net to what they were');
  for (const table of AUDIT) {
    const seededRows = JSON.parse(seeded[table]); const nowRows = JSON.parse(restored[table]);
    const byId = new Map(nowRows.map(row => [row.id, JSON.stringify(row)]));
    assert.ok(seededRows.every(row => byId.get(row.id) === JSON.stringify(row)), `${table}: the rows that were there are untouched`);
    assert.ok(nowRows.length > seededRows.length, `${table}: the return and its undo are on record`);
  }
  // a second undo does nothing (the payment is confirmed again)
  assert.match(run('--undo', backupFile), /اتراجع عن 0 من 1/);
  sameTables(restored, await snapshot(), [], 'second undo');
});
