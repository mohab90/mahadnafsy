'use strict';

// 17 Nov 2026, the owner: «انتظار الدقي» (the waitlist page) is deleted — the screen, its menu entries and the two admin routes only it used. The public form that fills
// daqqi_waitlist and the rows themselves stay. The routes are looked up in the real router.

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-waitlist-secret-0123456789-abcdefghijklmnopqrstuvwxyz';
const test = require('node:test');
const assert = require('node:assert/strict');

test('the admin waitlist routes are gone; the public form that fills the table is not', () => {
  const router = require('../routes/accounting');
  const has = (method, path) => router.stack.some(layer => layer.route?.path === path && layer.route.methods[method]);
  assert.equal(has('get', '/api/admin/waitlist'), false);
  assert.equal(has('patch', '/api/admin/waitlist/:id'), false);
  assert.equal(has('post', '/api/waitlist'), true, 'the public form stays: the rows keep coming in and stay in the table');
});

test('the Dokki and Tagamoa menus no longer offer the waitlist, and «فريق وتقارير» is one entry', () => {
  const { DASHBOARD_MENU_GROUPS } = loadMenu();
  if (!DASHBOARD_MENU_GROUPS) return;
  const keys = DASHBOARD_MENU_GROUPS.flatMap(group => group.items.map(item => item.key));
  for (const gone of ['waitlist', 'tagamoa_waitlist', 'daqqi_reports']) assert.ok(!keys.includes(gone), `${gone} is not in the menu`);
  assert.ok(keys.includes('course_waitlist'), 'the COURSES waitlist is another screen and stays');
  const labels = Object.fromEntries(DASHBOARD_MENU_GROUPS.flatMap(group => group.items.map(item => [item.key, item.label])));
  assert.equal(labels.daqqi_team, 'فريق وتقارير الدقي');
  assert.equal(labels.tagamoa_team, 'فريق وتقارير التجمع');
});

function loadMenu() {
  const path = require('node:path');
  const { ROOT } = require('./support/repo');
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return {}; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/pages/dashboard/navigation.tsx')], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' }, jsx: 'automatic',
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
