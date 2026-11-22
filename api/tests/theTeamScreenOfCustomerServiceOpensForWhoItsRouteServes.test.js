'use strict';

// «أداء فريق خدمة العملاء» was offered to everyone holding manage_inbox (the accountant's menu included) and opened onto a refused call:
// its page reads /api/admin/team-hub/support, which answers manage_sales_team and view_perf_cx. Role sweep of 21 Nov 2026.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the screen opens for exactly the permissions its route answers', () => {
  const route = read('api/routes/misc/teamHub.js');
  const readers = /support:\s*\[([^\]]*)\]/.exec(route);
  assert.ok(readers, 'the route names who reads the support page');
  const routePermissions = readers[1].split(',').map(item => item.trim().replace(/'/g, ''));
  const map = read('admin/pages/dashboard/tabPermissionMap.ts');
  const gate = /cx_team:\s*\[([^\]]*)\]/.exec(map);
  assert.ok(gate, 'the screen has a gate');
  const gatePermissions = gate[1].split(',').map(item => item.trim().replace(/'/g, ''));
  assert.deepEqual(gatePermissions.sort(), routePermissions.sort());
});
