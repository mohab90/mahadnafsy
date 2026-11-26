'use strict';

// Logic sweep #16, 26 Nov 2026: an account placed in one branch that is not its manager — an accountant with data scope «branch:DAQQI» — was offered every
// box of the institute in the expense form («خزنة الإداري», «أحمد السعودية») and could pay from it. Like the branch manager, it pays from its branch's own
// cash or visa box only (lib/branchBooks.js ownBranchBoxOnly, read by /finance/box-options and the expense save).

const test = require('node:test');
const assert = require('node:assert/strict');
const { ownBranchBoxOnly } = require('../lib/branchBooks');

const at = (role, scope) => ({ isSuperAdmin: false, staffRecord: { id: 'x', role, data_scope: scope || null } });

test('a Dokki-placed accountant pays from the Dokki boxes only', () => {
  const req = at('ACCOUNTANT', 'branch:DAQQI');
  assert.equal(ownBranchBoxOnly(req, { method: 'خزنة الدقي - كاش', currency: 'EGP' }), true);
  assert.equal(ownBranchBoxOnly(req, { method: 'خزنة الإداري', currency: 'EGP' }), false);
  assert.equal(ownBranchBoxOnly(req, { method: 'أحمد السعودية', currency: 'SAR' }), false);
});

test('the institute\'s accounts and the branch manager are as before', () => {
  assert.equal(ownBranchBoxOnly(at('ACCOUNTANT'), { method: 'خزنة الإداري', currency: 'EGP' }), true);
  assert.equal(ownBranchBoxOnly(at('DAQQI_MANAGER'), { method: 'خزنة الإداري', currency: 'EGP' }), false);
});
