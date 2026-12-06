'use strict';

const DEFAULT_TENANT_ID = process.env.DEFAULT_TENANT_ID || 'tenant-default';

function normalizeTenantId(value) {
  return String(value || '').trim();
}

function tenantIdFromPayload(payload) {
  return normalizeTenantId(payload?.tid || payload?.tenant_id) || DEFAULT_TENANT_ID;
}

// req.tenantId is canonicalised by tenantContext before auth runs. A signed
// token is never allowed to cross that boundary; old tokens without a tenant
// claim remain confined to the canonical default tenant.
function getTrustedTenantId(req, signedTenantId = req.user?.tenant_id) {
  const requestTenantId = normalizeTenantId(req.tenantId);
  const userTenantId = normalizeTenantId(signedTenantId) || DEFAULT_TENANT_ID;
  if (requestTenantId && requestTenantId !== userTenantId) return null;
  return requestTenantId || userTenantId;
}

// A row is claimed by its email only for a sign-in whose address is proven. An address typed on a sign-up or activation page is a claim, not
// the employee: a client who typed an employee's address would have become them (7 Dec 2026 review, S1/S5/S6).
async function emailProven(query, tenantId, uid) {
  const [[account]] = await query('SELECT email_unverified FROM users WHERE id = ? AND tenant_id = ? LIMIT 1', [uid, tenantId]);
  return Boolean(account) && Number(account.email_unverified) !== 1;
}

async function findActiveStaff(req, email, { includePermissions = false, query } = {}) {
  if (typeof query !== 'function') throw new TypeError('findActiveStaff requires a query function');
  const tenantId = getTrustedTenantId(req);
  if (!tenantId || !String(email || '').trim()) return null;
  // data_scope always travels with the record: it is the per-staff override for
  // the role-keyed DATA_SCOPE table, and leadScope()/resolveFinancialScope()
  // read it off req.staffRecord on every request, not just permission-aware ones.
  const fields = includePermissions
    ? 'id, role, data_scope, permissions_json, tenant_id'
    : 'id, role, data_scope, tenant_id';
  // The employee is the row tied to this sign-in (staff.user_id = the token's users.id, migration 474). A row is found by its email only while it is tied
  // to no sign-in or to this one, so editing a row's email to someone else's never makes it answer for their sign-in (A4, 6 Dec 2026). A row found by its
  // email and tied to nothing is tied to this sign-in on the way.
  const uid = String(req.user?.uid || '').trim();
  const [[staff]] = uid
    ? await query(
      `SELECT ${fields}, user_id FROM staff
       WHERE tenant_id = ?
         AND (user_id = ? OR (LOWER(TRIM(email)) COLLATE utf8mb4_unicode_ci = ? AND user_id IS NULL))
         AND is_active = 1
       ORDER BY user_id IS NULL
       LIMIT 1`,
      [tenantId, uid, String(email).toLowerCase().trim()],
    )
    : await query(
      `SELECT ${fields}, user_id FROM staff
       WHERE tenant_id = ?
         AND LOWER(TRIM(email)) COLLATE utf8mb4_unicode_ci = ?
         AND is_active = 1
       LIMIT 1`,
      [tenantId, String(email).toLowerCase().trim()],
    );
  // A row tied to a sign-in that no longer exists is no one's: it answers for its email again, and is tied to this sign-in.
  if (!staff && uid && await emailProven(query, tenantId, uid)) {
    const [[orphan]] = await query(
      `SELECT ${fields.split(', ').map(column => `s.${column}`).join(', ')}, s.user_id FROM staff s
         LEFT JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
        WHERE s.tenant_id = ? AND LOWER(TRIM(s.email)) COLLATE utf8mb4_unicode_ci = ? AND s.is_active = 1 AND u.id IS NULL
        LIMIT 1`,
      [tenantId, String(email).toLowerCase().trim()],
    );
    if (orphan) {
      await query('UPDATE staff SET user_id = ? WHERE id = ? AND tenant_id = ?', [uid, orphan.id, tenantId]).catch(() => {});
      orphan.user_id = uid;
      await attachBranchTeam(query, tenantId, orphan);
      return orphan;
    }
  }
  if (staff && uid && !staff.user_id) {
    if (!await emailProven(query, tenantId, uid)) return null;
    await query('UPDATE staff SET user_id = ? WHERE id = ? AND tenant_id = ? AND user_id IS NULL', [uid, staff.id, tenantId]).catch(() => {});
    staff.user_id = uid;
  }
  if (staff) await attachBranchTeam(query, tenantId, staff);
  return staff || null;
}

// A branch desk's leads are the ones handed to its team (lib/leadAccess.js). The team's staff ids travel with the record, so the lead queries
// name them as a list: through a subquery under an OR the database walked every lead of the table (9 s on 600,000 for a Dokki account that
// owns none, found by the role sweep of 21 Nov 2026) where the list is answered from the assignment indexes in milliseconds.
const BRANCH_TEAM_TTL_MS = 60 * 1000;
const branchTeamCache = new Map();
async function attachBranchTeam(query, tenantId, staff) {
  const { PHYSICAL_BRANCHES } = require('./physicalBranches');
  const branch = Object.keys(PHYSICAL_BRANCHES).find(key => [PHYSICAL_BRANCHES[key].managerRole, PHYSICAL_BRANCHES[key].receptionRole].includes(String(staff.role || '').toUpperCase()));
  if (!branch) return;
  const key = `${tenantId}|${branch}`;
  let entry = branchTeamCache.get(key);
  if (!entry || Date.now() - entry.at > BRANCH_TEAM_TTL_MS) {
    const roles = [PHYSICAL_BRANCHES[branch].managerRole, PHYSICAL_BRANCHES[branch].receptionRole].map(role => role.toLowerCase());
    const [rows] = await query('SELECT id FROM staff WHERE tenant_id=? AND LOWER(role) IN (?,?)', [tenantId, ...roles]);
    entry = { at: Date.now(), ids: rows.map(row => row.id) };
    branchTeamCache.set(key, entry);
  }
  staff.branch_team = { scope: `branch:${branch}`, ids: entry.ids };
}

module.exports = {
  DEFAULT_TENANT_ID,
  findActiveStaff,
  getTrustedTenantId,
  tenantIdFromPayload,
};
