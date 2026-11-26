'use strict';

// «حسابات الفرع» for the Dokki and Tagamoa managers (lib/branchBooks.js): their branch's cash box and visa box and its current month. The branch is the manager's own — one who
// asks for the other branch is refused; the owner's accounts may ask for either.

const express = require('express');
const logger = require('../lib/logger').child({ route: 'branch-books' });
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { requestedBranch } = require('../lib/physicalBranches');
const { branchIncome, branchMonthSummary } = require('../lib/branchBooks');

const router = express.Router();

router.get('/api/admin/branch-books/summary', requireAuth, requireAdminOrStaff, requirePermission('branch_books'), async (req, res) => {
  try {
    const branch = requestedBranch(req);
    res.set('Cache-Control', 'no-store');
    res.json(await branchMonthSummary(req.tenantId, branch, { period: String(req.query.period || 'month') }));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    logger.error('[branch-books/summary]', error.message);
    res.status(500).json({ error: 'تعذر تجهيز حسابات الفرع' });
  }
});

// «الإيرادات» tab of the branch screen (25 Nov 2026): the branch's payments in a period, filtered and totalled here.
router.get('/api/admin/branch-books/income', requireAuth, requireAdminOrStaff, requirePermission('branch_books'), async (req, res) => {
  try {
    const branch = requestedBranch(req);
    const { period = 'month', q = '', box = '', status = 'paid', page = 1 } = req.query;
    res.set('Cache-Control', 'no-store');
    res.json(await branchIncome(req.tenantId, branch, { period: String(period), search: String(q), box: String(box), status: String(status), page: Number(page) }));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    logger.error('[branch-books/income]', error.message);
    res.status(500).json({ error: 'تعذر تحميل إيرادات الفرع' });
  }
});

module.exports = router;
