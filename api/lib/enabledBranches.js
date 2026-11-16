'use strict';
/**
 * Which branches may be given NEW clients and leads.
 *
 * «فرع التجمع متقفل في الإعدادات وعملاء بيتسجلوا عليه». Turning a branch off in
 * الإعدادات ← الفروع (branches.is_active = 0) only hid it from the pickers: the
 * public forms still took «فرع التجمع» from the visitor's dropdown, a staff
 * member could type it into a lead, and the lead then went to that branch's
 * team. The rule lives here, once, and every path that FILES a record under a
 * branch asks it.
 *
 * Tagamoa is built in but starts hidden (lib/branchesRepo.js): with no active
 * row for it, it is off too. Other branches are off only when a row says so.
 * Records already filed under an off branch are never touched — they are
 * listed for the manager to move (tools/disabled-branch-records.cjs, the
 * «سجلات فرع مقفول» review).
 */
const { pool } = require('./db');
const { normalizeBranch } = require('./branches');
const { DEFAULT_TENANT } = require('../middleware/tenantContext');

const OFF_BY_DEFAULT = Object.freeze(['TAGAMOA']);

/** The canonical keys that may not be chosen, from the branches table. */
async function disabledBranchKeys(tenantId = DEFAULT_TENANT, db = pool) {
  const off = new Set();
  const on = new Set();
  try {
    const [rows] = await db.query('SELECT branch_key, branch_type, is_active FROM branches WHERE tenant_id=?', [tenantId]);
    for (const row of rows) {
      const key = normalizeBranch(row.branch_key, null);
      if (!key) continue;
      (Number(row.is_active) === 1 ? on : off).add(key);
    }
  } catch { /* no table: the defaults below decide */ }
  for (const key of OFF_BY_DEFAULT) if (!on.has(key)) off.add(key);
  for (const key of on) off.delete(key);
  return off;
}

/** Whether `branch` (any spelling) is switched off. An unknown or empty value is not «off». */
async function isBranchDisabled(branch, tenantId = DEFAULT_TENANT, db = pool) {
  const key = normalizeBranch(branch, null);
  if (!key) return false;
  return (await disabledBranchKeys(tenantId, db)).has(key);
}

/**
 * The branch to file a new record under: the one asked for when it is on,
 * else the fallback (the visitor's own country branch, ONLINE_EGYPT…).
 */
async function chooseEnabledBranch(asked, fallback, tenantId = DEFAULT_TENANT, db = pool) {
  const key = normalizeBranch(asked, null);
  if (!key) return fallback;
  return (await disabledBranchKeys(tenantId, db)).has(key) ? fallback : key;
}

/**
 * For a STAFF save: true when the record is being put on a switched-off branch.
 * A record that is already there and keeps it is not «being put» — the manager
 * must still be able to edit it, and move it away.
 */
async function movesOntoDisabledBranch(newBranch, currentBranch, tenantId = DEFAULT_TENANT, db = pool) {
  const wanted = normalizeBranch(newBranch, null);
  if (!wanted || wanted === normalizeBranch(currentBranch, null)) return false;
  return (await disabledBranchKeys(tenantId, db)).has(wanted);
}

const DISABLED_BRANCH_MESSAGE = 'الفرع ده متقفل في الإعدادات — اختار فرع شغال';

module.exports = { disabledBranchKeys, isBranchDisabled, chooseEnabledBranch, movesOntoDisabledBranch, DISABLED_BRANCH_MESSAGE };
