'use strict';

// «حسابات الفرع» for the Dokki and Tagamoa managers (lib/branchBooks.js): their branch's cash box and visa box and its current month. The branch is the manager's own — one who
// asks for the other branch is refused; the owner's accounts may ask for either.

const express = require('express');
const logger = require('../lib/logger').child({ route: 'branch-books' });
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { requestedBranch } = require('../lib/physicalBranches');
const { branchMonthSummary } = require('../lib/branchBooks');

const router = express.Router();

router.get('/api/admin/branch-books/summary', requireAuth, requireAdminOrStaff, requirePermission('branch_books'), async (req, res) => {
  try {
    const branch = requestedBranch(req);
    res.set('Cache-Control', 'no-store');
    res.json(await branchMonthSummary(req.tenantId, branch));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    logger.error('[branch-books/summary]', error.message);
    res.status(500).json({ error: 'تعذر تجهيز حسابات الفرع' });
  }
});

module.exports = router;
