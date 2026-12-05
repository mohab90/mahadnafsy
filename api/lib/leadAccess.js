'use strict';

const { resolveDataScope } = require('../constants/permissions');

// A branch scope may name one branch ('branch:DAQQI') or several
// ('branch:ONLINE_EGYPT,ONLINE_SAUDI'). Roles that oversee a group of branches —
// an online manager covering the three online branches — cannot be expressed
// with a single value, and the alternative was giving them 'all', which also
// exposes other branches' data.
function branchesFromScope(scope) {
  return String(scope).slice(7).split(',').map(b => b.trim()).filter(Boolean);
}

// The Dokki desk's leads are the ones handed to the Dokki team: «الليدات
// المعينه لفريق الدقي فقط». Its branch scope listed every lead tagged DAQQI —
// 5,887 on 30 Sep 2026, every one of them a sales rep's.
//
// The same holds at every physical branch: the Tagamoa desk's leads are its own
// team's (lib/physicalBranches.js).
const DAQQI_TEAM_ROLES = ['daqqi_manager', 'reception_daqqi'];
const DAQQI_TEAM_IDS = `SELECT id FROM staff WHERE tenant_id=? AND LOWER(role) IN ('daqqi_manager','reception_daqqi')`;
const { PHYSICAL_BRANCHES } = require('./physicalBranches');
const BRANCH_TEAM = Object.fromEntries(Object.values(PHYSICAL_BRANCHES).map(branch => {
  const roles = [branch.managerRole.toLowerCase(), branch.receptionRole.toLowerCase()];
  return [`branch:${branch.key}`, { roles, ids: `SELECT id FROM staff WHERE tenant_id=? AND LOWER(role) IN (${roles.map(r => `'${r}'`).join(',')})` }];
}));

// The second half of the collection scope was `lead.id IN (SELECT lead_id FROM subscribers WHERE assigned_cs_id = me)` under an OR, which the database
// answered by walking every lead of the table (4-8 s at 600,000, an empty scope included). leads.client_cs_id (migration 430, kept by triggers on
// subscribers) names the officer of the lead's clients, so both halves are index lookups; it holds '*' when the lead's clients have different
// officers, and only those rare leads go on to the subquery.
function collectionLeadScope(tenantId, staffId, alias = 'l') {
  const lead = alias ? `${alias}.` : '';
  return {
    sql: ` AND (${lead}assigned_cs_id=? OR ${lead}client_cs_id=? OR (${lead}client_cs_id='*' AND ${lead}id IN (SELECT lead_id FROM subscribers WHERE tenant_id=? AND assigned_cs_id=? AND lead_id IS NOT NULL)))`,
    params: [staffId, staffId, tenantId, staffId],
  };
}

/**
 * The clients assigned to me, by scope: a rep's (assigned to them, or the lead they came from is), a collection officer's (assigned_cs_id), or both for the
 * combined job (assigned_both). null for a scope that is not «assigned to me». `alias` is the subscribers alias.
 */
function assignedClientSql(scope, staffId, alias = 's') {
  const sales = { sql: `(${alias}.assigned_sales_id = ? OR (${alias}.lead_id IS NOT NULL AND EXISTS (SELECT 1 FROM leads own_lead WHERE own_lead.id = ${alias}.lead_id AND own_lead.tenant_id=${alias}.tenant_id AND own_lead.assigned_sales_id = ?)))`, params: [staffId, staffId] };
  const cs = { sql: `${alias}.assigned_cs_id = ?`, params: [staffId] };
  if (scope === 'assigned_sales') return sales;
  if (scope === 'assigned_cs') return cs;
  if (scope === 'assigned_both') return { sql: `(${sales.sql} OR ${cs.sql})`, params: [...sales.params, ...cs.params] };
  return null;
}

function leadScope({ tenantId, staffRecord, isSuperAdmin }, alias = 'l') {
  if (!staffRecord || isSuperAdmin) return { scope: 'all', sql: '', params: [], none: false };
  const scope = resolveDataScope(staffRecord, { fallback: 'assigned_sales' });
  if (scope === 'none') return { scope, sql: ' AND 1=0', params: [], none: true };
  if (scope === 'assigned_sales') {
    return { scope, sql: ` AND ${alias}.assigned_sales_id=?`, params: [staffRecord.id], none: false };
  }
  // A collection officer's leads: the ones handed to them from the remaining
  // data (leads.assigned_cs_id — «اوزعلهم من الداتا المتبقية») and the lead
  // behind every client they collect from. It was the second alone, so data
  // distributed to the collection team reached nobody's screen.
  if (scope === 'assigned_cs') return { scope, ...collectionLeadScope(tenantId, staffRecord.id, alias), none: false };
  // The combined job: a rep's leads and a collection officer's, together. Without this line the scope fell through to the last one, every lead.
  if (scope === 'assigned_both') {
    const collection = collectionLeadScope(tenantId, staffRecord.id, alias);
    return { scope, sql: ` AND (${alias}.assigned_sales_id=? OR ${collection.sql.replace(/^ AND /, '')})`, params: [staffRecord.id, ...collection.params], none: false };
  }
  const team = BRANCH_TEAM[scope];
  if (team && team.roles.includes(String(staffRecord.role || '').toLowerCase())) {
    const listed = staffRecord.branch_team;
    if (listed && listed.scope === scope && listed.ids.length) {
      const marks = listed.ids.map(() => '?').join(',');
      return { scope, sql: ` AND (${alias}.assigned_sales_id IN (${marks}) OR ${alias}.assigned_cs_id IN (${marks}))`, params: [...listed.ids, ...listed.ids], none: false };
    }
    return {
      scope,
      sql: ` AND (${alias}.assigned_sales_id IN (${team.ids}) OR ${alias}.assigned_cs_id IN (${team.ids}))`,
      params: [tenantId, tenantId],
      none: false,
    };
  }
  if (scope.startsWith('branch:')) {
    const branches = branchesFromScope(scope);
    if (!branches.length) return { scope, sql: ' AND 1=0', params: [], none: true };
    return {
      scope,
      sql: ` AND ${alias}.branch IN (${branches.map(() => '?').join(',')})`,
      params: branches,
      none: false,
    };
  }
  return { scope: 'all', sql: '', params: [], none: false };
}

// Every physical branch's desk roles (Dokki's and Tagamoa's).
const BRANCH_DESK_ROLES = Object.values(BRANCH_TEAM).flatMap(team => team.roles);

module.exports = { leadScope, assignedClientSql, collectionLeadScope, branchesFromScope, DAQQI_TEAM_ROLES, BRANCH_DESK_ROLES };
