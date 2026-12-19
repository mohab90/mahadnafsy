'use strict';

// Live test, 17 Dec 2026: «QA-تحصيل-20261210» sat as a collection officer in the team table, the targets, the filters and «انقل إلى»; «Meta Reviewer
// TEST» and «Refund Smoke Collection» in lists too. No data is changed: the team queries and the staff pickers leave out stopped and test accounts
// (staff.is_test), and api/tools/test-accounts.cjs (dry run by default) knows the names so the owner can mark them.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');
const { TEST_NAME_PREFIXES } = require('../tools/test-accounts.cjs');

test('the team queries leave out test accounts', () => {
  assert.match(read('api/lib/teamReports.js'), /is_active=1 AND is_test=0 AND deleted_at IS NULL AND UPPER\(role\) IN/);
  assert.match(read('api/lib/teamDailyReport.js'), /is_active=1 AND is_test=0 AND deleted_at IS NULL AND UPPER\(role\)='SALES'/);
  const lists = read('api/routes/admin/stafflists.js');
  assert.match(lists, /st\.is_active=1 AND st\.is_test=0 AND st\.deleted_at IS NULL\n\s*-- «توزيع العملاء»/);
  assert.match(lists, /is_active=1 AND is_test=0 AND deleted_at IS NULL AND UPPER\(role\) IN \('COLLECTION', 'SALES_COLLECTION', 'SUPPORT'\)/);
});

const model = renderAdmin('admin/pages/dashboard/tabs/online-team/onlineTeamModel.ts');
const working = renderAdmin('admin/lib/workingStaff.ts');
test('the online team and the pickers keep working accounts only', { skip: (!model || !working) && 'admin dependencies are not installed' }, () => {
  const { isWorkingStaff } = working.module;
  assert.equal(isWorkingStaff({ status: 'active' }), true);
  assert.equal(isWorkingStaff({ status: 'active', isTest: true }), false);
  assert.equal(isWorkingStaff({ status: 'inactive' }), false);
  const staff = [
    { id: 'a', name: 'دعاء', role: 'collection', status: 'active' },
    { id: 'q', name: 'QA-تحصيل-20261210', role: 'collection', status: 'active', isTest: true },
  ];
  const team = model.module.teamOf(staff, 'collection', [{ id: 'q', name: 'QA-تحصيل-20261210' }, { id: 'b', name: 'مروة' }]);
  assert.deepEqual(team.map(member => member.id), ['a', 'b']);
  for (const file of ['admin/pages/unified-client/useUnifiedClientEditState.ts', 'admin/pages/dashboard/tabs/online-clients-sections/BulkActionBar.tsx',
    'admin/pages/dashboard/tabs/online-clients-sections/OldDataDistributionPanel.tsx', 'admin/pages/dashboard/tabs/online-clients-sections/OnlineImportModal.tsx',
    'admin/pages/dashboard/tabs/online-clients-sections/CollectionSettingsModal.tsx', 'admin/pages/dashboard/tabs/DaqqiTeamTab.tsx']) {
    assert.match(read(file), /isWorkingStaff\(/, file);
  }
});

test('the marking tool knows the accounts the live test found', () => {
  const marks = name => TEST_NAME_PREFIXES.some(prefix => name.startsWith(prefix));
  for (const name of ['QA-تحصيل-20261210', 'Meta Reviewer TEST', 'Refund Smoke Collection']) assert.ok(marks(name), name);
  assert.equal(marks('Refund team'), false);
});
