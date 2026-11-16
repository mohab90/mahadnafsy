'use strict';

// «سجلات فرع مقفول» — what is still filed under a branch that is switched off in الإعدادات, for the manager to move.
//
// GET  /api/admin/disabled-branch-records          the counts and the lists (lib/disabledBranchRecords.js)
// POST /api/admin/disabled-branch-records/move     { kind: 'leads'|'clients', ids: [...], toBranch } — to a branch that is on
//
// Only managers. A client's old payments keep the branch they were taken at (the books of that branch stay as they were);
// only the lead or the client itself is moved.

const express = require('express');
const { pool } = require('../../lib/db');
const logger = require('../../lib/logger');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../../middleware/auth');
const { disabledBranchRecords } = require('../../lib/disabledBranchRecords');
const { disabledBranchKeys, DISABLED_BRANCH_MESSAGE } = require('../../lib/enabledBranches');
const { normalizeBranch, branchIdForBranch } = require('../../lib/branches');

const router = express.Router();
const MANAGERS = new Set(['admin', 'manager', 'online_manager', 'sales_collection_manager']);
const isManager = req => req.isSuperAdmin || MANAGERS.has(String(req.staffRecord?.role || '').toLowerCase());
const TABLE = { leads: 'leads', clients: 'subscribers' };

router.get('/api/admin/disabled-branch-records', requireAuth, requireAdminOrStaff, requirePermission('view_settings'), async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: 'للمديرين بس', code: 'MANAGERS_ONLY' });
    res.json(await disabledBranchRecords(pool, req.tenantId, { limit: req.query.limit }));
  } catch (error) {
    logger.error('[disabled-branch-records]', error.message);
    res.status(500).json({ error: 'تعذّر تحميل سجلات الفرع المقفول' });
  }
});

router.post('/api/admin/disabled-branch-records/move', requireAuth, requireAdminOrStaff, requirePermission('view_settings'), async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: 'للمديرين بس', code: 'MANAGERS_ONLY' });
    const table = TABLE[req.body?.kind];
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 500) : [];
    const target = normalizeBranch(req.body?.toBranch, null);
    if (!table || !ids.length || !target || target === 'OTHER') return res.status(400).json({ error: 'اختار السجلات والفرع اللي هتتنقل له' });
    const off = await disabledBranchKeys(req.tenantId, pool);
    if (off.has(target)) return res.status(400).json({ error: DISABLED_BRANCH_MESSAGE, code: 'BRANCH_DISABLED' });
    // Only what is on a switched-off branch is moved here: this is not a general «change branch» for any record.
    const [result] = await pool.query(
      `UPDATE ${table} SET branch=?, branch_id=? WHERE tenant_id=? AND id IN (?) AND branch IN (?)${table === 'leads' ? '' : ' AND deleted_at IS NULL'}`,
      [target, branchIdForBranch(target), req.tenantId, ids, [...off]]);
    res.json({ ok: true, moved: result.affectedRows });
  } catch (error) {
    logger.error('[disabled-branch-records/move]', error.message);
    res.status(500).json({ error: 'تعذّر نقل السجلات' });
  }
});

module.exports = router;
