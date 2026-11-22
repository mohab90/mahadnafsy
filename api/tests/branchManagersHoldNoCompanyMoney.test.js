'use strict';
/**
 * 22 Nov 2026, the owner: the Dokki and Tagamoa managers hold too many permissions. Whatever their saved grid says, the accounts (view_financial) and the approval of transfers
 * (confirm_transfers) are not theirs; their branch's books (branch_books) are. Every other role is as it was.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hasPermission, ROLE_PERMS } = require('../constants/permissions');

const manager = (role, permissions = null) => ({ role, permissions_json: permissions ? JSON.stringify(permissions) : null });

test('the two branch managers never hold the accounts or the approval of transfers, not even by a saved grid', () => {
  for (const role of ['DAQQI_MANAGER', 'TAGAMOA_MANAGER']) {
    for (const staff of [manager(role), manager(role, ['view_financial', 'confirm_transfers', 'manage_financial'])]) {
      assert.equal(hasPermission(staff, 'view_financial'), false, `${role} view_financial`);
      assert.equal(hasPermission(staff, 'confirm_transfers'), false, `${role} confirm_transfers`);
      assert.equal(hasPermission(staff, 'branch_books'), true, `${role} branch_books`);
    }
    assert.equal(ROLE_PERMS[role.toLowerCase()].includes('view_financial'), false, `${role} defaults`);
  }
});

test('the branch manager keeps paying his own branch\'s staff, and every other role is as it was', () => {
  assert.equal(hasPermission(manager('DAQQI_MANAGER'), 'manage_financial'), true);
  assert.equal(hasPermission(manager('ACCOUNTANT'), 'view_financial'), true);
  assert.equal(hasPermission(manager('ACCOUNTANT'), 'branch_books'), false);
  assert.equal(hasPermission(manager('RECEPTION_DAQQI'), 'branch_books'), false);
  assert.equal(hasPermission(manager('ADMIN'), 'view_financial'), true);
  assert.equal(hasPermission(manager('SUPPORT'), 'confirm_transfers'), true);
});
