'use strict';

// Who can take data out or move money: the rights the permissions review is about, and one employee's row (routes/permissions-review.js, and
// tools/staff-rights-3dec.cjs, which takes these rights off the HR and marketing accounts).

const { hasPermission, holdsEverything } = require('../constants/permissions');
const { withParts } = require('../constants/finePermissions');

// The rights the review is about, in the order the screen shows them.
const SENSITIVE = Object.freeze([
  { key: 'export_leads', label: 'تصدير الليدز' },
  { key: 'export_subscribers', label: 'تصدير العملاء' },
  { key: 'manage_payments', label: 'تسجيل دفعات' },
  { key: 'confirm_transfers', label: 'تأكيد التحويلات' },
  { key: 'manage_financial', label: 'الحسابات وتصحيح الدفعات' },
  { key: 'approve_refunds', label: 'اعتماد الاسترداد' },
  { key: 'correct_payments', label: 'تصحيح الدفعات' },
  { key: 'delete_subscribers', label: 'أرشفة العملاء' },
  { key: 'manage_hr', label: 'شئون الموظفين والمرتبات' },
]);

/** One employee's row: the rights held, and which of them the job's defaults do not give (set by hand on the row). Pure. */
function reviewRow(staff, roleDefaults) {
  const defaults = new Set(roleDefaults || []);
  const everything = holdsEverything(staff);
  const held = SENSITIVE.filter(right => withParts([right.key]).some(key => hasPermission(staff, key))).map(right => right.key);
  return {
    id: staff.id, name: staff.name, role: String(staff.role || '').toLowerCase(), everything,
    held, beyondRole: everything ? [] : held.filter(key => !defaults.has(key)),
  };
}

module.exports = { reviewRow, SENSITIVE };
