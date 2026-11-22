'use strict';

// 22 Nov 2026, the owner: the Dokki and Tagamoa managers hold no accounts. In the admin: their saved grid cannot bring view_financial back, the accounts screens are out of
// their gate and menu, «حسابات الفرع» (daqqi_accounting) opens on branch_books, and the accountant and admin open what they opened.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const server = require('../constants/permissions');
const { ROOT } = require('./support/repo');

function bundle() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const entry = `export { canOpenTab, can, viewerOf } from ${JSON.stringify(path.join(ROOT, 'admin/lib/access'))};`;
  const out = esbuild.buildSync({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' }, bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' }, jsx: 'automatic',
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const lib = bundle();
const skip = lib ? false : 'admin dependencies (esbuild) not installed';
const viewer = (role, granted = null) => lib.viewerOf({
  isAdmin: false, role, serverPermissions: granted || server.resolvePermissions({ role, permissions_json: null }), canDelete: false,
});

test('the branch managers open their books, not the accounts, the reports or the recurring expenses', { skip }, () => {
  for (const role of ['daqqi_manager', 'tagamoa_manager']) {
    for (const granted of [null, ['view_financial', 'confirm_transfers', 'manage_financial', 'manage_daqqi']]) {
      const who = viewer(role, granted);
      for (const tab of ['financial', 'financial_reports', 'recurring_expenses', 'subscriptions']) assert.equal(lib.canOpenTab(who, tab), false, `${role} ${tab}`);
      assert.equal(lib.can(who, 'view_financial'), false);
      assert.equal(lib.can(who, 'confirm_transfers'), false);
      assert.equal(lib.can(who, 'branch_books'), true);
    }
    assert.equal(lib.canOpenTab(viewer(role), 'daqqi_accounting'), true, `${role} opens «حسابات الفرع»`);
    assert.equal(lib.canOpenTab(viewer(role), 'daqqi_schedule'), true, `${role} keeps the desk`);
  }
});

test('the accountant and the admin keep the accounts', { skip }, () => {
  const accountant = viewer('accountant');
  for (const tab of ['financial', 'daqqi_accounting', 'recurring_expenses']) assert.equal(lib.canOpenTab(accountant, tab), true, `accountant ${tab}`);
  assert.equal(lib.can(accountant, 'branch_books'), false);
  const admin = lib.viewerOf({ isAdmin: true, role: 'admin', serverPermissions: '*', canDelete: true });
  assert.equal(lib.canOpenTab(admin, 'financial'), true);
});
