'use strict';

// Who may do what with the Dokki institute certificates (routes/dokkiCertificateRequests.js, routes/dokkiRoundCertificates.js).
//   - The branch's staff (manage_daqqi, a Dokki role confined to Dokki or to everything) ask for a round's certificates and read them.
//   - The certificates desk (manage_certificates, not confined to a branch) and the administration process them and read them.
const { requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../middleware/auth');
const { hasPermission, resolveDataScope } = require('../constants/permissions');

const BRANCH_ROLES = new Set(['ADMIN', 'MANAGER', 'DAQQI_MANAGER', 'RECEPTION_DAQQI']);

const dokkiScopeOf = req => {
  const scope = resolveDataScope(req.staffRecord, { fallback: 'none' });
  return scope === 'all' || Boolean(scope.split(':')[1]?.split(',').includes('DAQQI'));
};
const isBranchStaff = req => Boolean(req.staffRecord) && hasPermission(req.staffRecord, 'manage_daqqi')
  && BRANCH_ROLES.has(String(req.staffRecord.role || '').toUpperCase()) && dokkiScopeOf(req);
const isDesk = req => hasPermission(req.staffRecord, 'manage_certificates') && resolveDataScope(req.staffRecord, { fallback: 'none' }) === 'all';

/** Reading and printing a round's certificates: the branch's staff, the administration and the certificates desk. */
const readers = [requireAuth, requireAdminOrStaff, requireAnyPermission('manage_certificates', 'manage_daqqi'), (req, res, next) => {
  if (req.isSuperAdmin || isBranchStaff(req) || isDesk(req)) return next();
  return res.status(403).json({ error: 'شهادات روند الدقي لموظفي فرع الدقي وخدمة العملاء والإدارة بس', code: 'DOKKI_CERTIFICATES_ONLY' });
}];

module.exports = { isBranchStaff, isDesk, readers };
