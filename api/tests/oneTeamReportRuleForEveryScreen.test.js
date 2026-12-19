'use strict';

// Live test, 17 Dec 2026: «فريق وتقارير التجمع» told the owner «تقرير الفريق مش متاح لحسابك» while «إحصائيات التجمع» showed him the same branch's
// team report — each place kept its own list of readers. One rule now (api/lib/teamReportReaders.js ↔ admin/lib/teamReportAccess.ts) for both routes
// and every screen; Tagamoa has its own team page; and the Tagamoa pages no longer list Dokki's trainers or offer «شهادات المعهد للدقي».

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');
const { TEAM_READERS, ANY_TEAM_READER, teamReportRefusal } = require('../lib/teamReportReaders');

const staff = (role, permissions, extra = {}) => ({ isSuperAdmin: false, staffRecord: { role, permissions_json: JSON.stringify(permissions), ...extra } });

test('the admin screens hold the very lists the server answers', () => {
  const access = read('admin/lib/teamReportAccess.ts');
  for (const [team, permissions] of Object.entries(TEAM_READERS)) {
    const line = new RegExp(`${team}:\\s*\\[([^\\]]*)\\]`).exec(access);
    assert.ok(line, team);
    assert.deepEqual(line[1].split(',').map(item => item.trim().replace(/'/g, '')).filter(Boolean), permissions, team);
  }
  assert.deepEqual([...ANY_TEAM_READER].sort(), [...new Set(Object.values(TEAM_READERS).flat())].sort());
});

test('Tagamoa is read by whoever reads Dokki; the super admin reads both; a Dokki-bound account not Tagamoa', () => {
  assert.equal(teamReportRefusal({ isSuperAdmin: true, staffRecord: { role: 'admin' } }, 'tagamoa'), null);
  assert.equal(teamReportRefusal({ isSuperAdmin: true, staffRecord: { role: 'admin' } }, 'daqqi'), null);
  assert.equal(teamReportRefusal({ isSuperAdmin: true }, 'nope'), 'unknown');
  const hr = staff('moderator', ['view_perf_daqqi']);
  assert.deepEqual([teamReportRefusal(hr, 'daqqi'), teamReportRefusal(hr, 'tagamoa')], [null, null]);
  assert.equal(teamReportRefusal(staff('accountant', ['view_financial']), 'tagamoa'), 'permission');
  const dokkiOnly = staff('moderator', ['view_perf_daqqi'], { data_scope: 'branch:DAQQI' });
  assert.equal(teamReportRefusal(dokkiOnly, 'daqqi'), null);
  assert.equal(teamReportRefusal(dokkiOnly, 'tagamoa'), 'branch');
});

test('both routes ask the one rule, and the team hub has a Tagamoa page', () => {
  assert.match(read('api/routes/misc/teamHub.js'), /teamReportRefusal/);
  assert.match(read('api/routes/management-reports.js'), /teamReportRefusal\(req, req\.params\.team\)/);
  const hubs = read('api/lib/teamHub.js');
  assert.match(hubs, /tagamoa: \{ title: 'فريق وتقارير التجمع', build: options => branchHub\(\{ \.\.\.options, branch: 'TAGAMOA' \}\) \}/);
  for (const screen of ['admin/pages/dashboard/tabs/daqqi/DokkiTeamAndReportsTab.tsx', 'admin/pages/dashboard/tabs/reports/TeamReportPanel.tsx', 'admin/pages/dashboard/tabs/reports/CxReportPage.tsx', 'admin/pages/dashboard/tabs/OnlineTeamTab.tsx']) {
    assert.match(read(screen), /lib\/teamReportAccess/, screen);
  }
  assert.doesNotMatch(read('admin/pages/dashboard/tabs/daqqi/DokkiTeamAndReportsTab.tsx'), /branch\.filter === 'daqqi' &&/);
});

const access = renderAdmin('admin/lib/teamReportAccess.ts');
test('readsTeamReport answers from the permissions the account holds', { skip: !access && 'admin dependencies are not installed' }, () => {
  const { readsTeamReport } = access.module;
  const holds = list => permission => list.includes(permission);
  assert.equal(readsTeamReport('tagamoa', holds(['view_perf_daqqi'])), true);
  assert.equal(readsTeamReport('daqqi', holds(['manage_sales_team'])), true);
  assert.equal(readsTeamReport('tagamoa', holds(['view_perf_cx'])), false);
});

const rotation = renderAdmin('admin/pages/dashboard/tabs/daqqi/team-reports/DokkiRotationAndCertificates.tsx', { automaticJsx: true });
test('«شهادات المعهد للدقي» is offered only where the page passes its link (Dokki)', { skip: !rotation && 'admin dependencies are not installed' }, () => {
  const report = { rotation: { clients: 1, rotated: 0, ratePercent: 0 }, certificates: { count: 0, amount: 0 } };
  const draw = props => rotation.markup(rotation.React.createElement(rotation.module.DokkiRotationAndCertificates, { report, ...props }));
  assert.match(draw({ onOpenCertificates() {} }), /شهادات المعهد للدقي/);
  assert.doesNotMatch(draw({}), /شهادات المعهد للدقي/);
  assert.match(read('admin/pages/dashboard/tabs/daqqi/DokkiTeamAndReportsTab.tsx'), /onOpenCertificates=\{branch\.key === 'DAQQI' \?/);
});

test('the trainers list of a branch page: Dokki all trainers, another branch only those teaching its rounds, never test or stopped accounts', () => {
  const tab = read('admin/pages/dashboard/tabs/DaqqiTeamTab.tsx');
  assert.match(tab, /physicalBranch\.key === 'DAQQI' \|\| teachingHere\.has/);
  assert.match(tab, /\(s\.role === 'instructor' \|\| s\.role === 'trainer'\) && isWorkingStaff\(s\)/);
});
