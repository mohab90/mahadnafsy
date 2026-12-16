'use strict';

// The two /api/admin paths that answer without a session: the public system
// settings and a payment's printable invoice (opened by its own link).
const publicAdminPaths = [
  '/api/admin/sys-config/public',
  '/api/admin/payments/:id/invoice-html',
];

function isPublicAdminPath(pathname) {
  if (publicAdminPaths.includes(pathname)) return true;
  return /^\/api\/admin\/payments\/[^/]+\/invoice-html$/.test(pathname);
}

module.exports = { isPublicAdminPath };
