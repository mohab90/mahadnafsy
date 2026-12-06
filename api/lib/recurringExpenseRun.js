'use strict';

/**
 * A recurring expense's monthly run: posted exactly like an expense typed in by hand (routes/admin-operations.js) — its expense number, its disbursement number, taken
 * from the box it names under the boxes' lock, checked against that box's balance and the month's lock, booked in the journal. Before 6 Dec 2026 it had no disbursement
 * number and no box, so the P&L said it was paid while every box still held the money (code review). One with no box, or whose box is short, is not posted: the
 * administration is told once a month and posts it by hand.
 */

const crypto = require('node:crypto');
const { pool } = require('./db');
const { logFinancialAudit, postExpenseJournal } = require('./finance');
const { assertWritable } = require('./periodLock');
const { nextDisbursementNo, nextExpenseNo } = require('./receiptNumbers');
const { assertRegisteredBox } = require('./boxCatalog');
const { assertBoxCovers } = require('./boxBalances');
const { acquireBoxLock, releaseBoxLock } = require('./boxLock');
const logger = require('./logger').child({ module: 'recurring-expenses' });
const { zonedDateTimeParts } = require('./dates');

const TITLE = 'مصروف متكرر ماتسجلش';
const CATEGORIES = new Set(['SALARIES', 'MARKETING', 'RENT', 'SOFTWARE', 'EQUIPMENT', 'UTILITIES', 'MAINTENANCE', 'TRAVEL', 'OTHER']);

async function tellOnce(db, rec, month, why) {
  const data = JSON.stringify({ recurringExpenseId: rec.id, month });
  const [[told]] = await db.query('SELECT id FROM notifications WHERE tenant_id=? AND title=? AND data_json=? LIMIT 1', [rec.tenant_id, TITLE, data]);
  if (told) return;
  const { createNotification } = require('./notification');
  await createNotification('system', TITLE, `«${rec.title}» (${Number(rec.amount_egp)} ج) مستحق النهارده و${why} — سجّله من المصروفات بإيدك.`,
    { recurringExpenseId: rec.id, month }, rec.tenant_id);
}

/**
 * Post one recurring expense for `today` (YYYY-MM-DD, Cairo) unless it ran this month. Resolves { posted: true, expenseId, disbursementNo } or
 * { posted: false, reason } — 'ran' (already this month), 'no_box', 'box_short', 'busy' (the boxes' lock was held), 'closed' (the month is closed).
 */
async function postRecurringExpense({ id, tenantId, today }, db = pool) {
  const month = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const conn = await db.getConnection();
  let lock = null; let open = false;
  try {
    lock = await acquireBoxLock(conn, tenantId);
    if (!lock) return { posted: false, reason: 'busy' };
    await conn.beginTransaction(); open = true;
    const [[rec]] = await conn.query(
      `SELECT id, tenant_id, title, amount_egp, category, frequency, branch_id, box_method FROM recurring_expenses
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND is_active=1 AND frequency='monthly' AND (last_run IS NULL OR last_run < ?) FOR UPDATE`, [id, tenantId, monthStart]);
    if (!rec) { await conn.rollback(); open = false; return { posted: false, reason: 'ran' }; }
    const amount = Number(rec.amount_egp);
    if (!rec.box_method) {
      await conn.rollback(); open = false;
      await tellOnce(db, rec, month, 'مالوش خزنة يتصرف منها (اختار الخزنة من صفحة المصروفات المتكررة)');
      return { posted: false, reason: 'no_box' };
    }
    try {
      await assertWritable(today, conn, tenantId);
    } catch (error) {
      if (error.code !== 'ACCOUNTING_PERIOD_CLOSED') throw error;
      await conn.rollback(); open = false;
      return { posted: false, reason: 'closed' };
    }
    await assertRegisteredBox(conn, tenantId, rec.box_method, 'EGP');
    try {
      await assertBoxCovers(conn, { tenantId, method: rec.box_method, currency: 'EGP', amount });
    } catch (error) {
      if (error.code !== 'BOX_INSUFFICIENT') throw error;
      await conn.rollback(); open = false;
      await tellOnce(db, rec, month, `رصيد خزنة «${rec.box_method}» مش مكفّي`);
      return { posted: false, reason: 'box_short' };
    }
    const expenseId = crypto.randomUUID();
    const category = CATEGORIES.has(String(rec.category || '').toUpperCase()) ? String(rec.category).toUpperCase() : 'OTHER';
    const description = `[تلقائي] ${rec.title}`;
    const expenseNo = await nextExpenseNo(conn, { tenantId, branchId: rec.branch_id });
    const disbursementNo = await nextDisbursementNo(conn, { tenantId });
    await conn.query(
      `INSERT INTO expenses (id, tenant_id, branch_id, date, description, amount, currency, category, note, staff_id, created_by_name, expense_no, box_method, disbursement_no, created_at)
       VALUES (?,?,?,?,?,?, 'EGP', ?,?, NULL, 'مصروف متكرر', ?,?,?, NOW())`,
      [expenseId, tenantId, rec.branch_id, today, description, amount, category, `مصروف متكرر - ${rec.frequency}`, expenseNo, rec.box_method, disbursementNo]);
    const journalId = await postExpenseJournal(
      { id: expenseId, tenant_id: tenantId, branch_id: rec.branch_id, description, amount, currency: 'EGP', category, date: today },
      +1, 'recurring-expense-cron', conn, tenantId);
    if (!journalId) throw new Error('Recurring expense journal posting failed');
    await logFinancialAudit({
      entityType: 'expense', entityId: expenseId, action: 'recurring_create',
      newData: { recurring_expense_id: rec.id, journal_id: journalId, date: today, box: rec.box_method, disbursement_no: disbursementNo },
      amount, actor: 'recurring-expense-cron', tenantId, db: conn, strict: true,
    });
    await conn.query('UPDATE recurring_expenses SET last_run=? WHERE id=? AND tenant_id=?', [today, rec.id, tenantId]);
    await conn.commit(); open = false;
    return { posted: true, expenseId, disbursementNo };
  } catch (error) {
    if (open) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    await releaseBoxLock(conn, lock);
    conn.release();
  }
}

/** Every monthly recurring expense due on `today`'s day of the month and not yet run this month. */
async function runDueRecurringExpenses(today, db = pool) {
  const [due] = await db.query(
    `SELECT id, tenant_id FROM recurring_expenses
      WHERE deleted_at IS NULL AND is_active=1 AND frequency='monthly' AND day_of_month=? AND (last_run IS NULL OR last_run < ?)`,
    [Number(today.slice(8, 10)), `${today.slice(0, 7)}-01`]);
  let posted = 0;
  for (const row of due) {
    const result = await postRecurringExpense({ id: row.id, tenantId: row.tenant_id, today }, db)
      .catch(error => { logger.warn('a recurring expense was not posted', { id: row.id, err: error.message }); return { posted: false }; });
    if (result.posted) posted += 1;
  }
  return posted;
}

// Every morning at 08:00 Cairo the recurring expenses that are due are posted (A1, 6 Dec 2026: the timer lived in routes/analytics/financial.js; lib/routeJobs.js
// starts it in the jobs' process).
function startRecurringExpenses() { setInterval(async () => {
  const now = zonedDateTimeParts();
  if (now.hour !== 8 || now.minute > 4) return;
  const today = `${now.year}-${String(now.month).padStart(2, '0')}-${String(now.day).padStart(2, '0')}`;
  // Each one is posted like a hand-entered expense: numbered, from its own box (lib/recurringExpenseRun.js).
  try {
    const created = await runDueRecurringExpenses(today);
    if (created) logger.info(`[cron recurring] created ${created} expense(s)`);
  } catch (e) { logger.warn('[cron recurring]', e.message); }
// unref: a timer is not a reason for the process to stay up.
}, 60000).unref?.(); }

module.exports = { startRecurringExpenses, postRecurringExpense, runDueRecurringExpenses, TITLE };
