'use strict';

// «الملخص» of the accounts (lib/managementHub.js sections money, collection, finance): the main books only, under the same filters as the management page plus an
// expense category. A branch's own accountant keeps the branch screens.

const express = require('express');
const logger = require('../lib/logger').child({ module: 'finance-summary-route' });
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { resolveFinancialScope } = require('../lib/financialScope');
const { buildSection, loadExpenseCategories } = require('../lib/managementHub');

const router = express.Router();
const SECTIONS = new Set(['money', 'collection', 'finance']);

router.get('/api/admin/finance/summary/options', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    const categories = await loadExpenseCategories(req.tenantId);
    res.json({ categories: categories.map(item => ({ code: item.code, label: item.label })) });
  } catch (error) {
    logger.error('[finance-summary options]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/api/admin/finance/summary/:section', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    if (!SECTIONS.has(req.params.section)) return res.status(404).json({ error: 'Unknown section' });
    const scope = resolveFinancialScope(req, { requestedBranch: null });
    if (scope.branchId || scope.kind !== 'all') return res.status(403).json({ error: 'الملخص من الحسابات الرئيسية بس', code: 'SUMMARY_MAIN_BOOKS_ONLY' });
    res.json(await buildSection(req.params.section, { tenantId: req.tenantId, query: req.query }));
  } catch (error) {
    if (error.statusCode === 400 || error.status === 403) return res.status(error.statusCode || error.status).json({ error: error.message, code: error.code });
    logger.error(`[finance-summary ${req.params.section}]`, error.message);
    res.status(500).json({ error: 'تعذر تجهيز الملخص' });
  }
});

module.exports = router;
