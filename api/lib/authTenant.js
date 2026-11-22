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
  const [[staff]] = await query(
    `SELECT ${fields} FROM staff
     WHERE tenant_id = ?
       AND LOWER(TRIM(email)) COLLATE utf8mb4_unicode_ci = ?
       AND is_active = 1
     LIMIT 1`,
    [tenantId, String(email).toLowerCase().trim()],
  );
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
