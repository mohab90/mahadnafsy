'use strict';
// Budgets and the cash boxes.
// One part of routes/finance.js, which puts the parts back together in order.
const { createHash } = require('node:crypto');
const { Router } = require('express');
const {
  uuidv4,
  pool,
  requireAuth,
  requireAdminOrStaff,
  requirePermission,
  resolveFinancialScope,
  addDaysToDateOnly,
  dateOnlyInTimeZone,
  monthRange,
  logFinancialAudit,
  logger,
} = require('./_shared');
const { requireAnyPermission } = require('../../middleware/auth');
const { cairoDayStartUtc } = require('../../lib/dates');
const { loadExpenseCategories, expenseCategoryLabel } = require('../../lib/expenseCategories');
const { hasPermission } = require('../../constants/permissions');
const { boxOf, loadBoxCatalog } = require('../../lib/boxCatalog');
const { isDokkiCashBox } = require('../../lib/paymentApprovalPolicy');
const { ownBranchBoxOnly } = require('../../lib/branchBooks');
const { GENERAL, archivedKeys, boxStatement, listBoxes, mergeBoxes, recentEvents, removeBox, resetAll, resetBox, setBoxBalance, setTotalBalance, totalOf } = require('../../lib/boxBalances');
const { PARTNERS, listWithdrawals, voidWithdrawal, withdraw } = require('../../lib/boxWithdrawals');

const router = Router();

// ═══════════════════════════════════════════════════════════════════════════
// ── BUDGET MANAGEMENT ───────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════
router.get('/api/admin/finance/budgets', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const budgetBranchId = scope.branchId || 'branch-all';
    const month = req.query.month || dateOnlyInTimeZone().slice(0, 7);
    const range = monthRange(month);
    if (!range) return res.status(400).json({ error: 'Valid month is required' });
    const [rows] = await pool.query(
      `SELECT id, branch, branch_id, category, budgeted_amount AS limit_amount, month AS period_label, notes
       FROM budgets WHERE tenant_id=? AND branch_id=? AND month=? ORDER BY category`,
      [req.tenantId, budgetBranchId, month]
    );

    // Also get current month spending per category
    const monthStart = range.startDate;
    const monthEnd = range.endDate;
    const [spending] = await pool.query(
      `SELECT e.category,COALESCE(SUM(jel.debit-jel.credit),0) AS spent
         FROM expenses e
         JOIN journal_entries je ON je.tenant_id=e.tenant_id
          AND je.ref_type='expense' AND je.ref_id=e.id
         JOIN journal_entry_lines jel ON jel.entry_id=je.id AND jel.account_code LIKE '5%'
        WHERE e.tenant_id=? AND e.deleted_at IS NULL AND je.entry_date >= ? AND je.entry_date < ?
          ${scope.branchId ? 'AND je.branch_id=?' : ''}
        GROUP BY e.category`,
      scope.branchId
        ? [req.tenantId, monthStart, monthEnd, scope.branchId]
        : [req.tenantId, monthStart, monthEnd]
    );
    // expenses.category holds the English code; budgets.category holds whatever
    // the screen that created the budget wrote, and every one of them writes the
    // Arabic label. Keyed by the code alone, no budget row ever found its spend.
    const categories = await loadExpenseCategories(req.tenantId);
    const spendMap = {};
    for (const s of spending) {
      const spent = parseFloat(s.spent) || 0;
      spendMap[s.category] = spent;
      const label = expenseCategoryLabel(s.category, categories);
      if (label) spendMap[label] = (spendMap[label] || 0) + spent;
    }

    res.json(rows.map(r => ({
      id: r.id,
      category: r.category,
      limit: parseFloat(r.limit_amount) || 0,
      spent: spendMap[r.category] || 0,
      remaining: (parseFloat(r.limit_amount) || 0) - (spendMap[r.category] || 0),
      utilizationPct: parseFloat(r.limit_amount) > 0 ? Math.round(((spendMap[r.category] || 0) / parseFloat(r.limit_amount)) * 100) : 0,
      notes: r.notes || '',
    })));
  } catch (e) {
    logger.error('[finance/budgets GET]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

router.put('/api/admin/finance/budgets', requireAuth, requireAdminOrStaff, requirePermission('manage_budgets'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { month, budgets, branch } = req.body;
    const scope = resolveFinancialScope(req, { requestedBranch: branch || null });
    const budgetBranch = scope.branch || null;
    const budgetBranchId = scope.branchId || 'branch-all';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || '')) || !Array.isArray(budgets)) return res.status(400).json({ error: 'Valid month and budgets[] required' });
    const { uuidv4: uid } = require('../../lib/id');
    const normalized = [];
    const categories = new Set();
    for (const b of budgets) {
      const limitAmount = b.limit ?? b.limit_amount ?? b.budgeted_amount;
      const numericLimit = Number(limitAmount);
      const category = String(b.category || '').trim().slice(0, 255);
      const currency = String(b.currency || 'EGP').toUpperCase();
      if (!category || categories.has(category) || currency !== 'EGP'
        || !Number.isFinite(numericLimit) || numericLimit < 0 || numericLimit > 100000000) {
        return res.status(400).json({ error: 'Invalid budget row' });
      }
      categories.add(category);
      normalized.push({ ...b, category, numericLimit, currency });
    }
    await conn.beginTransaction();
    transactionStarted = true;
    const [oldRows] = await conn.query(
      `SELECT category,budgeted_amount,currency,notes FROM budgets
        WHERE tenant_id=? AND branch_id=? AND month=? FOR UPDATE`,
      [req.tenantId, budgetBranchId, month],
    );
    for (const b of normalized) {
      await conn.query(
        `INSERT INTO budgets (id, tenant_id, branch, branch_id, month, category, budgeted_amount, currency, notes)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE budgeted_amount=VALUES(budgeted_amount), currency=VALUES(currency), notes=VALUES(notes)`,
        [uid(), req.tenantId, budgetBranch, budgetBranchId, month, b.category, b.numericLimit, b.currency, b.notes || null]
      );
    }
    await logFinancialAudit({
      entityType: 'budget',
      entityId: `${budgetBranchId}:${month}`,
      action: 'upsert',
      oldData: oldRows,
      newData: normalized.map(({ category, numericLimit, currency, notes }) => ({
        category, budgeted_amount: numericLimit, currency, notes: notes || null,
      })),
      actor: req.user?.email || req.user?.uid || 'system',
      tenantId: req.tenantId,
      db: conn,
      strict: true,
    });
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) try { await conn.rollback(); } catch (_) {}
    logger.error('[finance/budgets PUT]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  } finally { conn.release(); }
});

// «محتاجين يظهر كل وسائل الدفع اللى تمت للدقي وكل وسيله دفع خزنتها كام من
// الدقي بتقرير يومي واسبوعي وكل 15 وكل 30 يوم». Every box money came into, and
// what it took over today and the last 7, 15 and 30 days. A refund is a
// negative row in the box it left from, so it is netted here as everywhere.
// «فودافون كاش  7722» and «فودافون كاش 7722» are one box typed twice.
//
// A branch's money is its own clients' money: the payment filed under the
// branch and the client in it. 13 payments filed under Dokki belong to online
// clients, and were what the Dokki manager saw as «فلوس مدفوعه في الاونلاين».
const BOX_WINDOWS = [1, 7, 15, 30];
router.get('/api/admin/finance/boxes', requireAuth, requireAdminOrStaff, requirePermission('view_boxes'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const today = dateOnlyInTimeZone();
    const since = days => addDaysToDateOnly(today, 1 - days);
    const yesterday = addDaysToDateOnly(today, -1);
    // payments.date is a DATETIME and most writers store NOW(): «أمس» is the day's range (>= yesterday, < today), and the window ends BEFORE tomorrow —
    // `= yesterday` matched only a payment at exactly 00:00:00 and `<= today` dropped today's own payments (5 Nov 2026).
    // NOW() is UTC, so every bound is the UTC instant its Cairo day begins: the bare date put a payment taken between midnight and 02:00 in «أمس» (17 Nov 2026).
    const at = cairoDayStartUtc;
    const [rows] = await pool.query(
      `SELECT COALESCE(NULLIF(REGEXP_REPLACE(TRIM(p.payment_method), ' {2,}', ' '), ''), 'غير محدد') AS method, p.currency,
              ${BOX_WINDOWS.map(days => `SUM(CASE WHEN p.date >= ? THEN p.amount ELSE 0 END) AS total_${days},
              SUM(CASE WHEN p.date >= ? AND p.amount > 0 THEN 1 ELSE 0 END) AS count_${days}`).join(',\n              ')},
              SUM(CASE WHEN p.date >= ? AND p.date < ? THEN p.amount ELSE 0 END) AS total_y,
              SUM(CASE WHEN p.date >= ? AND p.date < ? AND p.amount > 0 THEN 1 ELSE 0 END) AS count_y
         FROM payments p
         LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND (p.status = 'paid' OR p.status IS NULL)
          AND p.date >= ? AND p.date < ?${scope.branchId ? ' AND p.branch_id = ? AND (s.id IS NULL OR s.branch_id = p.branch_id)' : ''}
        GROUP BY method, p.currency
        ORDER BY total_30 DESC`,
      [...BOX_WINDOWS.flatMap(days => [at(since(days)), at(since(days))]), at(yesterday), at(today), at(yesterday), at(today), req.tenantId, at(since(30)),
        at(addDaysToDateOnly(today, 1)),
        ...(scope.branchId ? [scope.branchId] : [])]);
    // One box per channel: «فودافون كاش 7722» typed two ways is one box (lib/paymentChannels.js); two numbers the desk says are one box are read
    // as one through the aliases (lib/boxAliases.js).
    const catalog = await loadBoxCatalog(pool, req.tenantId);
    const merged = new Map();
    const emptyBox = (method, currency) => ({
      method,
      currency,
      totals: Object.fromEntries(BOX_WINDOWS.map(days => [days, 0])),
      counts: Object.fromEntries(BOX_WINDOWS.map(days => [days, 0])),
      yesterday: { total: 0, count: 0 },
    });
    for (const row of rows) {
      // The box the money is counted in (lib/boxCatalog.js): riyals on the riyal box, dollars on the dollar box, unlisted ones under «أخرى».
      const { box: method, currency } = boxOf(row.method, row.currency, catalog);
      const box = merged.get(`${method}|${currency}`) || emptyBox(method, currency);
      for (const days of BOX_WINDOWS) {
        box.totals[days] = Math.round((box.totals[days] + (Number(row[`total_${days}`]) || 0)) * 100) / 100;
        box.counts[days] += Number(row[`count_${days}`]) || 0;
      }
      box.yesterday.total = Math.round((box.yesterday.total + (Number(row.total_y) || 0)) * 100) / 100;
      box.yesterday.count += Number(row.count_y) || 0;
      merged.set(`${method}|${currency}`, box);
    }
    // The institute's boxes carry a balance; a branch sees only its own clients' money, which has none (lib/boxBalances.js). The box list is listBoxes': one source for every screen.
    let balances = null;
    if (!scope.branchId) {
      const listed = await listBoxes(pool, { tenantId: req.tenantId, catalog });
      const currencyOf = key => key.slice(key.lastIndexOf('|') + 1);
      for (const box of listed.boxes) {
        const key = `${box.method}|${box.currency}`;
        if (!merged.has(key)) merged.set(key, emptyBox(box.method, box.currency));
        Object.assign(merged.get(key), { balance: box.balance, listed: box.listed, unlisted: box.unlisted, review: Boolean(box.review) });
      }
      // An archived box that holds nothing is not on the screen, whatever came into it in the last 30 days.
      const shown = new Set(listed.boxes.map(box => `${box.method}|${box.currency}`));
      for (const key of await archivedKeys(pool, req.tenantId)) if (!shown.has(key)) merged.delete(key);
      const current = listed.balances;
      const unplaced = currency => round2(listed.boxes.filter(box => box.review && box.currency === currency).reduce((sum, box) => sum + box.balance, 0));
      const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
      const currencies = [...new Set([...merged.values()].map(box => box.currency).concat([...current.keys()].map(currencyOf)))];
      // Expenses recorded with no box take nothing out of any box (15 Nov 2026: the form asks for one now) — said on the screen, so a box that reads too high is explained.
      const [unboxed] = await pool.query(
        `SELECT currency, COUNT(*) AS n, SUM(amount) AS total FROM expenses WHERE tenant_id = ? AND deleted_at IS NULL AND (box_method IS NULL OR box_method = '') GROUP BY currency`, [req.tenantId]);
      // Money received and waiting for the accountant's confirmation is in no box and no revenue until it is confirmed (a booking is the books' only when it is paid); said
      // apart so it is never invisible (report 32a4b5df, H-01).
      const [waiting] = await pool.query(
        `SELECT currency, COUNT(*) AS n, SUM(amount) AS total FROM payments
          WHERE tenant_id = ? AND status = 'pending' AND deleted_at IS NULL AND amount > 0 GROUP BY currency`, [req.tenantId]);
      balances = {
        waiting: waiting.map(row => ({ currency: row.currency, count: Number(row.n) || 0, total: Math.round((Number(row.total) || 0) * 100) / 100 })),
        unboxedExpenses: unboxed.map(row => ({ currency: row.currency, count: Number(row.n) || 0, total: Math.round((Number(row.total) || 0) * 100) / 100 })),
        canManage: Boolean(req.isSuperAdmin || hasPermission(req.staffRecord, 'manage_boxes')),
        canWithdraw: Boolean(req.isSuperAdmin || hasPermission(req.staffRecord, 'withdraw_from_boxes')),
        canReconcile: Boolean(req.isSuperAdmin || hasPermission(req.staffRecord, 'reconcile_accounts')),
        partners: PARTNERS.map(({ key, name }) => ({ key, name })),
        // The boxes' total leaves out the payments with no payment method (they are not in any box); they are said apart: «فلوس مستنية تحديد خزنة».
        totals: Object.fromEntries(currencies.map(currency => [currency, round2(totalOf(current, currency) - unplaced(currency))])),
        unplaced: Object.fromEntries(currencies.map(currency => [currency, unplaced(currency)]).filter(([, amount]) => amount)),
        general: Object.fromEntries(currencies.map(currency => [currency, current.get(`${GENERAL}|${currency}`)?.opening || 0])),
      };
    }
    // 14 Nov 2026, «لازم يظهر رصيد الخزنة في الدقي الآن»: the Dokki branch's view has no balances of the institute's other boxes, but cash is counted only at Dokki, so the
    // balance of the cash box now — the figure the institute's screen shows for it, withdrawals and expenses taken off — is the branch's own and is carried here.
    let cashBalances;
    if (scope.branchId && scope.branch === 'DAQQI') {
      const listed = await listBoxes(pool, { tenantId: req.tenantId, catalog });
      cashBalances = listed.boxes.filter(box => isDokkiCashBox(box.method)).map(box => ({ method: box.method, currency: box.currency, balance: box.balance }));
    }
    res.json({
      branch: scope.branch || null,
      today,
      yesterday,
      windows: Object.fromEntries(BOX_WINDOWS.map(days => [days, since(days)])),
      boxes: [...merged.values()].sort((a, b) => b.totals[30] - a.totals[30]),
      balances,
      ...(cashBalances ? { cashBalances } : {}),
    });
  } catch (e) {
    logger.error('[finance/boxes]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// «عند اضافه مصروف لازم يكون اختيار الخزنة اللى هصرف منها الفلوس»: the boxes an expense can be taken from — every box on the boxes screen, with its
// balance and currency. Asked by whoever records an expense (manage_financial), who may not hold view_financial's balances screen.
router.get('/api/admin/finance/box-options', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'manage_financial'), async (req, res) => {
  try {
    // The names are for anyone who records an expense; the balances are the institute's books, which only the main accounts
    // see (the boxes screen is the same): a collection officer or a branch accountant holds view_financial too.
    // A data scope with no aggregate view of the books (a collection officer's) throws here: they get the names, no balances.
    let seesBalances = false;
    try {
      const scope = resolveFinancialScope(req, { requestedBranch: null });
      seesBalances = scope.kind === 'all' && !scope.branchId;
    } catch { seesBalances = false; }
    const { boxes: every } = await listBoxes(pool, { tenantId: req.tenantId });
    // The review item is not a box money can be taken from.
    const options = every.filter(box => !box.review && ownBranchBoxOnly(req, box)).map(box => ({ method: box.method, currency: box.currency, balance: seesBalances ? box.balance : null, unlisted: box.unlisted }));
    res.json(options.sort((a, b) => a.method.localeCompare(b.method, 'ar') || a.currency.localeCompare(b.currency)));
  } catch (e) {
    logger.error('[finance/box-options]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── The balances: reset a box, correct a box, correct the overall balance (lib/boxBalances.js) ─────────────────────────
// Only the institute's books — a branch's view has no balances — and only manage_financial. Each change is one transaction
// and one audit row, and says what the balance was and what it became.
const mainBooks = [requireAuth, requireAdminOrStaff, requirePermission('manage_financial')];
// Setting a box's balance by hand, zeroing it or merging it moves money no payment or expense explains: the owner's and an ADMIN account's
// only, like deleting a receipt (17 Dec 2026, the owner: «دي صلاحيه الادارة فقط»).
const { requireMoneyDeleteRight } = require('../../lib/deleteRights');
function boxChange(work, action) {
  return async (req, res) => {
    const conn = await pool.getConnection();
    let lockName = null;
    try {
      const scope = resolveFinancialScope(req, { requestedBranch: null });
      if (scope.branchId || scope.kind !== 'all') return res.status(403).json({ error: 'الخزائن بتتعدّل من الحسابات الرئيسية بس', code: 'BOXES_MAIN_BOOKS_ONLY' });
      // One box change at a time per institute. A balance is read, checked and then written, and when the box has no stored row there is
      // nothing for FOR UPDATE to lock: two withdrawals of 800 sent together from a box holding 1,000 both read 1,000 and both went through.
      lockName = `boxes:${createHash('sha256').update(String(req.tenantId)).digest('hex').slice(0, 48)}`;
      const [[lock]] = await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
      if (Number(lock?.acquired) !== 1) {
        lockName = null;
        return res.status(409).json({ error: 'في تعديل تاني على الخزائن شغال دلوقتي — استنى ثواني وجرّب تاني.', code: 'BOXES_BUSY' });
      }
      await conn.beginTransaction();
      const actor = req.staffRecord?.name || req.user?.email || 'system';
      const result = await work(conn, { tenantId: req.tenantId, actor, body: req.body || {} });
      // A repeated request (same idempotency key) changed nothing, so it audits nothing.
      if (!result.repeated) await logFinancialAudit({
        entityType: 'cash_box',
        entityId: String(req.body?.method || req.body?.currency || 'all'),
        action,
        oldData: { balance: result.before },
        newData: { balance: result.after, note: req.body?.note || null },
        amount: result.after - result.before,
        actor: req.user?.email || actor,
        tenantId: req.tenantId,
        db: conn,
        strict: true,
      });
      await conn.commit();
      res.json({ ok: true, ...result });
    } catch (e) {
      await conn.rollback().catch(() => {});
      const status = e.statusCode || e.status || 500;
      if (status >= 500) logger.error(`[finance/boxes ${action}]`, e.message);
      res.status(status).json({ error: status < 500 ? e.message : 'Internal server error', code: e.code });
    } finally {
      if (lockName) await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
      conn.release();
    }
  };
}
router.post('/api/admin/finance/boxes/reset', requireAuth, requireAdminOrStaff, requirePermission('manage_boxes'), requireMoneyDeleteRight, boxChange((db, { tenantId, actor, body }) => resetBox(db, { tenantId, method: body.method, currency: body.currency, note: body.note, actor }), 'box_reset'));
router.post('/api/admin/finance/boxes/balance', requireAuth, requireAdminOrStaff, requirePermission('manage_boxes'), requireMoneyDeleteRight, boxChange((db, { tenantId, actor, body }) => setBoxBalance(db, { tenantId, method: body.method, currency: body.currency, amount: body.amount, note: body.note, actor }), 'box_set_balance'));
router.post('/api/admin/finance/boxes/total', requireAuth, requireAdminOrStaff, requirePermission('manage_boxes'), requireMoneyDeleteRight, boxChange((db, { tenantId, actor, body }) => setTotalBalance(db, { tenantId, currency: body.currency, amount: body.amount, note: body.note, actor }), 'box_set_total'));
// Every box of a currency back to zero: asked for only with the word typed on the screen (16 Nov 2026 full test: it was one click next to «تعديل الرصيد العام»).
const RESET_ALL_WORD = 'تصفير';
router.post('/api/admin/finance/boxes/reset-all', requireAuth, requireAdminOrStaff, requirePermission('manage_boxes'), requireMoneyDeleteRight, (req, res, next) => (String(req.body?.confirmWord || '').trim() === RESET_ALL_WORD
  ? next() : res.status(400).json({ error: `اكتب كلمة «${RESET_ALL_WORD}» للتأكيد — ده بيصفّر كل الخزائن.`, code: 'RESET_CONFIRM_REQUIRED' })),
boxChange((db, { tenantId, actor, body }) => resetAll(db, { tenantId, currency: body.currency, note: body.note, actor }), 'box_reset_all'));
// «سحب من الرصيد»: money out of a box, directed to an account (a partner's drawings, an expense, any account) or to another box.
router.post('/api/admin/finance/boxes/withdraw', requireAuth, requireAdminOrStaff, requirePermission('withdraw_from_boxes'), boxChange((db, { tenantId, actor, body }) => withdraw(db, { tenantId, actor, today: dateOnlyInTimeZone(), input: body }), 'box_withdraw'));
// «حذف خزنة»: no movement and no balance → deleted; any history → archived (hidden, never lost). The confirmation is the screen's.
router.post('/api/admin/finance/boxes/remove', requireAuth, requireAdminOrStaff, requirePermission('manage_boxes'), boxChange((db, { tenantId, actor, body }) => removeBox(db, { tenantId, method: body.method, currency: body.currency, actor }), 'box_remove'));
// One box's statement: opening, in, out, balance — and the movements behind them.
router.get('/api/admin/finance/boxes/statement', requireAuth, requireAdminOrStaff, requirePermission('view_boxes'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: null });
    if (scope.branchId || scope.kind !== 'all') return res.status(403).json({ error: 'كشف الخزنة من الحسابات الرئيسية بس', code: 'BOXES_MAIN_BOOKS_ONLY' });
    res.json(await boxStatement(pool, { tenantId: req.tenantId, method: String(req.query.method || ''), currency: req.query.currency }));
  } catch (e) {
    const status = e.statusCode || 500;
    if (status >= 500) logger.error('[finance/boxes/statement]', e.message);
    res.status(status).json({ error: status < 500 ? e.message : 'Internal server error', code: e.code });
  }
});
router.post('/api/admin/finance/boxes/withdrawals/void', requireAuth, requireAdminOrStaff, requirePermission('withdraw_from_boxes'), boxChange((db, { tenantId, actor, body }) => voidWithdrawal(db, { tenantId, id: String(body.id || ''), actor, today: dateOnlyInTimeZone() }), 'box_withdraw_void'));
// «دمج»: one box is another's. The balances are added, nothing else changes.
router.post('/api/admin/finance/boxes/merge', requireAuth, requireAdminOrStaff, requirePermission('manage_boxes'), requireMoneyDeleteRight, boxChange(async (db, { tenantId, actor, body }) => {
  const result = await mergeBoxes(db, { tenantId, from: body.from, into: body.into, note: body.note, actor });
  const total = result.balances.reduce((sum, entry) => sum + entry.balance, 0);
  return { ...result, before: total, after: total };
}, 'box_merge'));
router.get('/api/admin/finance/boxes/withdrawals', requireAuth, requireAdminOrStaff, requirePermission('view_boxes'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: null });
    if (scope.branchId || scope.kind !== 'all') return res.json({ rows: [], partners: [] });
    const date = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);
    res.json(await listWithdrawals(pool, {
      tenantId: req.tenantId, from: date(req.query.from), to: date(req.query.to), kind: req.query.kind || null, partner: req.query.partner || null,
    }));
  } catch (e) {
    logger.error('[finance/boxes withdrawals]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});
router.get('/api/admin/finance/boxes/history', requireAuth, requireAdminOrStaff, requirePermission('view_boxes'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: null });
    if (scope.branchId || scope.kind !== 'all') return res.json([]);
    res.json(await recentEvents(pool, { tenantId: req.tenantId }));
  } catch (e) {
    logger.error('[finance/boxes history]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

module.exports = router;
