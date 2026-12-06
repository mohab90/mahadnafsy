'use strict';

// A branch's receipt numbers, in sequence.
//
// «محتاجين نخلي ارقام العمليات اللي هيا ارقام الايصالات تكون مرتبة بتسلسل ولو وقع رقم يظهر
// للمديرين ان في مشكلة في ايصال رقم كذا مش موجود» (13 Oct 2026). Dokki and Tagamoa each
// number their receipts 1, 2, 3… (payments.receipt_no, migration 280). The number is given
// INSIDE the transaction that records the payment — the counter row is locked until it
// commits — so a payment that rolls back gives its number back and nothing is skipped; and
// two desks recording at once take one number each, in turn.

const { isPhysicalBranch } = require('./physicalBranches');
const { branchForId } = require('./branches');

const INCOME = '__INCOME__';
const DISBURSE = '__DISBURSE__';

const normalize = branch => String(branch || '').trim().toUpperCase().replace(/[-\s]+/g, '_');

/** The branch's series, or null: only the physical branches number their receipts. */
const receiptSeriesOf = branch => (isPhysicalBranch(normalize(branch)) ? normalize(branch) : null);

/**
 * The next number of a counter, taken in `conn`'s open transaction: the counter row is locked, and
 * the number is never below one already given — a restored backup, or a number written by hand,
 * must not make every later record collide with an existing one. `highest` reads the largest
 * number already in use (the index on tenant, branch, number serves it).
 */
async function nextOf(conn, { tenantId, key, highest }) {
  // ON DUPLICATE KEY (not INSERT IGNORE): a record that finds the row there takes the same exclusive lock at once, where the ignoring insert took a shared one and two desks
  // creating the counter together ended in a deadlock.
  await conn.query('INSERT INTO receipt_counters (tenant_id, branch, last_no) VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE last_no = last_no', [tenantId, key]);
  const [[row]] = await conn.query('SELECT last_no FROM receipt_counters WHERE tenant_id = ? AND branch = ? FOR UPDATE', [tenantId, key]);
  const top = await highest();
  const next = Math.max(Number(row?.last_no || 0), Number(top || 0)) + 1;
  await conn.query('UPDATE receipt_counters SET last_no = ? WHERE tenant_id = ? AND branch = ?', [next, tenantId, key]);
  return next;
}

/**
 * The next receipt number of the branch, taken in `conn`'s open transaction; null for a
 * branch that has no series (online).
 */
async function nextReceiptNo(conn, { tenantId, branch }) {
  const series = receiptSeriesOf(branch);
  if (!series) return null;
  return nextOf(conn, {
    tenantId, key: series,
    highest: async () => (await conn.query('SELECT MAX(receipt_no) AS top FROM payments WHERE tenant_id = ? AND branch = ?', [tenantId, series]))[0][0]?.top,
  });
}

/**
 * THE institute-wide receipt numbers (23 Nov 2026, the owner; migration 438), two sequences that each run 1, 2, 3 … with no hole:
 *   income        a payment that brought money in (payments.income_no) — «إيراد»
 *   disbursement  money paid out (disbursement_no on expenses, salary_payouts, salary_advances and the refund rows of payments) — «صرف»
 * One counter row each in receipt_counters, locked inside the transaction that records the money: a record that rolls back gives its number back, two desks at the same instant take
 * one number each in turn, and a number is never below one already written. A deleted or voided record keeps its number (it shows as cancelled), so a number is never skipped.
 * They are not the Dokki / Tagamoa desk numbers above (receipt_no, expense_no), which stay.
 */
const nextIncomeNo = (conn, { tenantId }) => nextOf(conn, {
  tenantId, key: INCOME,
  highest: async () => (await conn.query('SELECT MAX(income_no) AS top FROM payments WHERE tenant_id = ?', [tenantId]))[0][0]?.top,
});

const nextDisbursementNo = (conn, { tenantId }) => nextOf(conn, {
  tenantId, key: DISBURSE,
  highest: async () => {
    const [[row]] = await conn.query(
      `SELECT GREATEST(
         COALESCE((SELECT MAX(disbursement_no) FROM payments WHERE tenant_id = ?), 0), COALESCE((SELECT MAX(disbursement_no) FROM expenses WHERE tenant_id = ?), 0),
         COALESCE((SELECT MAX(disbursement_no) FROM salary_payouts WHERE tenant_id = ?), 0), COALESCE((SELECT MAX(disbursement_no) FROM salary_advances WHERE tenant_id = ?), 0)) AS top`,
      [tenantId, tenantId, tenantId, tenantId]);
    return row?.top;
  },
});

/**
 * Numbers a payment row, in the caller's open transaction, once it is paid: money in (amount >= 0) takes the next income number, a refund row (negative) the next disbursement number.
 * Returns the number. A caller with no transaction (a pool) gets one of its own for the two statements, so the counter row is still locked while the number is taken.
 */
async function stampPaymentNumber(db, { tenantId, paymentId, amount }) {
  if (typeof db.getConnection === 'function') {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const taken = await stampPaymentNumber(conn, { tenantId, paymentId, amount });
      await conn.commit();
      return taken;
    } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
  }
  const outgoing = Number(amount) < 0;
  // Money in is numbered when it is confirmed (2 Dec 2026: a pending payment took a number and a rejected one left a hole in the series). A pending row is numbered by
  // its approval (routes/core/financepay.js), and a row already numbered keeps its number.
  const [[row]] = await db.query('SELECT status, income_no, disbursement_no FROM payments WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, paymentId]);
  if (!row) return null;
  const kept = outgoing ? row.disbursement_no : row.income_no;
  if (kept) return kept;
  if (!outgoing && row.status !== 'paid') return null;
  const number = outgoing ? await nextDisbursementNo(db, { tenantId }) : await nextIncomeNo(db, { tenantId });
  await db.query(`UPDATE payments SET ${outgoing ? 'disbursement_no' : 'income_no'} = ? WHERE tenant_id = ? AND id = ?`, [number, tenantId, paymentId]);
  return number;
}

/** The branch series an expense belongs to, from its branch id («branch-daqqi»), or null. */
const expenseSeriesOf = branchId => receiptSeriesOf(branchForId(branchId, ''));

/**
 * The next expense number of the branch an expense is recorded under, in the same transaction;
 * null for an online expense. «ضيف رقم عملية للمصروفات».
 */
async function nextExpenseNo(conn, { tenantId, branchId }) {
  const series = expenseSeriesOf(branchId);
  if (!series) return null;
  return nextOf(conn, {
    tenantId, key: `${series}_EXP`,
    highest: async () => (await conn.query('SELECT MAX(expense_no) AS top FROM expenses WHERE tenant_id = ? AND branch_id = ?', [tenantId, branchId]))[0][0]?.top,
  });
}

/**
 * What is wrong with a branch's sequence, given the numbers it holds.
 * `rows` are { receiptNo, deleted } for every row with a number (a deleted one included).
 * missing   a number below the highest with no row at all
 * removed   a number whose payment was deleted
 * `exempt` are the numbers that are not a problem: an expense that moved to another branch and was renumbered, a record deleted by the owner/admin (sequence_exemptions).
 */
function sequenceProblems(rows, exempt = new Set()) {
  const present = new Map();
  for (const row of rows) present.set(Number(row.receiptNo), row);
  // A loop, not Math.max(...keys): spreading 130,000 numbers overflows the call stack and took the accounting screen down (code review, 6 Dec 2026).
  let highest = 0;
  for (const number of present.keys()) if (number > highest) highest = number;
  const missing = [];
  const removed = [];
  for (let number = 1; number <= highest; number += 1) {
    const row = present.get(number);
    if (exempt.has(number)) continue;
    if (!row) missing.push(number);
    else if (row.deleted) removed.push({ ...row, receiptNo: number });
  }
  return { highest, count: present.size, missing, removed };
}

/**
 * A number that is no longer a problem (16 Nov 2026): kind is 'receipt' | 'expense', branch the series (DAQQI / TAGAMOA), reason 'moved' | 'deleted_by_admin'.
 * Written when it happens, inside the caller's transaction; a deletion by anyone else writes nothing, so it stays flagged.
 */
async function exemptSequenceNumber(db, { tenantId, kind, branch, number, reason, actor = null }) {
  const series = receiptSeriesOf(branch);
  if (!series || !Number.isInteger(Number(number)) || Number(number) < 1) return;
  await db.query(
    'INSERT IGNORE INTO sequence_exemptions (tenant_id, kind, branch, number, reason, created_by) VALUES (?,?,?,?,?,?)',
    [tenantId, kind, series, Number(number), String(reason).slice(0, 32), actor ? String(actor).slice(0, 255) : null]);
}

async function exemptNumbers(db, { tenantId, kind, branch }) {
  const [rows] = await db.query('SELECT number FROM sequence_exemptions WHERE tenant_id = ? AND kind = ? AND branch = ?', [tenantId, kind, branch]).catch(() => [[]]);
  return new Set(rows.map(row => Number(row.number)));
}

/** The problems of each physical branch's sequence (one tenant), for the managers' alert. */
async function findReceiptGaps(db, { tenantId, branches }) {
  const out = [];
  for (const branch of branches) {
    const [rows] = await db.query(
      `SELECT p.id, p.receipt_no, p.deleted_at, p.amount, p.currency, p.date, p.staff_name
         FROM payments p WHERE p.tenant_id = ? AND p.branch = ? AND p.receipt_no IS NOT NULL
        ORDER BY p.receipt_no`, [tenantId, branch]);
    const problems = sequenceProblems(rows.map(row => ({
      receiptNo: row.receipt_no, deleted: Boolean(row.deleted_at), paymentId: row.id,
      amount: Number(row.amount) || 0, currency: row.currency, date: row.date, staffName: row.staff_name || null,
    })), await exemptNumbers(db, { tenantId, kind: 'receipt', branch }));
    out.push({ branch, ...problems });
  }
  return out;
}

/** The problems of each physical branch's EXPENSE numbers (one tenant), for the same alert. */
async function findExpenseGaps(db, { tenantId, branches }) {
  const out = [];
  for (const branch of branches) {
    const branchId = `branch-${String(branch).toLowerCase()}`;
    const [rows] = await db.query(
      `SELECT e.id, e.expense_no, e.deleted_at, e.amount, e.currency, e.date, e.created_by_name
         FROM expenses e WHERE e.tenant_id = ? AND e.branch_id = ? AND e.expense_no IS NOT NULL
        ORDER BY e.expense_no`, [tenantId, branchId]);
    const problems = sequenceProblems(rows.map(row => ({
      receiptNo: row.expense_no, deleted: Boolean(row.deleted_at), paymentId: row.id,
      amount: Number(row.amount) || 0, currency: row.currency, date: row.date, staffName: row.created_by_name || null,
    })), await exemptNumbers(db, { tenantId, kind: 'expense', branch }));
    out.push({ branch, ...problems });
  }
  return out;
}

module.exports = { INCOME, DISBURSE, nextIncomeNo, nextDisbursementNo, stampPaymentNumber, exemptSequenceNumber, receiptSeriesOf, expenseSeriesOf, nextReceiptNo, nextExpenseNo, sequenceProblems, findReceiptGaps, findExpenseGaps };
