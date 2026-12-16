'use strict';

// Who may change an administrator's account: the one rule, in one place (12 Dec 2026 QA, items 11-13).
// The rule itself was already written in middleware/auth.js (holdsOwnerPowers, 1 and 23 Nov 2026): the owner's own file is the
// owner's alone; the other ADMIN and MANAGER accounts are changed only by someone holding the owner's powers (the owner, or an
// ADMIN-role account). A MANAGER runs the institute but does not hold them. Several routes checked only requireSuperAdmin, which a
// MANAGER passes, so a manager could reset the owner's password, disable it, or promote himself. Every such route asks here.

const { holdsOwnerPowers, isOwnerAddress, isOwnerRequest } = require('../middleware/auth');

const PRIVILEGED_ROLES = new Set(['admin', 'manager']);
const isPrivilegedRole = role => PRIVILEGED_ROLES.has(String(role || '').trim().toLowerCase());

const OWNER_FILE = { status: 403, body: { error: 'ملف المالك للمالك بس', code: 'OWNER_FILE' } };
const OWNER_POWERS = { status: 403, body: { error: 'تعديل حساب مدير يحتاج صلاحية المالك', code: 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT' } };
const OWN_ROLE = { status: 409, body: { error: 'محدش يغيّر دوره بنفسه', code: 'HR_SELF_ROLE' } };

/**
 * Why the caller may not change the account of `target` ({ email, role }), or null when they may.
 * Returns { status, body } ready for res.status(status).json(body).
 */
function privilegedAccountRefusal(req, target) {
  if (!target) return null;
  if (isOwnerAddress(target.email) && !isOwnerRequest(req)) return OWNER_FILE;
  if (isPrivilegedRole(target.role) && !holdsOwnerPowers(req)) return OWNER_POWERS;
  return null;
}

/** The same, for an account named only by its email: the owner's address, or a staff row of an ADMIN or MANAGER. */
async function privilegedAccountRefusalByEmail(db, req, email) {
  const address = String(email || '').trim().toLowerCase();
  if (!address) return null;
  if (isOwnerAddress(address)) return privilegedAccountRefusal(req, { email: address });
  const [[staff]] = await db.query(
    'SELECT email, role FROM staff WHERE tenant_id=? AND LOWER(TRIM(email))=? AND deleted_at IS NULL LIMIT 1', [req.tenantId, address]);
  return privilegedAccountRefusal(req, staff ? { email: address, role: staff.role } : null);
}

/** A role change: nobody but the owner changes their own role, and giving or taking ADMIN or MANAGER needs the owner's powers. */
function roleChangeRefusal(req, { targetStaffId, fromRole, toRole }) {
  if (toRole === undefined || String(toRole || '').toLowerCase() === String(fromRole || '').toLowerCase()) return null;
  const mine = req?.staffRecord?.id;
  if (mine && String(mine) === String(targetStaffId) && !isOwnerRequest(req)) return OWN_ROLE;
  if ((isPrivilegedRole(toRole) || isPrivilegedRole(fromRole)) && !holdsOwnerPowers(req)) return OWNER_POWERS;
  return null;
}

module.exports = { privilegedAccountRefusal, privilegedAccountRefusalByEmail, roleChangeRefusal, isPrivilegedRole };
