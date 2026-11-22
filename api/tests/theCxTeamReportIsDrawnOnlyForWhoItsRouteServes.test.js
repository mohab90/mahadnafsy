'use strict';

// «أداء فريق خدمة العملاء» is open to manage_inbox (its figures, GET /api/admin/cx-performance) but its team report reads
// /api/admin/team-hub/support, which answers manage_sales_team and view_perf_cx only: the accountant opened it onto a refused call and a
// «غير مصرح» panel (role sweep, 21 Nov 2026). The report is drawn only for the accounts its route serves.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the report is drawn for exactly the permissions its route answers', () => {
  const route = read('api/routes/misc/teamHub.js');
  const readers = /support:\s*\[([^\]]*)\]/.exec(route);
  assert.ok(readers);
  const routePermissions = readers[1].split(',').map(item => item.trim().replace(/'/g, ''));
  const tabs = read('admin/pages/dashboard/GeneralDashboardTabs.tsx');
  const body = /function CxTeamWithReport[\s\S]*?\n}\n/.exec(tabs);
  assert.ok(body);
  for (const permission of routePermissions) assert.match(body[0], new RegExp(`can\\('${permission}'\\)`));
  assert.match(body[0], /readsTeamReport && <TeamHubPage dept="support" \/>/);
});
