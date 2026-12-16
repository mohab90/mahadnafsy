'use strict';

// The canonical tenant id is 'tenant-default' — that is what the PROD DB already
// carries (a prior SaaS migration set every row's tenant_id to 'tenant-default';
// tenants/branches all use it). req.tenantId MUST equal it or scoped queries
// return 0 rows. Both this and middleware/tenantContext.js default to it.
const DEFAULT_TENANT_ID = process.env.DEFAULT_TENANT_ID || 'tenant-default';

function resolveTenantId(req) {
  // tenantContext writes the institute's id to req.tenantId. Never consume
  // x-tenant-id directly here.
  return String(req.tenantId || req.user?.tenant_id || DEFAULT_TENANT_ID).trim() || DEFAULT_TENANT_ID;
}

/**
 * A provider credential from the environment, for the original institute only.
 * The environment holds that institute's own WhatsApp number, Facebook page and
 * Paymob account; another institute without settings of its own gets nothing
 * rather than borrowing them.
 */
function platformFallback(tenantId, value) {
  return String(tenantId || DEFAULT_TENANT_ID) === DEFAULT_TENANT_ID ? value : undefined;
}

/** The tenant a route works in: the one the request resolved to, else the one it names, else the default institute. One copy for every route. */
function scopedTenantId(req) {
  return req.tenantId || resolveTenantId(req) || DEFAULT_TENANT_ID;
}

module.exports = {
  platformFallback,
  DEFAULT_TENANT_ID,
  resolveTenantId,
  scopedTenantId,
};
