'use strict';

// GET /api/admin/permissions-review — who can take data out or move money, one row per active employee (2 Dec 2026 live test: an HR account and the marketing
// manager held broad rights nobody had looked at). READ-ONLY: it shows, it changes nothing; a right is changed on the employee's own permissions screen, by the owner.

const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { hasPermission, getEffectiveRoleDefaults, holdsEverything } = require('../constants/permissions');

// The rights the review is about, in the order the screen shows them.
const SENSITIVE = Object.freeze([
  { key: 'export_leads', label: 'تصدير الليدز' },
  { key: 'export_subscribers', label: 'تصدير العملاء' },
  { key: 'manage_payments', label: 'تسجيل دفعات' },
  { key: 'confirm_transfers', label: 'تأكيد التحويلات' },
  { key: 'manage_financial', label: 'الحسابات وتصحيح الدفعات' },
  { key: 'approve_refunds', label: 'اعتماد الاسترداد' },
  { key: 'delete_subscribers', label: 'أرشفة العملاء' },
  { key: 'manage_hr', label: 'شئون الموظفين والمرتبات' },
]);

/** One employee's row: the rights held, and which of them the job's defaults do not give (set by hand on the row). Pure. */
function reviewRow(staff, roleDefaults) {
  const defaults = new Set(roleDefaults || []);
  const everything = holdsEverything(staff);
  const held = SENSITIVE.filter(right => hasPermission(staff, right.key)).map(right => right.key);
  return {
    id: staff.id, name: staff.name, role: String(staff.role || '').toLowerCase(), everything,
    held, beyondRole: everything ? [] : held.filter(key => !defaults.has(key)),
  };
}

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
module.exports.reviewRow = reviewRow;
module.exports.SENSITIVE = SENSITIVE;
