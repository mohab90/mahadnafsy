'use strict';

// «الادارة فقط اللى بتوافق علي طلب الاسترداد ومن الادارة دي حساب حازم» (owner, 2 Dec 2026): the administration is the owner and the ADMIN and MANAGER
// accounts — not a branch, online or sales-collection manager, and not whoever was given a permission key. One rule for every decision kept to it.
const ADMINISTRATION_ROLES = new Set(['ADMIN', 'MANAGER']);

function isAdministration(req) {
  if (req?.isSuperAdmin) return true;
  return ADMINISTRATION_ROLES.has(String(req?.staffRecord?.role || '').toUpperCase());
}

const ADMINISTRATION_ONLY = { error: 'القرار ده للإدارة بس', code: 'ADMINISTRATION_ONLY' };

function requireAdministration(req, res, next) {
  if (isAdministration(req)) return next();
  return res.status(403).json(ADMINISTRATION_ONLY);
}

module.exports = { ADMINISTRATION_ROLES, isAdministration, requireAdministration };
