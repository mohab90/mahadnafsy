'use strict';
/**
 * 25 Nov 2026, the owner about Hazem (a MANAGER with a saved grid): «يسجّل ويتعامل مع فلوس العملاء، واي حاجه مفتوحه عنده تكون عنده كل الصلاحيات». A screen ticked for a
 * manager brings that screen's own actions — since 26 Nov 2026 («أيوه اديهله») the clients' and leads' delete and export too; bulk WhatsApp stays as ticked; other jobs
 * are untouched. The admin mirror holds the same map.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { hasPermission, SCREEN_ACTIONS, PERMISSIONS } = require('../constants/permissions');
const { grantedGrid } = require('../tools/manager-full-screen-rights.cjs');

const manager = grid => ({ role: 'MANAGER', permissions_json: JSON.stringify(grid) });

test('a manager who opens a screen can act on it: accounts, payments, clients, leads, courses, HR', () => {
  const hazem = manager(['view_dashboard', 'view_financial', 'view_orders', 'view_subscribers', 'view_leads', 'view_courses', 'view_hr']);
  for (const key of ['manage_financial', 'manage_payments', 'confirm_transfers', 'approve_refunds', 'manage_orders', 'manage_subscribers', 'manage_leads', 'manage_courses', 'manage_lectures', 'manage_hr']) {
    assert.equal(hasPermission(hazem, key), true, key);
  }
  for (const key of ['delete_subscribers', 'delete_leads', 'export_subscribers', 'export_leads']) assert.equal(hasPermission(hazem, key), true, key);
  for (const key of ['bulk_whatsapp', 'manage_settings', 'manage_staff']) assert.equal(hasPermission(hazem, key), false, key);
});

test('only the manager: an accountant\'s or a sales grid is read as ticked', () => {
  for (const role of ['ACCOUNTANT', 'SALES', 'SUPPORT']) {
    assert.equal(hasPermission({ role, permissions_json: JSON.stringify(['view_financial', 'view_leads']) }, 'manage_financial'), false, role);
    assert.equal(hasPermission({ role, permissions_json: JSON.stringify(['view_leads']) }, 'manage_leads'), false, role);
  }
});

test('every key in the map is a real permission, and the admin screens use the same map', () => {
  const known = new Set(Object.values(PERMISSIONS));
  for (const [screen, actions] of Object.entries(SCREEN_ACTIONS)) for (const key of [screen, ...actions]) assert.ok(known.has(key), key);
  const admin = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'constants', 'permissions.ts'), 'utf8');
  assert.deepEqual(require('./support/repo').bundle('admin/constants/permissions.ts').SCREEN_ACTIONS, SCREEN_ACTIONS, 'the panel reads the server\'s map (permissionModel.generated.ts)');
  assert.match(admin, /if \(String\(staff\.role\)\.toLowerCase\(\) === 'manager' && Array\.isArray\(perms\)\) perms = withScreenActions\(perms\);/);
});

test('the tool\'s grid: what he had, the clients\' money keys, and each ticked screen\'s actions — nothing taken away', () => {
  const after = grantedGrid(['view_dashboard', 'view_leads', 'manage_settings']);
  for (const key of ['view_dashboard', 'view_leads', 'manage_settings', 'manage_leads', 'view_orders', 'manage_orders', 'manage_payments', 'confirm_transfers']) assert.ok(after.includes(key), key);
  assert.equal(after.includes('delete_leads'), true, 'the leads screen brings its delete (26 Nov 2026)');
  assert.equal(after.includes('bulk_whatsapp'), false);
});
