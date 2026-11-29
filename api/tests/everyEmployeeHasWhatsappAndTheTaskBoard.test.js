'use strict';

// «كل الحسابات لازم يظهرلها واتسابي ولوحة المهام» (29 Nov 2026): the two screens go by no job and no permission grid; the task board shows an employee only the tasks
// assigned to them (the server's own rule, tests/integration/staffTasksAreTheirOwn.integration.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { ROLE_PERMS, canUseChannel } = require('../constants/permissions');
const { read } = require('./support/repo');

test('«واتسابي» is open to every job, with any grid, on the server', () => {
  for (const role of Object.keys(ROLE_PERMS)) {
    assert.equal(canUseChannel({ role, permissions_json: '[]' }, 'whatsapp'), true, role);
  }
  assert.equal(canUseChannel({ role: 'sales', permissions_json: '[]' }, 'inbox'), false, 'the shared inbox is still its own permission');
  assert.equal(canUseChannel({ role: 'accountant', permissions_json: JSON.stringify(['use_team_inbox']) }, 'inbox'), true);
});

test('the screen\'s rule says the same, and the two screens are in the menu of everyone', () => {
  assert.ok(read('admin/constants/permissions.ts').includes("return Boolean(staff);"));
  assert.ok(read('admin/lib/access.ts').includes("return channel === 'inbox' ? can(viewer, 'use_team_inbox') : true;"));
  assert.ok(read('admin/pages/dashboard/tabPermissionMap.ts').includes('tasks_board:        null,'));
});
