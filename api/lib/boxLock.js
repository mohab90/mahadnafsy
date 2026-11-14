'use strict';

// The tenant-wide box lock every change to a cash box takes (routes/finance/budgets.js, routes/hr/payouts.js): a balance is read, checked and written, and two changes
// must not read it together. One place for its name and for the rule that boxes belong to the institute's main books.

const { createHash } = require('node:crypto');
const { resolveFinancialScope } = require('./financialScope');

const lockNameOf = tenantId => `boxes:${createHash('sha256').update(String(tenantId)).digest('hex').slice(0, 48)}`;

/** True when the request sees the institute's whole books (no branch scope): the only view that touches the boxes. */
function mainBooksOnly(req) {
  const scope = resolveFinancialScope(req, { requestedBranch: null });
  return !scope.branchId && scope.kind === 'all';
}

/** Takes the lock on `conn` (10 s). Resolves the lock's name, or null when another change holds it. */
async function acquireBoxLock(conn, tenantId) {
  const name = lockNameOf(tenantId);
  const [[lock]] = await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [name]);
  return Number(lock?.acquired) === 1 ? name : null;
}

const releaseBoxLock = (conn, name) => (name ? conn.query('SELECT RELEASE_LOCK(?)', [name]).catch(() => {}) : Promise.resolve());

const BOXES_BUSY = { error: 'في تعديل تاني على الخزائن شغال دلوقتي — استنى ثواني وجرّب تاني.', code: 'BOXES_BUSY' };

module.exports = { BOXES_BUSY, acquireBoxLock, lockNameOf, mainBooksOnly, releaseBoxLock };
