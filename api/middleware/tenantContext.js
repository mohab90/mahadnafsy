'use strict';
const { requestToken } = require('../lib/requestToken');
/**
 * One institute. 16 Dec 2026, the owner: «امسح اي حاجه تخص انه يكون ساس خليه مركز علي معهد واحد … خلي السيستم الحالي بيزنس لشركه واحده».
 *
 * Every request belongs to the institute: req.tenantId is always DEFAULT_TENANT. Nothing in the request chooses it, not a sub-domain, a
 * custom domain or an X-Tenant-Id header (architecture check F-01). The tenant_id columns stay in the database with this one value.
 * A signed token for any other institute is refused, as before.
 */
const { resolveSecret } = require('../lib/secretResolver');

// The institute's id on every row of the live database.
const DEFAULT_TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';

// Mounted before route-level requireAuth. Decodes only a valid, signed token, so the uid is there for the rate limits without granting
// access. Authorization remains the responsibility of requireAuth/optionalAuth.
function extractSignedTenant(req) {
  const token = requestToken(req);
  if (!token) return null;
  const jwtSecret = resolveSecret('JWT_SECRET');
  if (!jwtSecret) return null;
  try {
    const payload = require('../lib/verifiedToken').verifyOnce(req, token, jwtSecret);
    const tenantId = payload.tid || payload.tenant_id;
    // The signature is verified, so the uid is trustworthy as a rate-limit key.
    // The admin limiter runs before requireAuth and had no user to key on, so
    // every employee behind one office address shared one 400-a-minute bucket
    // per endpoint (middleware/rateLimits.js).
    if (payload.uid) req.signedUid = String(payload.uid);
    return tenantId ? String(tenantId) : DEFAULT_TENANT;
  } catch (_) {
    return null;
  }
}

// The integration tests keep each file's rows apart by a tenant id of their own, sent as X-Tenant-Id (tests/integration/support/http.js).
// Only there: never under NODE_ENV=production, and only with MAHAD_TEST_TENANT_HEADER=1, which the test support sets and nothing else does.
function testTenant(req) {
  if (process.env.NODE_ENV === 'production' || process.env.MAHAD_TEST_TENANT_HEADER !== '1') return null;
  const header = String(req.headers?.['x-tenant-id'] || '').trim();
  return header || null;
}

function resolveTenant(req, res, next) {
  const tenantId = testTenant(req) || DEFAULT_TENANT;
  const signedTenant = extractSignedTenant(req);
  if (signedTenant && signedTenant !== tenantId) return res.status(400).json({ error: 'Unknown tenant', code: 'TENANT_UNKNOWN' });
  req.tenantId = tenantId;
  next();
}

module.exports = { resolveTenant, DEFAULT_TENANT, extractSignedTenant };
