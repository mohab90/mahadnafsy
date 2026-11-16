'use strict';

// «مصروفات من غير خزنة» (16 Nov 2026, the owner): expenses recorded before the form asked for a box took nothing out of any box. This lists them (by date, branch, category) and gives
// a box to many at once. The box is counted from the expense's own DAY: expenses.box_effective_at is set to the expense's date, so the balance and the statement count it from then
// (lib/boxBalances.js reads COALESCE(box_effective_at, created_at)). A box given for a day that lies before the box's last count (a reset, or set to the counted amount) changes
// nothing in today's balance, because that count already holds whatever happened before it. A NEW expense must have a box (routes/admin-operations.js, EXPENSE_BOX_REQUIRED).

const { pool } = require('./db');
const { loadBoxCatalog, keyOf } = require('./boxCatalog');
const { applyAlias } = require('./boxAliases');
const { canonicalChannel } = require('./paymentChannels');
const { acquireBoxLock, releaseBoxLock } = require('./boxLock');
const { currentBalances } = require('./boxBalances');
const { logFinancialAudit } = require('./finance');
const { loadExpenseCategories, expenseCategoryLabel } = require('./expenseCategories');
const { branchIdForBranch, branchForId } = require('./branches');
const { safeDateOnly } = require('./dates');

const MAX_ASSIGN = 5000;
const fail = (message, code, statusCode = 400) => Object.assign(new Error(message), { statusCode, code });
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

function filterClause({ from, to, branch, category }) {
  let sql = '';
  const params = [];
  if (isDay(from)) { sql += ' AND e.date >= ?'; params.push(from); }
  // expenses.date is a DATETIME: the last day is included whole.
  if (isDay(to)) { sql += ' AND e.date < DATE_ADD(?, INTERVAL 1 DAY)'; params.push(to); }
  if (branch) { sql += ' AND e.branch_id = ?'; params.push(branchIdForBranch(String(branch).toUpperCase())); }
  if (category) { sql += ' AND e.category = ?'; params.push(String(category).slice(0, 64)); }
  return { sql, params };
}

/** The expenses with no box that match, newest first, with how many there are and what they add up to by currency. */
async function listUnboxed(tenantId, filters = {}, { limit = 100, offset = 0, db = pool } = {}) {
  const { sql, params } = filterClause(filters);
  const categories = await loadExpenseCategories(tenantId);
  const [rows] = await db.query(
    `SELECT e.id, e.date, e.description, e.amount, e.currency, e.category, e.branch_id, e.expense_no, e.created_by_name FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND (e.box_method IS NULL OR e.box_method = '')${sql}
      ORDER BY e.date DESC, e.created_at DESC LIMIT ? OFFSET ?`,
    [tenantId, ...params, Math.min(Math.max(Number(limit) || 100, 1), 500), Math.max(Number(offset) || 0, 0)]);
  const [totals] = await db.query(`SELECT e.currency, COUNT(*) AS n, SUM(e.amount) AS total FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND (e.box_method IS NULL OR e.box_method = '')${sql} GROUP BY e.currency`, [tenantId, ...params]);
  return {
    rows: rows.map(row => ({
      id: row.id, date: safeDateOnly(row.date), description: row.description || '',
      amount: Number(row.amount), currency: row.currency, category: expenseCategoryLabel(row.category, categories), categoryCode: row.category,
      branch: branchForId(row.branch_id) || '', expenseNo: row.expense_no != null ? Number(row.expense_no) : null, by: row.created_by_name || '',
    })),
    count: totals.reduce((sum, row) => sum + Number(row.n), 0),
    totals: totals.map(row => ({ currency: row.currency, count: Number(row.n), total: round2(row.total) })),
  };
}

async function resolveBox(db, tenantId, raw) {
  const name = String(raw || '').trim().slice(0, 191);
  if (!name) throw fail('اختار الخزنة', 'BOX_REQUIRED');
  const catalog = await loadBoxCatalog(db, tenantId);
  const box = catalog.entries.some(entry => entry.key === name) ? name : applyAlias(canonicalChannel(name), catalog.aliases);
  return { box, catalog };
}

/**
 * Give `box` to the chosen expenses (`ids`) or to every one that matches `filters` (`all`), in one transaction under the box lock. An expense whose currency the box does not
 * hold is left alone and counted in `skipped`. Resolves { assigned, box, skipped: [{ currency, count }], balances: [{ currency, before, after }] }.
 */
async function assignBox(tenantId, { ids = null, all = false, filters = {}, box: rawBox, actor = null, db = pool }) {
  const conn = await db.getConnection();
  let lock = null;
  try {
    const { box, catalog } = await resolveBox(conn, tenantId, rawBox);
    lock = await acquireBoxLock(conn, tenantId);
    if (!lock) throw fail('في تعديل تاني على الخزائن شغال دلوقتي — استنى ثواني وجرّب تاني.', 'BOXES_BUSY', 409);
    await conn.beginTransaction();
    let selected;
    if (all) {
      const { sql, params } = filterClause(filters);
      [selected] = await conn.query(`SELECT e.id, e.currency, e.amount FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND (e.box_method IS NULL OR e.box_method = '')${sql} LIMIT ${MAX_ASSIGN + 1} FOR UPDATE`, [tenantId, ...params]);
    } else {
      const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(id => String(id)))];
      if (!wanted.length) throw fail('اختار مصروف واحد على الأقل', 'NOTHING_CHOSEN');
      if (wanted.length > MAX_ASSIGN) throw fail(`الحد الأقصى ${MAX_ASSIGN} مصروف في المرة`, 'TOO_MANY');
      [selected] = await conn.query(
        "SELECT e.id, e.currency, e.amount FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND (e.box_method IS NULL OR e.box_method = '') AND e.id IN (?) FOR UPDATE", [tenantId, wanted]);
    }
    if (selected.length > MAX_ASSIGN) throw fail(`فيه أكتر من ${MAX_ASSIGN} مصروف مطابق — ضيّق الفلتر (التاريخ أو الفرع أو البند)`, 'TOO_MANY');
    const before = await currentBalances(conn, { tenantId, lock: true, catalog });
    const byCurrency = new Map();
    const skipped = new Map();
    for (const row of selected) {
      const holds = !catalog.active || catalog.entries.some(entry => entry.key === box && entry.currency === row.currency);
      const bucket = holds ? byCurrency : skipped;
      bucket.set(row.currency, [...(bucket.get(row.currency) || []), row.id]);
    }
    let assigned = 0;
    for (const [currency, list] of byCurrency) {
      for (let at = 0; at < list.length; at += 1000) {
        const [done] = await conn.query(
          "UPDATE expenses SET box_method = ?, box_effective_at = TIMESTAMP(date) WHERE tenant_id = ? AND currency = ? AND deleted_at IS NULL AND (box_method IS NULL OR box_method = '') AND id IN (?)",
          [box, tenantId, currency, list.slice(at, at + 1000)]);
        assigned += done.affectedRows;
      }
    }
    const after = await currentBalances(conn, { tenantId, lock: true, catalog });
    const balances = [...byCurrency.keys()].map(currency => {
      const key = keyOf(box, currency, catalog);
      return { currency, before: round2(before.get(key)?.balance ?? 0), after: round2(after.get(key)?.balance ?? 0) };
    });
    if (assigned) {
      await logFinancialAudit({
        entityType: 'cash_box', entityId: box, action: 'expenses_box_assigned', oldData: { balances: balances.map(item => item.before) }, newData: { assigned, balances: balances.map(item => item.after) },
        amount: 0, actor: actor || 'system', tenantId, db: conn, strict: true,
      });
    }
    await conn.commit();
    return { assigned, box, skipped: [...skipped].map(([currency, list]) => ({ currency, count: list.length })), balances };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    await releaseBoxLock(conn, lock);
    conn.release();
  }
}

module.exports = { MAX_ASSIGN, assignBox, listUnboxed };
