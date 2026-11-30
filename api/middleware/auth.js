'use strict';
const logger = require('../lib/logger');
// ── Auth Middleware ───────────────────────────────────────────────────────────
const jwt  = require('jsonwebtoken');
const { pool } = require('../lib/db');
const { JWT_SECRET, tokenBlacklist } = require('../lib/token');
const { writeAuditEvent } = require('../lib/auditTrail');

// The algorithm is named on both sides rather than left to the library's
// default. jsonwebtoken refuses `alg: none` when a secret is supplied — a probe
// against production confirms it — so nothing is open today. It opens the day a
// key pair is introduced for anything, because a token signed HS256 using that
// public key as its secret then verifies as though it were RS256.
const JWT_VERIFY_OPTIONS = { algorithms: ['HS256'] };
const {
  listEnv,
  PLATFORM_ADMIN_EMAILS,
  PLATFORM_ADMIN_UIDS,
  isPlatformAdminIdentity,
} = require('../lib/platformAccess');
const {
  findActiveStaff: findTenantStaff,
  getTrustedTenantId,
  tenantIdFromPayload,
} = require('../lib/authTenant');
const {
  FULL_ACCESS_ROLES,
  ROLE_PERMS,
  isGridBound,
  resolvePermissions,
  hasPermission: _hasPermission,
} = require('../constants/permissions');
const { getMfaPolicy, policyRequiresStaff } = require('../lib/mfaPolicy');
const { getClientIp, hashClientIp } = require('../lib/clientContext');
const { loadPreviewTarget } = require('../lib/staffPreview');

// Lower-cased on both sides, like PLATFORM_ADMIN_EMAILS: an owner written
// «Name@Gmail.com» in the environment was never recognised, because the token's
// address is lower-case.
const ADMIN_EMAILS = listEnv('ADMIN_EMAILS', value => value.toLowerCase());
const isAdminEmail = email => ADMIN_EMAILS.includes(String(email || '').trim().toLowerCase());
const ADMIN_UIDS = listEnv('ADMIN_UIDS');
const { DEFAULT_TENANT_ID } = require('../lib/tenantScope');

// ADMIN_EMAILS / ADMIN_UIDS name the original institute's owners. They used to
// count in every institute, so an account elsewhere that carried one of those
// emails — set by that institute's own credential editor or HR screen — became
// a full administrator there. Platform operators have their own list
// (PLATFORM_ADMIN_EMAILS); this one stops at the original institute.
function isInstituteOwner({ email, uid, tenantId } = {}) {
  if (String(tenantId || DEFAULT_TENANT_ID) !== DEFAULT_TENANT_ID) return false;
  return isAdminEmail(email) || (!!uid && ADMIN_UIDS.includes(String(uid)));
}
/**
 * Is the caller the owner (ADMIN_EMAILS / ADMIN_UIDS of the original institute)? Only the owner is the super admin; the accounts with
 * the ADMIN or MANAGER role run the whole institute (req.isSuperAdmin, full permissions) but cannot make, change or remove another
 * administrator's account (1 Nov 2026: «خليني انا سوبر ادمن وخليهم هما ادمن»).
 */
function isOwnerRequest(req) {
  return isInstituteOwner({ email: req?.user?.email, uid: req?.user?.uid, tenantId: req?.user?.tenant_id });
}
/**
 * The owner's powers, held by the owner and (23 Nov 2026, «وليد» is an ADMIN with no saved grid) by an account whose staff role is ADMIN: they make, change and remove the other
 * administrators' and managers' accounts, approve what the owner approves, and manage who may delete. What stays the owner's alone is the owner's own file (the account named in
 * ADMIN_EMAILS / ADMIN_UIDS — isOwnerRequest, isOwnerAddress): another administrator never edits, disables or re-passwords it. A MANAGER role does not hold these.
 */
function holdsOwnerPowers(req) {
  if (isOwnerRequest(req)) return true;
  return Boolean(req?.isSuperAdmin) && String(req?.staffRecord?.role || '').toLowerCase() === 'admin';
}
/** Whether an address is the owner's own (the institute's ADMIN_EMAILS): that account's file is the owner's alone. */
const isOwnerAddress = email => isAdminEmail(email);

async function activeIdentity(tenantId, payload) {
  if (!payload.uid && !payload.email) return null;
  // By id first — the primary key. One query that said `id=? OR LOWER(TRIM(email))=?`
  // could use no index (a function on the column inside an OR), so every
  // authenticated request scanned the tenant's users, and when two accounts
  // matched one each way LIMIT 1 picked either. The address is only the fallback
  // for a token whose id no longer resolves.
  const columns = 'is_active,session_version,active_session_id,active_session_ip_hash,name,email_unverified';
  let user = null;
  if (payload.uid) {
    [[user]] = await pool.query(`SELECT ${columns} FROM users WHERE tenant_id=? AND id=? LIMIT 1`, [tenantId, payload.uid]);
  }
  const email = String(payload.email || '').toLowerCase().trim();
  if (!user && email) {
    [[user]] = await pool.query(
      `SELECT ${columns} FROM users WHERE tenant_id=? AND LOWER(TRIM(email))=? LIMIT 1`, [tenantId, email]);
  }
  const identity = user
    ? {
      active: Boolean(user.is_active),
      sessionVersion: Number(user.session_version),
      sessionId: user.active_session_id || null,
      sessionIpHash: user.active_session_ip_hash || null,
      name: user.name || null,
      emailUnverified: Number(user.email_unverified) === 1,
    }
    : null;
  return identity;
}

// Pin the session to the exact IP it was opened from? Off by default.
//
// It used to be unconditional, and it was ejecting people constantly: `trust
// proxy` is on, so req.ip is the real client address, and Egyptian mobile
// carriers (the 196.x / 178.x CGNAT ranges in login_history) hand out a new
// address whenever a phone changes cell or moves between WiFi and data. Every
// one of those rotations failed the equality check and forced a fresh sign-in,
// which is what "بيخرج كل شوية" was.
//
// What actually stops account sharing is the pair below it — one live session
// id per account, so a second sign-in evicts the first — plus
// lib/accountSharingGuard.js, which locks an account that signs in from more
// than ACCOUNT_MAX_DISTINCT_DEVICES devices (never networks) inside a rolling window. Phones re-IP constantly, so
// the address is no part of that rule; hard
// pinning contradicted it. Set SESSION_PIN_IP=true to restore the old
// behaviour on a fixed-line-only deployment.
const SESSION_PIN_IP = String(process.env.SESSION_PIN_IP || '').toLowerCase() === 'true';

function hasCurrentSession(payload, identity, req) {
  if (!identity?.active) return false;

  // session_version is the revocation counter: a password change, a forced
  // sign-out, or a sharing lock bumps it and every existing token dies. That
  // check applies to everybody.
  if (!Number.isInteger(Number(payload.sv)) || Number(payload.sv) !== identity.sessionVersion) return false;
  if (!payload.sid) return false;

  // active_session_id is the ONE-DEVICE rule, and it only makes sense for
  // customers. It is there to stop a paid account being shared around, so the
  // asset it protects is course video.
  //
  // Applying it to staff was the remaining cause of "the system logs me out
  // every few minutes": every login rotates session_version and replaces
  // active_session_id, so an owner with the dashboard open on a laptop and
  // anything else open on a phone — or the admin panel plus the public site,
  // which are the same account — evicted himself on each sign-in. Staff sharing
  // a password is not the piracy threat; content piracy is. Staff therefore get
  // concurrent devices, and lose nothing else: revocation, MFA and the sharing
  // guard all still apply to them.
  if (payload.stf !== true && payload.sid !== identity.sessionId) return false;

  if (!SESSION_PIN_IP) return true;
  const requestIp = getClientIp(req);
  return Boolean(requestIp && hashClientIp(requestIp) === identity.sessionIpHash);
}

// The email every route matches the caller by — their client record, their
// orders, their tickets, their staff row. An address given at sign-up and not
// yet proven (lib/emailVerification.js) is no identity: it is left out here, so
// none of those matches can hand somebody else's records to whoever typed
// their address. The account itself still has it (users.email).
function identityEmail(payload, identity) {
  return identity?.emailUnverified ? null : payload.email;
}

// Kept as a compatibility hook for callers. Session truth is intentionally
// read from MySQL on every authenticated request so another instance/login
// cannot remain valid behind a process-local cache.
function invalidateIdentity() {}

async function requirePlatformAdmin(req, res, next) {
  const allowed = isPlatformAdminIdentity(req.user);
  if (!allowed) {
    writeAuditEvent({
      action: 'platform_access_denied',
      entityType: 'control_plane',
      entityId: `${req.method} ${req.originalUrl || req.path || ''}`.slice(0, 255),
      severity: 'warning',
      metadata: { method: req.method, path: req.originalUrl || req.path || '' },
      req,
    }).catch(error => logger.error('[requirePlatformAdmin audit denied]', error.message));
    return res.status(403).json({ error: 'Platform administrator only', code: 'PLATFORM_ADMIN_REQUIRED' });
  }

  req.isPlatformAdmin = true;
  if (!await enforceMfa(req, res, null, [], true)) return;
  try {
    await writeAuditEvent({
      action: 'platform_access_granted',
      entityType: 'control_plane',
      entityId: `${req.method} ${req.originalUrl || req.path || ''}`.slice(0, 255),
      severity: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? 'info' : 'critical',
      metadata: { method: req.method, path: req.originalUrl || req.path || '' },
      req,
    });
    return next();
  } catch (error) {
    logger.error('[requirePlatformAdmin audit]', error.message);
    return res.status(503).json({ error: 'Platform audit unavailable', code: 'PLATFORM_AUDIT_REQUIRED' });
  }
}

// The saved grid always travels with the record: a manager is held to it wherever a guard asks (isGridBound), and the admin-only guards used to load a record without it,
// so a permission check after them saw a manager with no grid and let him through.
async function findActiveStaff(req, email) {
  return findTenantStaff(req, email, {
    includePermissions: true,
    query: pool.query.bind(pool),
  });
}

/**
 * True when the request carries a token this server signed and has not revoked.
 * Signature only — no tenant or session lookup — so it is cheap enough to run
 * before the body is read (lib/httpApp.js picks the body limit with it). The
 * mere presence of an authToken cookie used to be enough for the larger limit.
 */
function hasSignedToken(req) {
  const cookieMatch = (req.headers.cookie || '').match(/(?:^|;\s*)authToken=([^;]+)/);
  const header = req.headers.authorization || '';
  let token = null;
  try { token = cookieMatch ? decodeURIComponent(cookieMatch[1]) : null; } catch { token = null; }
  if (!token && header.startsWith('Bearer ')) token = header.slice(7);
  if (!token) return false;
  try {
    const payload = jwt.verify(token, JWT_SECRET, JWT_VERIFY_OPTIONS);
    return Boolean(payload?.uid) && !(payload.jti && tokenBlacklist.has(payload.jti));
  } catch {
    return false;
  }
}

// Optional auth — populates req.user if a valid token is present, but never rejects
async function optionalAuth(req, res, next) {
  let token = null;
  const cookieHeader = req.headers.cookie || '';
  const cookieMatch = cookieHeader.match(/(?:^|;\s*)authToken=([^;]+)/);
  if (cookieMatch) token = decodeURIComponent(cookieMatch[1]);
  if (!token) {
    const header = req.headers.authorization || '';
    token = header.startsWith('Bearer ') ? header.slice(7) : null;
  }
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET, JWT_VERIFY_OPTIONS);
      if (!payload.jti || !tokenBlacklist.has(payload.jti)) {
        const tenantId = getTrustedTenantId(req, tenantIdFromPayload(payload));
        if (!tenantId) return next();
        const identity = await activeIdentity(tenantId, payload);
        if (!hasCurrentSession(payload, identity, req)) return next();
        req.user = {
          uid: payload.uid,
          email: identityEmail(payload, identity),
          jti: payload.jti,
          session_version: identity.sessionVersion,
          session_id: identity.sessionId,
          mfa_verified: payload.mfa === true,
          email_unverified: identity.emailUnverified,
          name: identity.name,
          tenant_id: tenantId,
        };
      }
    } catch { /* invalid token — proceed as unauthenticated */ }
  }
  next();
}

/**
 * «معاينة حساب الموظف»: the owner reads the panel AS an employee — what they are offered, the data their scope shows, and nothing they could change — to be sure the
 * permissions are right (3 Nov 2026: «اقدر اشوف هو بيشوف ايه وبيقدر يعدل ايه»). The browser tab sends `X-Preview-Staff: <staff id>`. Only the owner's own session is believed;
 * the request then runs as that employee for every read, and every write is refused. Sign-in, refresh and sign-out (/api/auth) stay the owner's own.
 */
/**
 * Who may read the panel as another employee: the owner, and an account whose job is ADMIN (Walid, 28 Nov 2026: the preview button was his, and every request behind it
 * answered «المعاينة للمالك بس»). Not the manager job, and nobody below. routes/hr/staff-file.js asks the same question before it records the preview.
 */
function mayPreviewAccounts({ isOwner, role }) {
  return Boolean(isOwner) || String(role || '').toLowerCase() === 'admin';
}

async function applyPreview(req, res) {
  try {
    return await applyPreviewUnchecked(req, res);
  } catch (error) {
    // A failure here is ours, not the owner's session: never answer it as an invalid token (the panel signs the person out on a 401).
    logger.error('[auth/preview]', error.message);
    res.status(500).json({ error: 'تعذرت المعاينة', code: 'PREVIEW_FAILED' });
    return false;
  }
}
async function applyPreviewUnchecked(req, res) {
  const asked = String(req.headers['x-preview-staff'] || '').trim();
  if (!asked) return true;
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  const method = String(req.method || 'GET').toUpperCase();
  if (path.startsWith('/api/auth/') && method !== 'GET') return true;
  // The owner, or an account whose job is ADMIN (the button is theirs, so the reads behind it are too).
  const previewer = mayPreviewAccounts({
    isOwner: isInstituteOwner({ email: req.user.email, uid: req.user.uid, tenantId: req.user.tenant_id }),
    role: (await findActiveStaff(req, req.user.email).catch(() => null))?.role,
  });
  if (!previewer) {
    res.status(403).json({ error: 'المعاينة للمالك وللإدارة (دور أدمن) بس', code: 'PREVIEW_OWNER_ONLY' });
    return false;
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    res.status(403).json({ error: 'أنت في وضع معاينة حساب موظف — للقراءة فقط. اخرج من المعاينة عشان تعدّل.', code: 'PREVIEW_READ_ONLY' });
    return false;
  }
  const target = await loadPreviewTarget(pool, req.user.tenant_id, asked);
  if (!target) {
    res.status(404).json({ error: 'الموظف ده مالوش حساب دخول يتعاين', code: 'PREVIEW_NO_LOGIN' });
    return false;
  }
  req.previewBy = { uid: req.user.uid, email: req.user.email };
  req.isPreview = true;
  req.user = { ...req.user, uid: target.loginId, email: target.staff.email, name: target.staff.name, is_staff: true };
  return true;
}

async function requireAuth(req, res, next) {
  if (req.user?.uid && req.user?.tenant_id === req.tenantId) return next();
  let token = null;
  const cookieHeader = req.headers.cookie || '';
  const cookieMatch = cookieHeader.match(/(?:^|;\s*)authToken=([^;]+)/);
  if (cookieMatch) token = decodeURIComponent(cookieMatch[1]);
  if (!token) {
    const header = req.headers.authorization || '';
    token = header.startsWith('Bearer ') ? header.slice(7) : null;
  }
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const payload = jwt.verify(token, JWT_SECRET, JWT_VERIFY_OPTIONS);
    if (payload.jti && tokenBlacklist.has(payload.jti)) {
      return res.status(401).json({ error: 'Token revoked' });
    }
    const tenantId = getTrustedTenantId(req, tenantIdFromPayload(payload));
    if (!tenantId) {
      return res.status(403).json({ error: 'Token tenant does not match request tenant', code: 'TENANT_MISMATCH' });
    }
    const identity = await activeIdentity(tenantId, payload);
    if (!identity?.active) {
      return res.status(401).json({ error: 'Account disabled or unavailable', code: 'ACCOUNT_UNAVAILABLE' });
    }
    if (!hasCurrentSession(payload, identity, req)) {
      return res.status(401).json({
        error: 'Session expired, replaced, or opened from another IP; please sign in again',
        code: 'SESSION_REVOKED',
      });
    }
    req.user = {
      uid: payload.uid,
      email: identityEmail(payload, identity),
      jti: payload.jti,
      exp: payload.exp,
      session_version: identity.sessionVersion,
      session_id: identity.sessionId,
      mfa_verified: payload.mfa === true,
      email_unverified: identity.emailUnverified,
      // Carried through so a route that re-issues a token (refresh, 2FA) can
      // preserve the claim instead of silently dropping it back to false — that
      // put an operator back under the one-device rule on the next refresh.
      // Concurrency only; it grants no permission.
      is_staff: payload.stf === true,
      name: identity.name,
      tenant_id: tenantId,
    };
    if (!(await applyPreview(req, res))) return undefined;
    next();
  } catch (error) {
    // Only a bad token is «sign in again». A database that did not answer for a moment signed out everybody who asked in it (1 Dec 2026).
    if (!(error instanceof jwt.JsonWebTokenError)) {
      logger.error('[requireAuth]', error.message);
      return res.status(503).json({ error: 'السيستم مشغول لحظة — جرّب تاني', code: 'AUTH_UNAVAILABLE' });
    }
    res.status(401).json({ error: 'Invalid token' });
  }
}

// Roles that grant full admin-level access — imported from master constants
// const FULL_ACCESS_ROLES is already imported above

async function requireAdmin(req, res, next) {
  const { email, uid } = req.user || {};
  if (isInstituteOwner({ email, uid, tenantId: req.user?.tenant_id })) {
    req.isSuperAdmin = true;
    if (await enforceMfa(req, res, null, [], true)) return next();
    return;
  }
  // Also allow staff members whose role grants full (*) permissions
  try {
    const staff = await findActiveStaff(req, email);
    if (staff && FULL_ACCESS_ROLES.includes((staff.role || '').toLowerCase())) {
      req.staffRecord = staff;
      req.isSuperAdmin = true;
      if (await enforceMfa(req, res, staff, [], true)) return next();
      return;
    }
  } catch (e) { logger.error('[requireAdmin]', e.message); }
  res.status(403).json({ error: 'Admin only' });
}

// Stricter than requireAdmin: ONLY true admins (ADMIN_EMAILS/UIDS) + the 'manager'
// role. Used for privilege-sensitive actions (create/delete staff, set password,
// toggle active, create staff accounts). Excludes online_manager/daqqi_manager so
// they cannot escalate privileges — their operational access (which uses
// requireAdmin) is unchanged.
const SUPER_ADMIN_ROLES = ['admin', 'manager'];
async function requireSuperAdmin(req, res, next) {
  const { email, uid } = req.user || {};
  if (isInstituteOwner({ email, uid, tenantId: req.user?.tenant_id })) {
    req.isSuperAdmin = true;
    if (await enforceMfa(req, res, null, [], true)) return next();
    return;
  }
  try {
    const staff = await findActiveStaff(req, email);
    if (staff && SUPER_ADMIN_ROLES.includes((staff.role || '').toLowerCase())) {
      req.staffRecord = staff;
      req.isSuperAdmin = true;
      if (await enforceMfa(req, res, staff, [], true)) return next();
      return;
    }
  } catch (e) { logger.error('[requireSuperAdmin]', e.message); }
  res.status(403).json({ error: 'غير مصرح — إدارة الموظفين للمدير العام فقط' });
}

async function requireAdminOrOnlineManager(req, res, next) {
  const { email, uid } = req.user || {};
  if (isInstituteOwner({ email, uid, tenantId: req.user?.tenant_id })) {
    req.isSuperAdmin = true;
    if (await enforceMfa(req, res, null, [], true)) return next();
    return;
  }
  try {
    const staff = await findActiveStaff(req, email);
    if (staff && (FULL_ACCESS_ROLES.includes((staff.role || '').toLowerCase()) || (staff.role || '').toLowerCase() === 'online_manager')) {
      req.staffRecord = staff;
      if (FULL_ACCESS_ROLES.includes((staff.role || '').toLowerCase())) req.isSuperAdmin = true;
      if (await enforceMfa(req, res, staff, [], Boolean(req.isSuperAdmin))) return next();
      return;
    }
  } catch (e) { logger.error('[requireAdminOrOnlineManager]', e.message); }
  res.status(403).json({ error: 'Insufficient permissions' });
}

async function requireAdminOrOnlineManagerOrCollection(req, res, next) {
  const { email, uid } = req.user || {};
  if (isInstituteOwner({ email, uid, tenantId: req.user?.tenant_id })) {
    req.isSuperAdmin = true;
    if (await enforceMfa(req, res, null, [], true)) return next();
    return;
  }
  try {
    const staff = await findActiveStaff(req, email);
    if (staff && (FULL_ACCESS_ROLES.includes((staff.role || '').toLowerCase()) || ['online_manager', 'collection'].includes((staff.role || '').toLowerCase()))) {
      req.staffRecord = staff;
      if (FULL_ACCESS_ROLES.includes((staff.role || '').toLowerCase())) req.isSuperAdmin = true;
      if (await enforceMfa(req, res, staff, [], Boolean(req.isSuperAdmin))) return next();
      return;
    }
  } catch (e) { logger.error('[requireAdminOrOnlineManagerOrCollection]', e.message); }
  res.status(403).json({ error: 'Insufficient permissions' });
}

async function requireAdminOrStaff(req, res, next) {
  const { email, uid } = req.user || {};
  // The owner and a full-access role answer the tenant's MFA policy here as in
  // every other guard (MED-18): a route behind this guard alone let them through
  // unverified.
  if (isInstituteOwner({ email, uid, tenantId: req.user?.tenant_id })) {
    req.isSuperAdmin = true;
    if (await enforceMfa(req, res, null, [], true)) return next();
    return;
  }
  try {
    const staff = await findActiveStaff(req, email);
    if (staff) {
      req.staffRecord = staff;
      // Authority comes from the role, not from the server's env list. Every
      // other guard in this file already says so — requireAdmin, both online
      // manager guards and requireSuperAdmin all raise a full-access role here.
      // This one did not, and eighteen refusals downstream read `isSuperAdmin`
      // to decide whether the caller may act: the permission grid and the data
      // scope picker (403 PERMISSIONS_REQUIRE_SUPERADMIN), creating a
      // privileged staff row, setting a password at hire, the Dokki round
      // controls. An account whose role is ADMIN — the top role the product
      // offers — was refused all of them, and the only way to hold the
      // authority was to have your address written into an environment
      // variable on the server. That is why editing a staff member's
      // permissions changed nothing.
      if (FULL_ACCESS_ROLES.includes((staff.role || '').toLowerCase())) req.isSuperAdmin = true;
      if (staff.permissions_json && typeof staff.permissions_json === 'string') {
        try { req.staffRecord.permissionsArr = JSON.parse(staff.permissions_json); } catch (_) { req.staffRecord.permissionsArr = []; }
      } else if (Array.isArray(staff.permissions_json)) {
        req.staffRecord.permissionsArr = staff.permissions_json;
      } else {
        req.staffRecord.permissionsArr = [];
      }
      if (await enforceMfa(req, res, staff, [], Boolean(req.isSuperAdmin))) return next();
      return;
    }
  } catch (e) {
    // The lookup failed, not the account: told as «try again», so nothing takes it for a stopped employee (1 Dec 2026).
    logger.error('[requireAdminOrStaff]', e.message);
    return res.status(503).json({ error: 'السيستم مشغول لحظة — جرّب تاني', code: 'STAFF_LOOKUP_FAILED' });
  }
  // A live session of an account with no working staff record (stopped, or never an employee): the panel stops asking and says so.
  res.status(403).json({ error: 'Admin only', code: 'STAFF_REQUIRED' });
}

// Role-based default permissions — imported from master constants (api/constants/permissions.js)
// DO NOT duplicate here. Use ROLE_PERMS from the import above.
const ROLE_DEFAULT_PERMISSIONS_BE = ROLE_PERMS; // backwards-compat alias

// The authority a super admin holds does not carry a manager past the grid saved for him (constants/permissions.js isGridBound).
const passesEveryCheck = req => req.isSuperAdmin === true && !isGridBound(req.staffRecord);

function requirePermission(permission) {
  return async function(req, res, next) {
    if (passesEveryCheck(req)) {
      if (await enforceMfa(req, res, req.staffRecord, [permission], true)) return next();
      return;
    }
    if (!req.staffRecord) return res.status(403).json({ error: 'Staff record not found' });
    if (_hasPermission(req.staffRecord, permission)) {
      if (await enforceMfa(req, res, req.staffRecord, [permission])) return next();
      return;
    }
    res.status(403).json({ error: `Permission denied: ${permission}` });
  };
}

/** The inbox ('inbox') or «واتسابي» ('whatsapp'), by the rule in constants/permissions.js canUseChannel. */
function requireChannel(channel) {
  return async function(req, res, next) {
    if (passesEveryCheck(req)) {
      if (await enforceMfa(req, res, req.staffRecord, ['manage_inbox'], true)) return next();
      return;
    }
    if (!req.staffRecord) return res.status(403).json({ error: 'Staff record not found' });
    if (require('../constants/permissions').canUseChannel(req.staffRecord, channel)) {
      if (await enforceMfa(req, res, req.staffRecord, ['manage_inbox'])) return next();
      return;
    }
    res.status(403).json({
      error: channel === 'inbox' ? 'صندوق الرسائل مش من شغل التحصيل — استخدم «واتسابي»' : 'Permission denied: manage_inbox',
      code: 'CHANNEL_NOT_ALLOWED',
    });
  };
}

async function enforceMfa(req, res, staff = req.staffRecord, requestedPermissions = [], force = false) {
  try {
    const policy = await getMfaPolicy(req.tenantId);
    if (!policy.enabled || (!force && !policyRequiresStaff(policy, staff, requestedPermissions))) return true;
    // The session of an account the policy names has to come through the code sent to its email (lib/loginEmailCode.js). One that did not —
    // opened before the code existed, or by a door that skips it — is asked to sign in again, which now sends the code.
    if (req.user?.mfa_verified) return true;
    res.status(403).json({
      error: 'سجّل دخول من جديد بكود البريد الإلكتروني علشان تفتح الصفحة دي',
      code: 'MFA_REQUIRED',
    });
    return false;
  } catch (error) {
    logger.error('[enforceMfa]', error.message);
    res.status(503).json({ error: 'MFA policy unavailable', code: 'MFA_POLICY_UNAVAILABLE' });
    return false;
  }
}

/**
 * Your own record needs no permission; somebody else's needs the usual one.
 *
 * The staff profile page is reached at /staff/:id and reads
 * /api/admin/hr/staff/:id/profile, which asks for view_hr — a permission most
 * roles do not carry. So an employee opening their own page got 403: the
 * institute's HR manager could not see her own profile, her own targets or her
 * own messages, because her grid had been narrowed to lead and client work.
 * Seeing your own record is not an HR permission.
 */
function requirePermissionOrSelf(permission, param = 'id') {
  const gate = requirePermission(permission);
  return async function(req, res, next) {
    const mine = req.staffRecord?.id && String(req.staffRecord.id) === String(req.params?.[param]);
    if (!mine) return gate(req, res, next);
    // Reading your own record is not the privileged action the policy is about,
    // so it is weighed as itself rather than as the permission being bypassed.
    if (await enforceMfa(req, res, req.staffRecord, [])) return next();
  };
}

/**
 * Any staff member may call; the handler answers with their own rows, and the
 * named permission is what widens the answer to everybody else's.
 *
 * The two personal panels on the page every employee lands on — their tasks and
 * their notifications — were gated on view_dashboard, which every role's
 * defaults happen to carry and a narrowed grid does not. The HR manager's own
 * home page answered «Permission denied: view_dashboard» twice while showing
 * her name at the top. Both handlers already scope a non-manager to their own
 * rows (GET /api/admin/tasks through `mineOnly`, notifications through
 * `visibilitySql`), so the gate was refusing a question that had already been
 * answered safely.
 *
 * The permission is still named here: it is what the handler widens on, and a
 * caller with no staff record at all is refused by it as before.
 */
function requirePermissionOrOwnRows(permission) {
  const gate = requirePermission(permission);
  return async function(req, res, next) {
    if (!req.staffRecord && !req.isSuperAdmin) return gate(req, res, next);
    if (await enforceMfa(req, res, req.staffRecord, [])) return next();
  };
}

/**
 * A route that answers only the signed-in employee's OWN rows (the handler filters on req.staffRecord.id), so it names no permission. The name is what the permission-matrix scan
 * (tools/permission-matrix-scan.mjs) recognises as «this route is self-only on purpose». An account with no staff record gets an empty answer from the handler, never another's rows.
 */
function requireSelfScope(req, res, next) {
  if (!req.staffRecord && !req.isSuperAdmin) return res.status(403).json({ error: 'Staff record not found' });
  req.selfScopeOnly = true;
  return next();
}

function requireAnyPermission(...permissions) {
  return async function(req, res, next) {
    if (passesEveryCheck(req)) {
      if (await enforceMfa(req, res, req.staffRecord, permissions, true)) return next();
      return;
    }
    if (!req.staffRecord) return res.status(403).json({ error: 'Staff record not found' });
    if (permissions.some(permission => _hasPermission(req.staffRecord, permission))) {
      if (await enforceMfa(req, res, req.staffRecord, permissions)) return next();
      return;
    }
    return res.status(403).json({ error: `Permission denied: one of ${permissions.join(', ')}` });
  };
}

module.exports = {
  ADMIN_EMAILS, ADMIN_UIDS, PLATFORM_ADMIN_EMAILS, PLATFORM_ADMIN_UIDS,
  ROLE_DEFAULT_PERMISSIONS_BE, holdsOwnerPowers, mayPreviewAccounts, isInstituteOwner, isOwnerAddress, isOwnerRequest, isPlatformAdminIdentity,
  hasSignedToken, optionalAuth, requireAuth, requireAdmin, requireSuperAdmin, requirePlatformAdmin,
  requireAdminOrOnlineManager, requireAdminOrOnlineManagerOrCollection,
  requireAdminOrStaff, requirePermission, requirePermissionOrSelf, requirePermissionOrOwnRows, requireSelfScope, requireChannel,
  requireAnyPermission, enforceMfa, invalidateIdentity, applyPreview,
};
