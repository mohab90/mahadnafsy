#!/usr/bin/env node
'use strict';

/**
 * 19 Nov 2026, «كل الدفعات اللي نشوى سجلتها واتأكدت لوحدها بانستا باي أو فودافون كاش ترجع للمراجعة والربط».
 *
 * Until the rule was fixed (lib/paymentApprovalPolicy.js confirmsOnEntry), a payment the Dokki manager recorded into a box named «خزنة الدقي - …» or any
 * other transfer method could be stored confirmed as she typed it, with no transfer behind it. This puts each such payment back to «pending», where the
 * accountant or customer service confirms it by linking the transfer that brought it (the ordinary review, routes/core/financepay.js).
 *
 *   node tools/return-dokki-manager-payments-to-review.cjs                       # the list — nothing is written
 *   node tools/return-dokki-manager-payments-to-review.cjs --staff nashwa@x.com  # only this Dokki manager (email or staff id)
 *   node tools/return-dokki-manager-payments-to-review.cjs --apply [--backup <file>]
 *   node tools/return-dokki-manager-payments-to-review.cjs --undo <backup file>
 *
 * Which payments: confirmed («paid»), not deleted, recorded as confirmed by a member of staff whose role is daqqi_manager (the payment's own audit trail:
 * payment_audit_log, action create, new status paid), in a box that is neither the Dokki cash box nor the Dokki visa, with no transfer linked and no
 * refund taken from it.
 *
 * For each, in one transaction:
 *   - the journal entry it posted is reversed by an entry of its own (ref_type payment_unconfirm) — confirming it again posts it afresh;
 *   - the commission and the instructor's share it earned, still unpaid, are removed (confirming writes them again); a payment whose commission or share a
 *     payroll run already holds is left as it is and listed, and so is one on an item that has an instalment plan (the plan keeps the money it was paid);
 *   - its status becomes pending, its order follows, a certificate it paid for is recounted;
 *   - one row in payment_audit_log and one in financial_audit_log.
 * Access to the course is left as it is.
 *
 * --apply first writes every touched row to the backup file (default: ./dokki-manager-review-backup-<time>.json) and refuses to start if it cannot.
 * --undo reads that file and puts back each payment that is still pending with no transfer linked: the reversal is reversed, the removed rows return.
 * Reads the .env beside the api. Never run on production without the owner.
 */

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const valueOf = name => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : null; };
const APPLY = flag('--apply');
const UNDO = valueOf('--undo');
const STAFF = valueOf('--staff');
const TENANT = valueOf('--tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const ACTOR = 'tool:return-dokki-manager-payments-to-review';
const NOTE = 'رجعت للمراجعة والربط: اتأكدت لوحدها وقت التسجيل من غير تحويل';

const { pool } = require('../lib/db');
const { postJournalEntry, logPaymentAudit, logFinancialAudit } = require('../lib/finance');
const { isDeskBox } = require('../lib/paymentApprovalPolicy');
const { syncCertificateRequest } = require('../lib/certificatePayments');
const { dateOnlyInTimeZone } = require('../lib/dates');

const money = value => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const day = value => (value instanceof Date ? dateOnlyInTimeZone(value) : String(value || '').slice(0, 10));
const PAYROLL_COMMISSION = new Set(['INCLUDED_IN_PAYROLL', 'PAID']);
const PAYROLL_FEE = new Set(['included_in_payroll', 'paid']);

async function candidates(db) {
  const [rows] = await db.query(
    `SELECT p.id, p.subscriber_id, p.amount, p.currency, p.payment_method, p.date, p.receipt_no, p.branch, p.status, p.note,
            p.payment_type, p.certificate_request_id, p.transaction_id,
            s.name AS client_name, s.client_code, a.actor AS recorded_by, st.name AS recorder_name
       FROM payments p
       JOIN payment_audit_log a ON a.payment_id = p.id AND a.tenant_id = p.tenant_id AND a.action = 'create' AND a.new_status = 'paid'
       JOIN staff st ON st.tenant_id = p.tenant_id AND LOWER(st.role) = 'daqqi_manager'
                    AND (LOWER(st.email) = LOWER(a.actor) OR st.id = a.actor)
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'paid'
        ${STAFF ? 'AND (LOWER(st.email) = LOWER(?) OR st.id = ?)' : ''}
        AND NOT EXISTS (SELECT 1 FROM incoming_transfers t WHERE t.tenant_id = p.tenant_id AND t.payment_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.tenant_id = p.tenant_id AND r.payment_id = p.id AND r.status IN ('approved','done','refunded'))
      ORDER BY p.date, p.id`,
    STAFF ? [TENANT, STAFF, STAFF] : [TENANT]);
  return rows.filter(row => !isDeskBox(row.payment_method));
}

/** What would block it: a commission or share a payroll run already holds, or an instalment plan on the item. */
async function blockerOf(db, paymentId) {
  // an instalment plan of the item follows the money it was paid (lib/planFollowsMoney.js) and nothing takes a payment back out of it
  const [plans] = await db.query(
    `SELECT 1 FROM payments p JOIN installment_plans ip ON ip.tenant_id = p.tenant_id AND ip.subscriber_id = p.subscriber_id
        AND ip.course_id <=> p.course_id AND ip.bundle_id <=> p.bundle_id WHERE p.tenant_id=? AND p.id=? LIMIT 1`, [TENANT, paymentId]);
  if (plans.length) return 'الدفعة على بند ليه خطة أقساط — بتتراجع بإيد المحاسب';
  const [commissions] = await db.query('SELECT status FROM crm_commissions WHERE tenant_id=? AND payment_id=?', [TENANT, paymentId]);
  const [fees] = await db.query('SELECT status FROM instructor_fees WHERE tenant_id=? AND source_payment_id=?', [TENANT, paymentId]);
  if (commissions.some(row => PAYROLL_COMMISSION.has(String(row.status).toUpperCase()))) return 'عمولتها داخلة في مسير مرتبات';
  if (fees.some(row => PAYROLL_FEE.has(String(row.status).toLowerCase()))) return 'حصة المحاضر منها داخلة في مسير مرتبات';
  return null;
}

async function snapshot(db, payment) {
  const [journal] = await db.query(
    `SELECT jel.account_code, jel.account_name, jel.debit, jel.credit, je.branch, je.branch_id
       FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
      WHERE je.tenant_id=? AND je.ref_type='payment' AND je.ref_id=?`, [TENANT, payment.id]);
  const [commissions] = await db.query(
    "SELECT * FROM crm_commissions WHERE tenant_id=? AND payment_id=? AND status='PENDING'", [TENANT, payment.id]);
  const [fees] = await db.query(
    "SELECT * FROM instructor_fees WHERE tenant_id=? AND source_payment_id=? AND status IN ('pending','approved')", [TENANT, payment.id]);
  const [orders] = await db.query(
    'SELECT id, status, updated_at FROM orders WHERE tenant_id=? AND deleted_at IS NULL AND (id=? OR transaction_id=?)',
    [TENANT, payment.id, payment.transaction_id || payment.id]);
  return { payment, journal, commissions, fees, orders };
}

// A row read back from the JSON file: dates were written as ISO instants (mysql2 writes a Date back the way it read it), objects were JSON columns.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const fromBackup = value => {
  if (typeof value === 'string' && ISO.test(value)) return new Date(value);
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value;
};

const mirror = lines => lines.map(line => ({
  account_code: line.account_code, account_name: line.account_name, debit: Number(line.credit), credit: Number(line.debit),
}));

async function inTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

async function returnToReview(entry) {
  const { payment } = entry;
  return inTransaction(async conn => {
    const [[now]] = await conn.query(
      `SELECT status, deleted_at, (SELECT COUNT(*) FROM incoming_transfers t WHERE t.tenant_id=p.tenant_id AND t.payment_id=p.id) AS linked
         FROM payments p WHERE id=? AND tenant_id=? FOR UPDATE`, [payment.id, TENANT]);
    if (!now || now.deleted_at || now.status !== 'paid' || Number(now.linked) > 0) return 'اتغيرت من وقت النسخة — اتسابت';
    const blocked = await blockerOf(conn, payment.id);
    if (blocked) return blocked;
    const today = dateOnlyInTimeZone();
    if (entry.journal.length) {
      const journalId = await postJournalEntry('payment_unconfirm', payment.id, today,
        `رجوع دفعة للمراجعة ${payment.amount} ${payment.currency || 'EGP'} — ${payment.payment_method || ''}`,
        mirror(entry.journal), ACTOR, conn, TENANT, { branch: entry.journal[0].branch || payment.branch || null, branchId: entry.journal[0].branch_id || null });
      if (!journalId) throw new Error(`reversal journal refused for ${payment.id}`);
      entry.reversalJournalId = journalId;
    }
    if (entry.commissions.length) await conn.query('DELETE FROM crm_commissions WHERE tenant_id=? AND id IN (?)', [TENANT, entry.commissions.map(row => row.id)]);
    if (entry.fees.length) await conn.query('DELETE FROM instructor_fees WHERE tenant_id=? AND id IN (?)', [TENANT, entry.fees.map(row => row.id)]);
    await conn.query(
      `UPDATE payments SET status='pending', note=CONCAT(COALESCE(note,''), IF(COALESCE(note,'')='', '', ' | '), ?) WHERE id=? AND tenant_id=?`,
      [NOTE, payment.id, TENANT]);
    if (entry.orders.length) await conn.query("UPDATE orders SET status='pending', updated_at=NOW() WHERE tenant_id=? AND id IN (?)", [TENANT, entry.orders.map(row => row.id)]);
    if (payment.certificate_request_id) await syncCertificateRequest(conn, TENANT, payment.certificate_request_id, { takenBack: payment.amount });
    await logPaymentAudit(payment.id, 'update', 'paid', 'pending', payment.amount, payment.subscriber_id, ACTOR, TENANT, conn, true);
    await logFinancialAudit({
      entityType: 'payment', entityId: payment.id, action: 'return_to_review',
      oldData: { status: 'paid', method: payment.payment_method }, newData: { status: 'pending', reason: NOTE },
      amount: Number(payment.amount) || 0, actor: ACTOR, tenantId: TENANT, db: conn, strict: true,
    });
    return null;
  });
}

async function putBack(entry) {
  const { payment } = entry;
  return inTransaction(async conn => {
    const [[now]] = await conn.query(
      `SELECT status, deleted_at, (SELECT COUNT(*) FROM incoming_transfers t WHERE t.tenant_id=p.tenant_id AND t.payment_id=p.id) AS linked
         FROM payments p WHERE id=? AND tenant_id=? FOR UPDATE`, [payment.id, TENANT]);
    if (!now || now.deleted_at || now.status !== 'pending' || Number(now.linked) > 0) return 'اتراجعت أو اتأكدت من بعد الأداة — اتسابت';
    if (entry.journal.length) {
      const journalId = await postJournalEntry('payment_unconfirm_undo', payment.id, dateOnlyInTimeZone(),
        `تراجع عن رجوع الدفعة للمراجعة ${payment.amount} ${payment.currency || 'EGP'}`,
        entry.journal.map(line => ({ account_code: line.account_code, account_name: line.account_name, debit: Number(line.debit), credit: Number(line.credit) })),
        ACTOR, conn, TENANT, { branch: entry.journal[0].branch || payment.branch || null, branchId: entry.journal[0].branch_id || null });
      if (!journalId) throw new Error(`undo journal refused for ${payment.id}`);
    }
    for (const [table, rows] of [['crm_commissions', entry.commissions], ['instructor_fees', entry.fees]]) {
      for (const row of rows) {
        const columns = Object.keys(row);
        await conn.query(`INSERT IGNORE INTO ${table} (${columns.map(c => `\`${c}\``).join(',')}) VALUES (?)`, [columns.map(c => fromBackup(row[c]))]);
      }
    }
    await conn.query('UPDATE payments SET status=?, note=? WHERE id=? AND tenant_id=?', [payment.status, payment.note, payment.id, TENANT]);
    for (const order of entry.orders) await conn.query('UPDATE orders SET status=?, updated_at=? WHERE id=? AND tenant_id=?', [order.status, fromBackup(order.updated_at), order.id, TENANT]);
    if (payment.certificate_request_id) await syncCertificateRequest(conn, TENANT, payment.certificate_request_id);
    await logPaymentAudit(payment.id, 'update', 'pending', payment.status, payment.amount, payment.subscriber_id, ACTOR, TENANT, conn, true);
    await logFinancialAudit({
      entityType: 'payment', entityId: payment.id, action: 'return_to_review_undone',
      oldData: { status: 'pending' }, newData: { status: payment.status },
      amount: Number(payment.amount) || 0, actor: ACTOR, tenantId: TENANT, db: conn, strict: true,
    });
    return null;
  });
}

function print(rows, reasons = new Map()) {
  console.log(`${rows.length} دفعة — ${money(rows.reduce((sum, row) => sum + Number(row.amount || 0), 0))} (بعملاتها)`);
  for (const row of rows) {
    const why = reasons.get(row.id);
    console.log([
      day(row.date), row.receipt_no ? `إيصال ${row.receipt_no}` : 'بدون إيصال', `${row.client_name || '—'}${row.client_code ? ` (${row.client_code})` : ''}`,
      `${money(row.amount)} ${row.currency || 'EGP'}`, row.payment_method || '—', `سجلتها: ${row.recorder_name || row.recorded_by}`, row.id,
      ...(why ? [`⚠ ${why}`] : []),
    ].join(' | '));
  }
}

(async () => {
  if (UNDO) {
    const backup = JSON.parse(fs.readFileSync(UNDO, 'utf8'));
    if (backup.tenantId !== TENANT) throw new Error(`the backup is for ${backup.tenantId}, not ${TENANT}`);
    let undone = 0;
    for (const entry of backup.entries.filter(item => item.applied)) {
      const why = await putBack(entry);
      console.log(`${entry.payment.id}: ${why || 'رجعت زي ما كانت'}`);
      if (!why) undone += 1;
    }
    console.log(`اتراجع عن ${undone} من ${backup.entries.filter(item => item.applied).length}`);
    return;
  }

  const rows = await candidates(pool);
  const reasons = new Map();
  for (const row of rows) { const blocked = await blockerOf(pool, row.id); if (blocked) reasons.set(row.id, blocked); }
  print(rows, reasons);
  if (!APPLY) { console.log('\nتجربة بس — مفيش حاجة اتكتبت. للتنفيذ: --apply'); return; }

  const file = path.resolve(valueOf('--backup') || `dokki-manager-review-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const entries = [];
  for (const row of rows.filter(item => !reasons.has(item.id))) entries.push(await snapshot(pool, row));
  const backup = { tool: ACTOR, tenantId: TENANT, takenAt: new Date().toISOString(), entries };
  fs.writeFileSync(file, JSON.stringify(backup, null, 1));
  console.log(`\nالنسخة: ${file}`);
  let done = 0;
  for (const entry of entries) {
    const why = await returnToReview(entry);
    entry.applied = !why;
    if (why) console.log(`${entry.payment.id}: ${why}`); else done += 1;
    fs.writeFileSync(file, JSON.stringify(backup, null, 1));
  }
  console.log(`رجعت للمراجعة: ${done} من ${entries.length}. للتراجع: --undo ${file}`);
})()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => pool.end().catch(() => {}));
