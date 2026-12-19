'use strict';

// «أداء فريق خدمة العملاء» is open to manage_inbox (its figures, GET /api/admin/cx-performance) but its team report reads
// /api/admin/team-hub/support, which answers manage_sales_team and view_perf_cx only: the accountant opened it onto a refused call and a
// «غير مصرح» panel (role sweep, 21 Nov 2026). The report is drawn only for the accounts its route serves.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the report is drawn for exactly the permissions its route answers', () => {
  // One rule since 17 Dec 2026: the route reads lib/teamReportReaders.js, the screens admin/lib/teamReportAccess.ts.
  const { TEAM_READERS } = require('../lib/teamReportReaders');
  assert.match(read('api/routes/misc/teamHub.js'), /teamReportRefusal\(req, dept\)/);
  const access = read('admin/lib/teamReportAccess.ts');
  const readers = /support:\s*\[([^\]]*)\]/.exec(access);
  assert.ok(readers);
  assert.deepEqual(readers[1].split(',').map(item => item.trim().replace(/'/g, '')).filter(Boolean), TEAM_READERS.support);
  const page = read('admin/pages/dashboard/tabs/reports/CxReportPage.tsx');
  assert.match(page, /readsReportOf\('support', can\)/);
  assert.match(page, /readsTeamReport \? <TeamReport dept="support"/, 'the team report only for its readers; the ticket figures otherwise');
  assert.match(read('admin/pages/dashboard/GeneralDashboardTabs.tsx'), /key: 'cx_team', Component: CxReportPage/);
});
