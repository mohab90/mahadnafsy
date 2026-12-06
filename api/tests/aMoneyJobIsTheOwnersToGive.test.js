'use strict';
// 7 Dec 2026 review, S2: which jobs only the owner gives — the ones that correct payments or approve refunds.
const test = require('node:test');
const assert = require('node:assert/strict');
const { roleIsOwnersToGive } = require('../lib/permissionGrant');

test('a job that corrects payments or approves refunds is the owner\'s; the desks\' jobs are HR\'s', () => {
  for (const role of ['ADMIN', 'manager', 'accountant', 'online_manager', 'daqqi_manager', 'sales_collection_manager']) {
    assert.equal(roleIsOwnersToGive(role, 'tenant-default'), true, role);
  }
  for (const role of ['sales', 'COLLECTION', 'support', 'hr', 'reception_daqqi', 'other', 'instructor', '']) {
    assert.equal(roleIsOwnersToGive(role, 'tenant-default'), false, role);
  }
});
