'use strict';
// «مصروفات من غير خزنة»: the expenses that took nothing out of any box, and giving them one in bulk (lib/expenseBoxAssignment.js). The institute's main books only,
// like every box change; assigning needs manage_financial.
const { Router } = require('express');
const { requireAuth, requireAdminOrStaff, requirePermission, logger } = require('./_shared');
const { mainBooksOnly } = require('../../lib/boxLock');
const { assignBox, listUnboxed } = require('../../lib/expenseBoxAssignment');

const router = Router();
const MAIN_ONLY = { error: 'الخزن بتتحدد للمصروفات من الحسابات الرئيسية بس', code: 'BOXES_MAIN_BOOKS_ONLY' };

function guarded(work) {
  return async (req, res) => {
    try {
      let main = false;
      try { main = mainBooksOnly(req); } catch { main = false; }
      if (!main) return res.status(403).json(MAIN_ONLY);
      res.json(await work(req));
    } catch (error) {
      const status = error.statusCode || 500;
      if (status >= 500) logger.error('[expense-boxes]', error.message);
      res.status(status).json({ error: status < 500 ? error.message : 'Internal server error', code: error.code });
    }
  };
}
const filtersOf = source => ({ from: source.from, to: source.to, branch: source.branch, category: source.category });

router.get('/api/admin/finance/expenses-without-box', requireAuth, requireAdminOrStaff, requirePermission('view_financial'),
  guarded(req => listUnboxed(req.tenantId, filtersOf(req.query), { limit: req.query.limit, offset: req.query.offset })));

router.post('/api/admin/finance/expenses-without-box/assign', requireAuth, requireAdminOrStaff, requirePermission('manage_financial'),
  guarded(req => assignBox(req.tenantId, {
    ids: req.body?.ids, all: req.body?.all === true, filters: filtersOf(req.body?.filters || {}), box: req.body?.box,
    actor: req.staffRecord?.name || req.user?.email || 'system',
  }).then(result => ({ ok: true, ...result }))));

module.exports = router;
