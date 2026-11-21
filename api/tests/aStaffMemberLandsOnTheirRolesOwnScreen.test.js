'use strict';
/**
 * 21 Nov 2026: from 19 Nov the Dokki manager (and every other staff role) could not get past the sign-in — the effect in the dashboard model that opens
 * the first screen of the menu for «/dashboard» ran for staff too, raced the role's own landing (hooks/useStaffRoleRedirects.ts) and opened another
 * screen (the log, the AI helper, the task board). Proven in a browser on the lab for ten roles; here the two halves are pinned: the roles' landing
 * is what the hook picks, and the first-menu-screen effect is the administrators' alone.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let landing = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'hooks', 'useStaffRoleRedirects.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', external: ['react'],
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, id => (id === 'react' ? { useEffect: run => run() } : require(id)));
  landing = module_.exports.useStaffRoleRedirects;
} catch { /* no esbuild here: skipped */ }
const skip = !landing && 'esbuild is not installed';

const landsOn = (role, isAdmin = false, urlTab) => {
  let tab = null;
  landing({ isAdmin, currentStaff: { id: 's1', role }, urlTab, setActiveTabState: next => { tab = next; } });
  return tab;
};

test('each staff role opens its own screen when the address names none', { skip }, () => {
  assert.equal(landsOn('daqqi_manager'), 'daqqi_schedule');
  assert.equal(landsOn('reception_daqqi'), 'daqqi_schedule');
  assert.equal(landsOn('online_manager'), 'online_clients');
  assert.equal(landsOn('sales_collection_manager'), 'leads');
  for (const role of ['sales', 'collection', 'support', 'accountant', 'hr', 'manager']) assert.equal(landsOn(role), 'staff_home', role);
});

test('an administrator, or an address that names a screen, is left where it is', { skip }, () => {
  assert.equal(landsOn('daqqi_manager', true), null);
  assert.equal(landsOn('daqqi_manager', false, 'financial'), null);
});

test('the menu effect that opens the first screen for /dashboard is the administrators alone', () => {
  const source = read('admin/pages/dashboard/shell/useDashboardModel.tsx');
  const effect = source.slice(source.indexOf('const firstMenuTab'), source.indexOf('const [searchParams]'));
  assert.match(effect, /if \(!isAdmin \|\| urlTab \|\| onProfilePage \|\| !firstMenuTab/);
  assert.match(effect, /\[isAdmin, firstMenuTab, urlTab\]/);
});
