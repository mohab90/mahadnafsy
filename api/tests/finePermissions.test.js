'use strict';
// The parts of the broad permissions (constants/finePermissions.js; 19 Dec 2026, the owner: «عاوز اخلي الصلاحيات عددها الضعف واقدر اتحكم اكتر وتبقي كل صلاحيه فعاله فعلا»).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { bundle, read, ROOT } = require('./support/repo');
const { PERMISSIONS, ROLE_PERMS, hasPermission } = require('../constants/permissions');
const { FINE_PERMISSIONS, PARENT_OF, PARTS_OF, expandGrid } = require('../constants/finePermissions');
const { assertGrantable } = require('../lib/permissionGrant');
const { policyRequiresStaff, accountRequiresMfa } = require('../lib/mfaPolicy');
const { contentKeyPermission, contentChangeRefusal } = require('../lib/contentKeys');

const KEYS = Object.values(PERMISSIONS);
const on = (list, role = 'other') => ({ role, permissions_json: JSON.stringify(list) });
const panel = bundle('admin/constants/finePermissions.ts');

test('there are more than twice the 66 permissions there were, and every part is enforced by a route of the server', async () => {
  assert.ok(KEYS.length >= 132, `${KEYS.length} permissions`);
  const { routeCountsByKey } = await import(pathToFileURL(path.join(ROOT, 'tools', 'permission-matrix-scan.mjs')).href);
  const counts = routeCountsByKey();
  assert.deepEqual(FINE_PERMISSIONS.filter(fine => !counts[fine.key]).map(fine => fine.key), [], 'a box no route asks for does nothing');
  for (const fine of FINE_PERMISSIONS) {
    assert.ok(!PARENT_OF[fine.parent], `${fine.parent} is itself a part`);
    assert.ok(KEYS.includes(fine.parent) && KEYS.includes(fine.needs), fine.key);
    assert.match(fine.label, /[؀-ۿ]/); assert.ok(fine.does.length > 15, fine.key);
  }
});

test('a list saved before the parts existed keeps everything it had; a denied part goes; a part can be given alone', () => {
  for (const [parent, parts] of Object.entries(PARTS_OF)) {
    for (const part of parts) {
      assert.equal(hasPermission(on([parent]), part), true, `${parent} brings ${part}`);
      assert.equal(hasPermission(on([parent, `no:${part}`]), part), false, `${part} taken off`);
      assert.equal(hasPermission(on([parent, `no:${part}`]), parent), true);
      assert.equal(hasPermission(on([part]), part), true);
      assert.equal(hasPermission(on([part]), parent), false, `${part} alone does not open ${parent}`);
    }
  }
  const list = expandGrid(['manage_hr', 'no:view_salaries']);
  assert.deepEqual(expandGrid(list), list, 'expanding twice changes nothing');
});

test('the permission screen saves what it shows, for every job and for any part taken off', () => {
  const { expandGrid: expand, gridToSave, toggleKey } = panel;
  const shownOf = stored => expand(stored).filter(key => !key.startsWith('no:')).sort();
  for (const perms of Object.values(ROLE_PERMS).filter(Array.isArray)) {
    assert.deepEqual(shownOf(gridToSave(shownOf(perms))), shownOf(perms));
    for (const key of shownOf(perms)) {
      const shown = toggleKey(shownOf(perms), key).sort();
      assert.deepEqual(shownOf(gridToSave(shown)), shown, `after pressing ${key}`);
      assert.equal(hasPermission(on(gridToSave(shown)), key), false, `${key} is off after pressing it`);
    }
  }
  // A job's quick preset carries the parts: without them the save denied every one.
  const profile = bundle('admin/pages/staff-profile/staffProfileConstants.ts');
  for (const [role, preset] of Object.entries(profile.ROLE_DEFAULT_PERMISSIONS)) {
    assert.deepEqual(gridToSave(profile.presetKeepingPersonal(preset, [])).filter(key => key.startsWith('no:')), [], role);
  }
  assert.deepEqual(toggleKey([], 'manage_payroll').sort(), ['manage_payroll', 'view_hr'], 'a part brings the key its screen opens with');
  for (const parent of Object.keys(PARTS_OF)) assert.deepEqual(panel.partsOf(parent), PARTS_OF[parent]);
});

test('a part is a permission to the rules about granting and the two-step sign-in', () => {
  const hr = { isSuperAdmin: false, staffRecord: on(['manage_staff', 'manage_hr', 'no:view_salaries'], 'hr') };
  assert.equal(assertGrantable(hr, { permissions: ['manage_payroll'] }).ok, true);
  assert.equal(assertGrantable(hr, { permissions: ['manage_hr', 'no:view_salaries'] }).ok, true);
  const over = assertGrantable(hr, { permissions: ['manage_hr'] });
  assert.equal(over.status, 403, 'the broad key hands out a part the giver lacks');
  assert.ok(over.body.error.includes('view_salaries'));
  assert.equal(assertGrantable({ isSuperAdmin: true }, { permissions: ['no:nothing'] }).status, 400);
  const policy = { enabled: true, required_roles: [], required_permissions: ['manage_financial'] };
  const boxes = on(['withdraw_from_boxes']);
  assert.equal(policyRequiresStaff(policy, boxes, ['withdraw_from_boxes']), true);
  assert.equal(accountRequiresMfa(policy, { staff: boxes }), true);
  assert.equal(accountRequiresMfa(policy, { staff: on(['view_leads']) }), false);
});

test('a branch\'s own HR and books are a branch manager\'s only, and the screen says so', () => {
  const { forcedState } = bundle('admin/constants/permissionForcing.ts');
  for (const key of ['branch_hr', 'branch_books']) {
    assert.equal(hasPermission(on([key], 'hr'), key), false, 'ticked for an HR officer it opened a tab the server then refused');
    assert.equal(forcedState('hr', key).state, 'off');
    assert.equal(hasPermission(on([], 'daqqi_manager'), key), true);
  }
  // The join applications stand with HR on the permission screen, where the owner looked for them.
  const { PERM_CATEGORIES } = bundle('admin/pages/staff-profile/staffProfileConstants.ts');
  const team = PERM_CATEGORIES.find(category => category.key === 'team').perms;
  assert.ok(team.includes('view_join_us') && team.includes('manage_join_us'));
  assert.ok(!PERM_CATEGORIES.find(category => category.key === 'comm').perms.includes('view_join_us'));
});

test('a box the server keeps for the administration is shut on the screen and the server, and the marketing manager\'s automation opens', () => {
  const { forcedState } = bundle('admin/constants/permissionForcing.ts');
  for (const key of ['correct_payments', 'manage_ai_settings', 'delete_leads', 'view_activity']) {
    assert.equal(hasPermission(on([key], 'accountant'), key), false, key);
    assert.equal(forcedState('accountant', key).state, 'off', key);
    assert.equal(hasPermission(on([key], 'manager'), key), true, key);
  }
  assert.equal(hasPermission(on([], 'manager'), 'manage_ai_settings'), false, 'a manager by the grid');
  assert.doesNotMatch(read('api/routes/automation.js'), /requireAdmin\b(?!OrStaff)/, 'the role held the box, saw the tab and was refused by every route of it');
});

test('a content page is saved by whoever holds it; money and the system\'s own keys are not content', () => {
  const marketer = { isSuperAdmin: false, staffRecord: on(['manage_content', 'no:edit_policies'], 'marketing_manager') };
  assert.equal(contentChangeRefusal(marketer, { 'home.hero.title': 'x', 'footer.phone': '1', 'seo.home.title': 'y' }), null);
  assert.equal(contentChangeRefusal(marketer, { 'privacy.title': 'x' }).required, 'edit_policies');
  for (const key of ['finance.payment_methods', 'finance.payment_instructions', 'rbac.roleOverrides', 'institute.branches', 'exchange.usd', 'transfers.numbers', 'consultation.price_egp', 'access.videos_on_deposit', 'anything']) {
    assert.equal(contentKeyPermission(key), null, key);
    assert.equal(contentChangeRefusal(marketer, { 'home.hero.title': 'x', [key]: 'x' }).code, 'ADMINISTRATION_ONLY', key);
  }
  assert.equal(contentKeyPermission('offer.price.EGP'), 'set_site_prices');
  assert.equal(contentKeyPermission('express.price.EGP'), 'set_site_prices');
  assert.equal(contentChangeRefusal({ isSuperAdmin: true, staffRecord: null }, { 'rbac.roleOverrides': '{}' }), null, 'the owner writes all of it');
  // Every field of a page's editor has an owner key, but the payment instructions: the accounts the institute is paid on.
  const fields = [...read('admin/pages/dashboard/contentFields.ts').matchAll(/key:\s*'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual([...new Set(fields.filter(key => !contentKeyPermission(key)))], ['finance.payment_instructions']);
});

test('the combined sales-and-collection job is in the lists a rep is in', () => {
  assert.match(read('admin/pages/dashboard/tabs/LeadsTab.tsx'), /isSalesJob\(s\.role\) &&\s+s\.status === 'active'/);
  assert.match(read('api/routes/staff.js'), /isSalesJob\(existingStaff\?\.role\) && !isSalesJob\(role\)/, 'a rep moved to the combined job keeps their leads');
});

test('a refusal names the permission in words', () => {
  const { arabicRefusal } = bundle('admin/lib/api/base.ts');
  assert.equal(arabicRefusal('Permission denied: manage_payroll'), 'مفيش عندك صلاحية «حساب مسير المرتبات» — كلّم الإدارة تفعّلها لحسابك');
  assert.match(arabicRefusal('Permission denied: one of view_expenses, branch_books'), /«مشاهدة المصروفات» أو «/);
});
