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
  const page = read('admin/pages/dashboard/tabs/reports/CxReportPage.tsx');
  for (const permission of routePermissions) assert.match(page, new RegExp(`can\\('${permission}'\\)`));
  assert.match(page, /readsTeamReport \? <TeamReport dept="support"/, 'the team report only for its readers; the ticket figures otherwise');
  assert.match(read('admin/pages/dashboard/GeneralDashboardTabs.tsx'), /key: 'cx_team', Component: CxReportPage/);
});
