#!/usr/bin/env node
'use strict';

/**
 * S16 (review of 25 Nov 2026) — «الأرباح والخسائر مقابل سجل الدفعات متضاربين (465,984 مقابل 574,546)». READ-ONLY: a read-only transaction, only SELECTs.
 *
 *   node tools/reconcile-income-month.cjs --month=2026-10          # one Cairo month
 *   node tools/reconcile-income-month.cjs --month=2026-10 --examples=30
 *
 * The two figures come from two places that are meant to agree:
 *   - the profit-and-loss screen: journal_entries lines on accounts 4xxx (credit − debit) with entry_date in the month  (routes/analytics/financial.js)
 *   - «سجل الدفعات»: payments.amount_egp of the paid / confirmed, not deleted payments with their date in the month     (routes/finance-payments-register.js)
 * This prints both, then the difference by cause — each cause is a different way the two can part, so the owner sees which one carries the gap:
 *   A. payments in the month with NO journal entry (money in the register, nothing in the books)
 *   B. payments whose journal credit differs from their amount_egp (a rate or a correction applied to one side only)
 *   C. journal entries of payments that are deleted, not paid, or dated in another month (books count what the register does not)
 *   D. entries that are not a payment's own: voids and refunds posted on the day they were made (a void in November of an October payment lowers November in the books and October in the register), and manual adjustments
 * Then the same by payment type and status, so a type that sits in one list only (pending counted, certificates in a separate account) is seen at once.
 * Reads the .env beside it.
 */

const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');

const arg = (name, fallback) => { const hit = process.argv.find(item => item.startsWith(`--${name}=`)); return hit ? hit.slice(name.length + 3) : fallback; };
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
const EXAMPLES = Math.max(1, Math.min(200, Number.parseInt(arg('examples', '12'), 10) || 12));
const cairoMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/.test(arg('month', '')) ? arg('month') : cairoMonth();
const [YEAR, MON] = MONTH.split('-').map(Number);
const FROM = `${MONTH}-01`;
const TO = `${MON === 12 ? YEAR + 1 : YEAR}-${String(MON === 12 ? 1 : MON + 1).padStart(2, '0')}-01`; // exclusive
const { cairoDayStartUtc } = require(path.join(API_ROOT, 'lib', 'dates.js'));
// payments.date is an instant, so the month is Cairo's month as UTC instants; a journal entry_date is a plain date.
const PFROM = cairoDayStartUtc(FROM);
const PTO = cairoDayStartUtc(TO);
const fmt = value => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  await db.query('SET SESSION TRANSACTION READ ONLY');
  const one = async (sql, params) => (await db.query(sql, params))[0][0];
  const list = async (sql, params) => (await db.query(sql, params))[0];
  const show = (title, rows, shape) => {
    console.log(`\n${title}`);
    for (const row of rows) console.log(`   ${shape(row)}`);
  };

  console.log(`Income reconciliation — tenant ${TENANT}, ${MONTH} (read-only; nothing is changed)`);
  const incomeLines = 'jel.account_code LIKE \'4%\'';
  const ledger = await one(
    `SELECT COALESCE(SUM(CASE WHEN ${incomeLines} THEN jel.credit - jel.debit ELSE 0 END), 0) AS income
       FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
      WHERE je.tenant_id = ? AND je.entry_date >= ? AND je.entry_date < ?`, [TENANT, FROM, TO]);
  const register = await one(
    `SELECT COALESCE(SUM(p.amount_egp), 0) AS income, COUNT(*) AS n FROM payments p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND p.date >= ? AND p.date < ?`, [TENANT, PFROM, PTO]);
  console.log(`\n  the books (profit and loss) ........ ${fmt(ledger.income)}`);
  console.log(`  the register (payments) ............ ${fmt(register.income)}   (${register.n} payments)`);
  console.log(`  difference (register − books) ...... ${fmt(Number(register.income) - Number(ledger.income))}`);

  // A. paid, in the month, no journal entry of its own
  const a = await one(
    `SELECT COUNT(*) AS n, COALESCE(SUM(p.amount_egp), 0) AS amount FROM payments p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND p.date >= ? AND p.date < ?
        AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = p.tenant_id AND je.ref_type = 'payment' AND je.ref_id = p.id)`, [TENANT, PFROM, PTO]);
  console.log(`\nA. payments in the month with no journal entry: ${a.n} payments, ${fmt(a.amount)}  (in the register, not in the books)`);
  if (Number(a.n)) {
    show('   first examples', await list(
      `SELECT p.id, p.date, p.amount, p.currency, p.amount_egp, p.payment_type, p.payment_method, p.created_at FROM payments p
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND p.date >= ? AND p.date < ?
          AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = p.tenant_id AND je.ref_type = 'payment' AND je.ref_id = p.id)
        ORDER BY p.amount_egp DESC LIMIT ${EXAMPLES}`, [TENANT, PFROM, PTO]), row => JSON.stringify(row));
  }

  // B. a journal credit that is not the payment's amount_egp
  const bSql = `FROM payments p
      JOIN (SELECT je.ref_id, SUM(jel.credit - jel.debit) AS booked FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
             WHERE je.tenant_id = ? AND je.ref_type = 'payment' AND ${incomeLines} GROUP BY je.ref_id) j ON j.ref_id = p.id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND p.date >= ? AND p.date < ? AND ABS(j.booked - p.amount_egp) > 0.01`;
  const b = await one(`SELECT COUNT(*) AS n, COALESCE(SUM(p.amount_egp - j.booked), 0) AS amount ${bSql}`, [TENANT, TENANT, PFROM, PTO]);
  console.log(`\nB. payments whose booked income differs from their amount_egp: ${b.n} payments, net ${fmt(b.amount)}  (register − books)`);
  if (Number(b.n)) {
    show('   first examples', await list(`SELECT p.id, p.date, p.currency, p.amount, p.amount_egp, j.booked, p.fx_rate_to_egp ${bSql} ORDER BY ABS(j.booked - p.amount_egp) DESC LIMIT ${EXAMPLES}`, [TENANT, TENANT, PFROM, PTO]), row => JSON.stringify(row));
  }

  // C. the books count a payment of this month that the register does not
  const cSql = `FROM journal_entries je
      JOIN journal_entry_lines jel ON jel.entry_id = je.id AND ${incomeLines}
      LEFT JOIN payments p ON p.id = je.ref_id AND p.tenant_id = je.tenant_id
     WHERE je.tenant_id = ? AND je.ref_type = 'payment' AND je.entry_date >= ? AND je.entry_date < ?
       AND (p.id IS NULL OR p.deleted_at IS NOT NULL OR p.status NOT IN ('paid','confirmed') OR p.date < ? OR p.date >= ?)`;
  const c = await one(`SELECT COUNT(DISTINCT je.id) AS n, COALESCE(SUM(jel.credit - jel.debit), 0) AS amount ${cSql}`, [TENANT, FROM, TO, PFROM, PTO]);
  console.log(`\nC. journal entries of this month for a payment the register does not count here: ${c.n} entries, ${fmt(c.amount)}  (in the books, not in the register for ${MONTH})`);
  if (Number(c.n)) {
    show('   first examples', await list(
      `SELECT je.id AS entry, je.ref_id AS payment, je.entry_date, p.date AS payment_date, p.status, p.deleted_at, SUM(jel.credit - jel.debit) AS booked ${cSql}
        GROUP BY je.id, je.ref_id, je.entry_date, p.date, p.status, p.deleted_at ORDER BY ABS(SUM(jel.credit - jel.debit)) DESC LIMIT ${EXAMPLES}`, [TENANT, FROM, TO, PFROM, PTO]), row => JSON.stringify(row));
  }

  // D. entries that are not a payment's own
  const d = await list(
    `SELECT je.ref_type, COUNT(DISTINCT je.id) AS entries, COALESCE(SUM(jel.credit - jel.debit), 0) AS amount
       FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id AND ${incomeLines}
      WHERE je.tenant_id = ? AND je.entry_date >= ? AND je.entry_date < ? AND je.ref_type <> 'payment' GROUP BY je.ref_type ORDER BY ABS(SUM(jel.credit - jel.debit)) DESC`, [TENANT, FROM, TO]);
  show('D. income-account entries that are not a payment\'s own (voids, refunds and adjustments are booked on the day they were made)', d, row => `${String(row.ref_type).padEnd(18)} ${String(row.entries).padStart(6)} entries ${fmt(row.amount).padStart(16)}`);

  // by type and status
  show('\nThe register by payment type and status (every status, so a pending or rejected one is seen next to the paid)', await list(
    `SELECT p.payment_type, p.status, COUNT(*) AS n, COALESCE(SUM(p.amount_egp), 0) AS amount_egp FROM payments p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.date >= ? AND p.date < ? GROUP BY p.payment_type, p.status ORDER BY p.payment_type, p.status`, [TENANT, PFROM, PTO]),
  row => `${String(row.payment_type).padEnd(14)} ${String(row.status).padEnd(10)} ${String(row.n).padStart(6)} ${fmt(row.amount_egp).padStart(16)}`);
  show('The books by income account', await list(
    `SELECT jel.account_code, jel.account_name, COALESCE(SUM(jel.credit - jel.debit), 0) AS amount FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id AND ${incomeLines}
      WHERE je.tenant_id = ? AND je.entry_date >= ? AND je.entry_date < ? GROUP BY jel.account_code, jel.account_name ORDER BY jel.account_code`, [TENANT, FROM, TO]),
  row => `${String(row.account_code).padEnd(8)} ${String(row.account_name).padEnd(30)} ${fmt(row.amount).padStart(16)}`);

  const explained = Number(b.amount) + Number(a.amount) - Number(c.amount) - d.reduce((sum, row) => sum + Number(row.amount), 0);
  console.log(`\nA + B − C − D (what the causes above add up to, register − books) ...... ${fmt(explained)}`);
  console.log(`Unexplained (difference − the above) ...................................... ${fmt(Number(register.income) - Number(ledger.income) - explained)}`);
  await db.end();
})().catch(error => { console.error(error.message); process.exit(1); });
