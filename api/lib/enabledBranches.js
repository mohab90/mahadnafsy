'use strict';
/**
 * Which branches may be given NEW clients and bookings.
 *
 * Leads are not limited: «الليدز سيبها عادي انما ميبقاش في عملاء تروح… بنجمع ليدز عشان لما يفتح نكلمهم ونديهم خصومات» (the owner,
 * 18 Nov 2026). A lead asking for a closed branch keeps it; a client, a conversion to a client and a round booking do not.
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
// Stopped by the owner whatever the settings row says (26 Nov 2026, said for the fourth time: «التجمع حاليا واقف … الفرع واقف حاليا ممنوع تبعتله عملاء ولا تخليه
// اصلا شغال»): a row switched on in الإعدادات ← الفروع does not reopen it. Reopening the branch is taking it off this list.
// A Set, so the tests of the stopped branch's own screens can reopen it for themselves (`STOPPED.delete('TAGAMOA')`); nothing in the app changes it.
const STOPPED = new Set(['TAGAMOA']);
const isStoppedBranch = branch => STOPPED.has(normalizeBranch(branch, null));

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
  for (const key of STOPPED) off.add(key);
  return off;
}

/** Whether `branch` (any spelling) is switched off. An unknown or empty value is not «off». */
async function isBranchDisabled(branch, tenantId = DEFAULT_TENANT, db = pool) {
  const key = normalizeBranch(branch, null);
  if (!key) return false;
  return (await disabledBranchKeys(tenantId, db)).has(key);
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
const STOPPED_BRANCH_MESSAGE = 'الفرع ده واقف حاليًا ومينفعش يتحجز عليه — اختار فرع شغال';

module.exports = { STOPPED, isStoppedBranch, disabledBranchKeys, isBranchDisabled, movesOntoDisabledBranch, DISABLED_BRANCH_MESSAGE, STOPPED_BRANCH_MESSAGE };
