'use strict';

// The tenant-wide box lock every change to a cash box takes (routes/finance/budgets.js, routes/hr/payouts.js): a balance is read, checked and written, and two changes
// must not read it together. One place for its name and for the rule that boxes belong to the institute's main books.

const { createHash } = require('node:crypto');
const { resolveFinancialScope } = require('./financialScope');
const { canonicalChannel } = require('./paymentChannels');
const { isDokkiCashBox } = require('./paymentApprovalPolicy');

const lockNameOf = tenantId => `boxes:${createHash('sha256').update(String(tenantId)).digest('hex').slice(0, 48)}`;

/** True when the request sees the institute's whole books (no branch scope): the only view that touches the boxes. */
function mainBooksOnly(req) {
  const scope = resolveFinancialScope(req, { requestedBranch: null });
  return !scope.branchId && scope.kind === 'all';
}

/**
 * Who may pay out of which box (15 Nov 2026, the owner): main-books staff pay everyone from any box; a branch's accountant or manager pays the employees of THEIR branch
 * from THEIR branch's box (Dokki: the Dokki cash box; Tagamoa: a box named for it). Resolves null when allowed, else { status, body } to answer with.
 * `staffBranchId` is the paid employee's branch (staff.branch_id); null skips that check (a run is checked by its own branch).
 */
function branchOwnsBox(branch, method) {
  if (branch === 'DAQQI') return isDokkiCashBox(method);
  if (branch === 'TAGAMOA') return canonicalChannel(method).includes('التجمع');
  return false;
}
function payScopeRefusal(req, { staffBranchId = null, box = '' } = {}) {
  let scope;
  try { scope = resolveFinancialScope(req, { requestedBranch: null }); } catch { scope = null; }
  if (scope && scope.kind === 'all' && !scope.branchId) return null;
  if (!scope || scope.kind !== 'branch' || !scope.branchId) return { status: 403, body: { error: 'الصرف من الخزن للحسابات الرئيسية أو لمسئول الفرع', code: 'BOXES_NOT_YOURS' } };
  if (staffBranchId !== null && String(staffBranchId) !== scope.branchId) return { status: 403, body: { error: 'تقدر تصرف لموظفين فرعك بس', code: 'PAY_OTHER_BRANCH' } };
  if (box && !branchOwnsBox(scope.branch, box)) return { status: 403, body: { error: 'تقدر تصرف من خزنة فرعك بس', code: 'BOX_OTHER_BRANCH' } };
  return null;
}

/** Takes the lock on `conn` (10 s). Resolves the lock's name, or null when another change holds it. */
async function acquireBoxLock(conn, tenantId) {
  const name = lockNameOf(tenantId);
  const [[lock]] = await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [name]);
  return Number(lock?.acquired) === 1 ? name : null;
}

const releaseBoxLock = (conn, name) => (name ? conn.query('SELECT RELEASE_LOCK(?)', [name]).catch(() => {}) : Promise.resolve());

const BOXES_BUSY = { error: 'في تعديل تاني على الخزائن شغال دلوقتي — استنى ثواني وجرّب تاني.', code: 'BOXES_BUSY' };

module.exports = { BOXES_BUSY, acquireBoxLock, branchOwnsBox, lockNameOf, mainBooksOnly, payScopeRefusal, releaseBoxLock };
