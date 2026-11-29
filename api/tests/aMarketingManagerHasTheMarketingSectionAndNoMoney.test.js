'use strict';

// «مسئول تسويق» (29 Nov 2026, the owner: very important): the marketing section — campaigns, the Meta and page audiences, the offers and coupons, the site's pages and blog,
// the marketing reports and the leads' sources and funnel — read-only on the leads, and nothing of money, accounts, payroll or HR.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROLES, ROLE_PERMS, DATA_SCOPE, hasPermission, resolvePermissions } = require('../constants/permissions');
const { ROOT, read } = require('./support/repo');

const marketing = { role: 'marketing_manager', permissions_json: null };

test('the role exists with the marketing permissions and none of the money ones', () => {
  assert.equal(ROLES.MARKETING_MANAGER, 'marketing_manager');
  for (const wanted of ['view_dashboard', 'view_leads', 'manage_channel_settings', 'manage_automation', 'manage_content', 'manage_discounts', 'view_reports']) {
    assert.ok(hasPermission(marketing, wanted), wanted);
  }
  for (const refused of [
    'manage_leads', 'delete_leads', 'export_leads', 'view_subscribers', 'view_financial', 'manage_financial', 'approve_refunds', 'confirm_transfers',
    'view_hr', 'manage_hr', 'view_staff', 'manage_staff', 'manage_settings', 'manage_security', 'view_orders', 'manage_orders', 'manage_payments', 'use_team_inbox',
  ]) assert.ok(!hasPermission(marketing, refused), `must not hold ${refused}`);
  assert.equal(DATA_SCOPE.marketing_manager, 'all', 'every lead, to read its source and its place in the funnel');
});

test('it records no booking, so the search-and-book button is not offered to it; every other account keeps it', () => {
  const shell = read('admin/pages/Dashboard.tsx').split('\n').map(line => line.trim()).join(' ');
  assert.ok(shell.includes("{(currentStaff?.role?.toLowerCase() !== 'marketing_manager' || hasPermission('manage_payments')) && <Suspense fallback={null}> <DashboardQuickBooking"));
});

test('it holds the permission each marketing screen asks for', () => {
  // The screens (admin/pages/dashboard/tabPermissionMap.ts): the marketing hub and campaigns on manage_channel_settings, the automation on manage_automation, the
  // pages and the blog on manage_content, the coupons on manage_discounts, the reports on view_reports, the leads (their social tab among them) on view_leads.
  const gates = read('admin/pages/dashboard/tabPermissionMap.ts').split(' ').filter(Boolean).join(' ');
  for (const [tab, permission] of [['campaigns', 'manage_channel_settings'], ['content_hub', 'manage_content'], ['discounts', 'manage_discounts'], ['analytics', 'view_reports'], ['leads', 'view_leads']]) {
    assert.ok(gates.includes(`${tab}: '${permission}'`), `${tab} asks for ${permission}`);
    assert.ok(hasPermission(marketing, permission), `${permission} is the role's`);
  }
  assert.ok(gates.includes("marketing_hub: ['manage_channel_settings', 'manage_automation']"));
});

test('every list of roles knows it: the server\'s, the permission screen\'s, the pickers, the labels, the department', () => {
  assert.deepEqual(resolvePermissions({ role: 'marketing_manager' }), ROLE_PERMS.marketing_manager);
  const screen = read('admin/constants/permissions.ts');
  assert.ok(screen.includes("MARKETING_MANAGER:        'marketing_manager'"));
  assert.ok(screen.includes("marketing_manager:        'مسئول تسويق'"), 'the label the permission screen shows');
  assert.ok(read('admin/types.ts').includes("'marketing_manager'"), 'the staff role type');
  const constants = read('admin/pages/staff-profile/staffProfileConstants.ts');
  assert.ok(constants.includes("{ value: 'marketing_manager', label: 'مسئول تسويق' }"), 'the role picker of the staff screens');
  assert.ok(constants.includes("role:'marketing_manager'"), 'the preset card');
  assert.ok(read('admin/pages/dashboard/tabs/hr-sections/StaffOnboardModal.tsx').includes("'marketing_manager'"), 'the hiring picker');
  assert.ok(read('api/routes/hr/recruiting.js').includes("'marketing_manager'"), 'the roles the server accepts for a hire');
  const { departmentOf } = require('../lib/staffDepartment');
  assert.equal(departmentOf({ role: 'marketing_manager' }), 'التسويق');
});

test('the screen\'s defaults equal the server\'s', () => {
  const screen = read('admin/constants/permissions.ts');
  const block = screen.slice(screen.indexOf('marketing_manager: ['), screen.indexOf('],', screen.indexOf('marketing_manager: [')));
  const listed = [...block.matchAll(/'([a-z_]+)'/g)].map(match => match[1]).sort();
  assert.deepEqual(listed, [...ROLE_PERMS.marketing_manager].sort());
  assert.ok(path.isAbsolute(ROOT));
});

test('the column that holds an employee\'s job knows every role of the code', () => {
  // 30 Nov 2026: the role was shipped without it and nobody could be given the job.
  const schema = read('api/schema.sql');
  const staff = schema.slice(schema.indexOf('CREATE TABLE `staff`'));
  const role = staff.slice(staff.indexOf('`role` enum('));
  const held = [...role.slice(0, role.indexOf(')')).matchAll(/'([A-Z_]+)'/g)].map(match => match[1].toLowerCase());
  assert.deepEqual(Object.values(ROLES).filter(name => !held.includes(name)), []);
});
