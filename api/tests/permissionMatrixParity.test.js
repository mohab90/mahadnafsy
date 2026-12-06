'use strict';

// The permission matrix exists twice: api/constants/permissions.js guards the
// routes, admin/constants/permissions.ts builds the menu. When they disagree the
// symptom is always the same and always confusing — a tab is in the sidebar and
// the server answers 403, or a screen the employee needs is invisible while the
// route would have allowed it.
//
// Every "الصفحة بتفتح والسيرفر بيرفض" report in this system has been a version
// of that. Nothing checks the two files against each other, so this does.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const api = require('../constants/permissions');
const { ROOT, bundle } = require('./support/repo');

// Since 6 Dec 2026 (A3) the panel's tables are generated from the server's file (tools/gen-permission-model.mjs → admin/constants/permissionModel.generated.ts);
// the panel's module is bundled and its exported tables compared here, and the generated copy must be current.
const loadAdmin = () => {
  const panel = bundle('admin/constants/permissions.ts');
  return { ROLE_PERMS: panel.ROLE_DEFAULT_PERMISSIONS, DATA_SCOPE: panel.ROLE_DATA_SCOPE, FULL_ACCESS_ROLES: panel.FULL_ACCESS_ROLES };
};

test('the panel\'s generated copy of the server\'s tables is current', async () => {
  const { pathToFileURL } = require('node:url');
  const tool = await import(pathToFileURL(path.join(ROOT, 'tools', 'gen-permission-model.mjs')).href);
  const committed = fs.readFileSync(tool.GENERATED_PATH, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(committed, tool.generatedText(), 'admin/constants/permissionModel.generated.ts is stale: run node tools/gen-permission-model.mjs');
});

const sorted = list => (list === '*' ? '*' : [...list].sort());

test('both matrices define the same roles', () => {
  const admin = loadAdmin();
  const apiRoles = Object.keys(api.ROLE_PERMS).sort();
  const adminRoles = Object.keys(admin.ROLE_PERMS).sort();
  assert.ok(apiRoles.length >= 10, `expected the full role list, saw ${apiRoles.length}`);
  assert.deepEqual(adminRoles, apiRoles, 'a role in one file and not the other');
});

test('every role grants exactly the same permissions on both sides', () => {
  const admin = loadAdmin();
  const drift = [];
  for (const role of Object.keys(api.ROLE_PERMS)) {
    const left = sorted(api.ROLE_PERMS[role]);
    const right = sorted(admin.ROLE_PERMS[role] || []);
    if (JSON.stringify(left) !== JSON.stringify(right)) {
      const onlyApi = left === '*' ? [] : left.filter(p => !right.includes(p));
      const onlyAdmin = right === '*' ? [] : right.filter(p => !left.includes(p));
      drift.push(`${role}: api-only=[${onlyApi}] admin-only=[${onlyAdmin}]`);
    }
  }
  assert.deepEqual(drift, [], 'the menu and the route guards disagree about who can do what');
});

test('the data scope table agrees too', () => {
  const admin = loadAdmin();
  // A permission with no matching scope is the other half of the same problem:
  // the tab opens, the route allows it, and every query returns nothing because
  // the role's scope is 'none'.
  const drift = [];
  for (const role of Object.keys(api.DATA_SCOPE)) {
    if (api.DATA_SCOPE[role] !== admin.DATA_SCOPE[role]) {
      drift.push(`${role}: api=${api.DATA_SCOPE[role]} admin=${admin.DATA_SCOPE[role]}`);
    }
  }
  assert.deepEqual(drift, []);
});

test('a sales rep can record a payment but not approve one', () => {
  // The grant that fixed "Permission denied: manage_payments" on booking.
  const sales = api.ROLE_PERMS.sales;
  assert.ok(sales.includes('manage_payments'), 'a rep cannot register the money they just closed');
  // The guard that makes it safe: without manage_financial the route stores the
  // payment as pending, and accounts approve it.
  assert.ok(!sales.includes('manage_financial'), 'a rep would be approving their own payments');
  assert.ok(!sales.includes('approve_refunds'));
});
