'use strict';

// GET /api/admin/permissions-review — who can take data out or move money, one row per active employee (2 Dec 2026 live test: an HR account and the marketing
// manager held broad rights nobody had looked at). READ-ONLY: it shows, it changes nothing; a right is changed on the employee's own permissions screen, by the owner.

const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getEffectiveRoleDefaults } = require('../constants/permissions');
const { reviewRow, SENSITIVE } = require('../lib/permissionsReview');

router.get('/api/admin/permissions-review', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [staff] = await pool.query(
      `SELECT id, name, role, permissions_json, data_scope, branch_id FROM staff
        WHERE tenant_id=? AND is_active=1 AND is_test=0 AND deleted_at IS NULL ORDER BY name`, [req.tenantId]);
    const rows = staff.map(person => reviewRow(person, getEffectiveRoleDefaults(String(person.role || '').toLowerCase())))
      .filter(row => row.held.length);
    res.json({ rights: SENSITIVE, rows });
  } catch (e) {
    logger.error('[permissions-review]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
