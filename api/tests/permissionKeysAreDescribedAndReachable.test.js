'use strict';
/**
 * 23 Nov 2026, the owner: «محتاج تفاصيل أكتر لكل قسم في الصلاحيات، واتأكد إن كل واحدة شغالة وبتتطبق صح على الحسابات». The permission screen explains every box, and every
 * box is checked against the real mapping, not against a list written beside it:
 *   - each key has a label, a written note (what it allows, what it does not include) and a place in the grids that hand it out;
 *   - the screens a box opens and the server operations behind it are READ from TAB_PERMISSION_MAP and the routes' own guards: the generated file must be what
 *     tools/gen-permission-routes.mjs writes now, so the text cannot go stale;
 *   - an account holding ONLY one key is offered exactly the menu entries that key maps to (the role-forced boxes included), every menu entry can be reached
 *     from some key, and a key that opens nothing and is read nowhere is reported;
 *   - the boxes a job decides (admin, branch managers, customer service, the lecturer jobs) are the server's own answers.
 * Run: npm run test:unit
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const server = require('../constants/permissions');
const { ROOT } = require('./support/repo');

function bundle() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const at = rel => JSON.stringify(path.join(ROOT, rel));
  const entry = [
    `export { canOpenTab, viewerOf, visibleMenu } from ${at('admin/lib/access')};`,
    `export { DASHBOARD_MENU_GROUPS, TOP_LEVEL_MENU_ITEMS, TOP_LEVEL_MENU_ROLE } from ${at('admin/pages/dashboard/navigation')};`,
    `export { placeTopLevel } from ${at('admin/pages/dashboard/shell/dashboardRules')};`,
    `export { TAB_PERMISSION_MAP } from ${at('admin/pages/dashboard/tabPermissionMap')};`,
    `export { PERMISSION_NOTES } from ${at('admin/constants/permissionNotes')};`,
    `export { describePermission } from ${at('admin/constants/permissionDetails')};`,
    `export { FORCED_BY_ROLE, forcedState, applyForcing } from ${at('admin/constants/permissionForcing')};`,
    `export { PERMISSION_CATEGORIES, PERMISSION_LABELS as MASTER_LABELS, PERMISSIONS as ADMIN_PERMISSIONS } from ${at('admin/constants/permissions')};`,
    `export { PERM_CATEGORIES, PERMISSION_LABELS as PROFILE_LABELS } from ${at('admin/pages/staff-profile/staffProfileConstants')};`,
    `export { PERMISSION_LABELS as DASHBOARD_LABELS } from ${at('admin/pages/dashboard/permissionLabels')};`,
  ].join('\n');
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
const KEYS = Object.values(server.PERMISSIONS);

test('every key has a label in all three label tables, a written note, and a place in both grids', { skip }, () => {
  const inProfileGrid = new Set(lib.PERM_CATEGORIES.flatMap(category => category.perms));
  const inMasterGrid = new Set(lib.PERMISSION_CATEGORIES.flatMap(category => category.perms));
  for (const key of KEYS) {
    for (const [name, table] of [['master', lib.MASTER_LABELS], ['profile', lib.PROFILE_LABELS], ['dashboard', lib.DASHBOARD_LABELS]]) {
      assert.ok(table[key], `${key} has no label in the ${name} table`);
    }
    const note = lib.PERMISSION_NOTES[key];
    assert.ok(note && note.does && /[؀-ۿ]/.test(note.does), `${key} has no written note saying what it allows`);
    assert.ok(!note.doesNot || /[؀-ۿ]/.test(note.doesNot), `${key}: what it does not include is not in Arabic`);
    assert.ok(inProfileGrid.has(key), `${key} is not in the staff profile's permission grid, so nobody can tick it there`);
    assert.ok(inMasterGrid.has(key), `${key} is not in the onboarding grid`);
  }
  for (const key of Object.keys(lib.PERMISSION_NOTES)) assert.ok(KEYS.includes(key), `${key} has a note but is not a permission`);
});

test('the server-operation counts shown on the permission screen are what the routes\' own guards say now', async () => {
  const tool = await import(pathToFileURL(path.join(ROOT, 'tools', 'gen-permission-routes.mjs')).href);
  const committed = fs.readFileSync(tool.GENERATED_PATH, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(committed, tool.generatedText(), 'admin/constants/permissionRoutes.generated.ts is stale: run node tools/gen-permission-routes.mjs');
});

test('a screen is reached from a box, a box opens something or is read somewhere, and nothing maps to a key that does not exist', { skip }, () => {
  const entries = [...lib.TOP_LEVEL_MENU_ITEMS, ...lib.DASHBOARD_MENU_GROUPS.flatMap(group => group.items)];
  const reachable = entry => {
    const gate = lib.TAB_PERMISSION_MAP[entry.key];
    if (gate === null) return true;
    return (Array.isArray(gate) ? gate : [gate]).some(key => KEYS.includes(key));
  };
  assert.deepEqual(entries.filter(entry => !reachable(entry)).map(entry => entry.key), [], 'menu entries no key can open');
  for (const [tab, gate] of Object.entries(lib.TAB_PERMISSION_MAP)) {
    for (const key of (Array.isArray(gate) ? gate : [gate]).filter(Boolean)) assert.ok(KEYS.includes(key), `${tab} is gated on ${key}, which is not a permission`);
  }
  // A key with no screen and no counted route must still be read by name somewhere (an action gate, a hasPermission call), or it maps to nothing.
  const source = [];
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'tests'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full); else if (/\.(js|ts|tsx)$/.test(e.name) && !/constants[\\/](permissions|permissionNotes|permissionDetails|permissionRoutes\.generated|permissionForcing)|permissionLabels|staffProfileConstants|types\.ts$/.test(full)) source.push(fs.readFileSync(full, 'utf8'));
  } };
  for (const dir of ['api/routes', 'api/lib', 'api/middleware', 'admin/pages', 'admin/components', 'admin/hooks', 'admin/lib', 'admin/context']) walk(path.join(ROOT, dir));
  const text = source.join('\n');
  const nothing = KEYS.filter(key => {
    const detail = lib.describePermission(key);
    return !detail.screens.length && !detail.insideScreens && !detail.reads && !detail.writes && !text.includes(`'${key}'`);
  });
  assert.deepEqual(nothing, [], 'keys that open no screen, guard no route and are read nowhere: they do nothing');
});

test('an account holding only one box is offered exactly the menu entries that box maps to', { skip }, () => {
  const entries = [...lib.TOP_LEVEL_MENU_ITEMS, ...lib.DASHBOARD_MENU_GROUPS.flatMap(group => group.items)];
  for (const key of KEYS) {
    const viewer = lib.viewerOf({ isAdmin: false, role: key.startsWith('branch_') ? 'daqqi_manager' : 'other', serverPermissions: [key], canDelete: true, dataScope: 'all' });
    const offered = entries.filter(entry => lib.canOpenTab(viewer, entry.key)).map(entry => entry.key).sort();
    // A branch manager's two boxes are theirs together, whatever the grid says.
    const held = key.startsWith('branch_') ? ['branch_hr', 'branch_books'] : [key];
    const expected = entries.filter(entry => {
      if (held.length > 1 && entry.key.startsWith('tagamoa_')) return false;
      // The inbox has its own box since 26 Nov 2026; «واتسابي» is every employee's (29 Nov 2026).
      if (entry.key === 'team_inbox') return key === 'use_team_inbox';
      if (entry.key === 'whatsapp_web') return true;
      // The assistant and the activity log are the administration's whatever box is ticked (3 Dec 2026, admin/lib/access.ts ADMINISTRATION_TABS).
      if (entry.key === 'ask_ai' || entry.key === 'activity' || entry.key === 'admin_reports') return false;
      // The AI settings are the administration's jobs' (19 Dec 2026, ADMINISTRATION_GRID_KEYS): the box opens nothing for another job.
      if (key === 'manage_ai_settings') return lib.TAB_PERMISSION_MAP[entry.key] === null;
      const gate = lib.TAB_PERMISSION_MAP[entry.key];
      return gate === null || (Array.isArray(gate) ? gate : [gate]).some(wanted => held.includes(wanted));
    }).map(entry => entry.key).sort();
    assert.deepEqual(offered, expected, `${key}: the menu offered to an account holding only it`);
  }
});

test('the boxes a job decides are the server\'s own answers, and no other box is decided by the job', { skip }, () => {
  const roles = Object.keys(server.ROLE_PERMS).filter(role => !server.FULL_ACCESS_ROLES.includes(role));
  for (const role of roles) {
    for (const key of KEYS) {
      const forced = lib.forcedState(role, key);
      const empty = server.hasPermission({ role, permissions_json: '[]' }, key);
      const full = server.hasPermission({ role, permissions_json: JSON.stringify(KEYS) }, key);
      if (forced) {
        assert.equal(empty, forced.state === 'on', `${role} / ${key}: the screen says ${forced.state} for an emptied grid`);
        assert.equal(full, forced.state === 'on', `${role} / ${key}: the screen says ${forced.state} for a full grid`);
      } else {
        assert.equal(empty, false, `${role} / ${key}: the job opens it and the screen does not say so`);
        assert.equal(full, true, `${role} / ${key}: the job closes it and the screen does not say so`);
      }
    }
  }
  for (const key of KEYS) {
    assert.equal(server.hasPermission({ role: 'admin', permissions_json: '[]' }, key), true, `admin / ${key}`);
    assert.equal(lib.forcedState('admin', key).state, 'on');
  }
});

test('a manager holds everything until a grid is saved, then exactly the grid; the screen and the server agree', { skip }, () => {
  const entries = [...lib.TOP_LEVEL_MENU_ITEMS, ...lib.DASHBOARD_MENU_GROUPS.flatMap(group => group.items)];
  const grid = ['view_dashboard', 'view_leads', 'view_orders'];
  const viewer = lib.viewerOf({ isAdmin: true, role: 'manager', serverPermissions: grid, canDelete: true, dataScope: 'all' });
  const offered = entries.filter(entry => lib.canOpenTab(viewer, entry.key)).map(entry => entry.key);
  assert.ok(offered.includes('leads') && offered.includes('orders'));
  assert.ok(!offered.includes('financial') && !offered.includes('daqqi_schedule') && !offered.includes('marketing_hub'), 'a manager with a grid is not offered what the grid does not hold');
  const bare = lib.viewerOf({ isAdmin: true, role: 'manager', serverPermissions: '*', canDelete: true, dataScope: 'all' });
  assert.ok(entries.every(entry => lib.canOpenTab(bare, entry.key)));
  assert.equal(server.hasPermission({ role: 'manager', permissions_json: null }, 'view_settings'), true);
  assert.equal(server.hasPermission({ role: 'manager', permissions_json: JSON.stringify(grid) }, 'view_settings'), false);
  assert.equal(server.hasPermission({ role: 'manager', permissions_json: JSON.stringify(grid) }, 'view_leads'), true);
  assert.equal(server.hasPermission({ role: 'manager', permissions_json: '[]' }, 'view_leads'), false);
});

// 24 Nov 2026, the owner: «قاعدة العملاء» stands outside for Hazem (the manager job), stays inside «الأونلاين» for the administration, and among the employees
// customer service alone has it — the menu, a typed address and the client-db routes.
test('«قاعدة العملاء»: outside the groups for the manager job only, inside «الأونلاين» for the admin, among employees customer service only', { skip }, () => {
  assert.deepEqual(lib.TOP_LEVEL_MENU_ITEMS.map(item => item.key), ['client']);
  assert.equal(lib.TOP_LEVEL_MENU_ROLE, 'manager');
  assert.ok(lib.DASHBOARD_MENU_GROUPS.find(group => group.key === 'online').items.some(item => item.key === 'client'), 'back inside «الأونلاين»');
  assert.equal(lib.TAB_PERMISSION_MAP.client, 'view_client_db', 'its permission is kept');
  const place = (role, mayOpen = () => true) => lib.placeTopLevel(lib.DASHBOARD_MENU_GROUPS, lib.TOP_LEVEL_MENU_ITEMS, role, lib.TOP_LEVEL_MENU_ROLE, mayOpen);
  const inGroups = placed => placed.groups.some(group => group.items.some(item => item.key === 'client'));
  assert.deepEqual(place('manager').topLevel.map(item => item.key), ['client']);
  assert.equal(inGroups(place('manager')), false, 'the manager sees it once, outside');
  assert.deepEqual(place('admin').topLevel, []);
  assert.equal(inGroups(place('admin')), true, 'the admin keeps it inside its group');
  assert.deepEqual(place('manager', () => false).topLevel, [], 'a manager whose grid lacks it is not offered it');
  const allowed = ['admin', 'manager', 'support'];
  for (const role of Object.keys(server.ROLE_PERMS)) {
    const ticked = server.hasPermission({ role, permissions_json: JSON.stringify(['view_client_db']) }, 'view_client_db');
    assert.equal(ticked, allowed.includes(role), `${role}: a ticked «قاعدة العملاء»`);
    assert.equal(lib.forcedState(role, 'view_client_db')?.state === 'off', !allowed.includes(role), `${role}: the permission screen shows the lock`);
  }
  assert.equal(server.hasPermission({ role: 'support' }, 'view_client_db'), true, 'customer service has it by default');
});

// The list given on 23 Nov 2026 to the account «hazem» (a manager): no Dokki, no accounts section, no marketing, no content, no settings; in money only
// «الطلبات والمدفوعات»; everything else as a manager has it.
const HAZEM = ['view_dashboard', 'view_leads', 'manage_leads', 'delete_leads', 'export_leads', 'view_subscribers', 'manage_subscribers', 'delete_subscribers', 'export_subscribers',
  'manage_instructors', 'view_consultations', 'manage_consultations', 'view_staff', 'manage_staff', 'view_hr', 'manage_hr', 'view_perf_sales', 'view_perf_online', 'view_perf_cx',
  'view_orders', 'manage_orders', 'manage_payments', 'view_reports', 'view_activity', 'view_presence', 'manage_sales_team', 'manage_certificates', 'manage_lives', 'manage_inbox',
  'manage_notifications', 'bulk_whatsapp', 'view_join_us', 'manage_join_us', 'view_contacts', 'manage_contacts', 'view_client_db', 'ask_ai', 'view_management'];

test('the list given to a manager hides the five sections and keeps every other screen a manager has', { skip }, () => {
  const entries = [
    ...lib.TOP_LEVEL_MENU_ITEMS.map(item => ({ group: 'top', ...item })),
    ...lib.DASHBOARD_MENU_GROUPS.flatMap(group => group.items.map(item => ({ group: group.key, ...item }))),
  ];
  const viewer = list => lib.viewerOf({ isAdmin: true, role: 'manager', serverPermissions: list, canDelete: true, dataScope: 'all' });
  const offered = entries.filter(entry => lib.canOpenTab(viewer(server.resolvePermissions({ role: 'manager', permissions_json: JSON.stringify(HAZEM) })), entry.key));
  const shown = new Set(offered.map(entry => entry.group));
  const removed = ['daqqi', 'tagamoa', 'marketing', 'site_content', 'settings'];
  for (const gone of removed) assert.ok(!shown.has(gone), `${gone} is still offered`);
  assert.deepEqual(offered.filter(entry => entry.group === 'finance').map(entry => entry.key), ['orders'], 'in money only orders and payments');
  const kept = entries.filter(entry => ![...removed, 'finance'].includes(entry.group) && lib.canOpenTab(viewer('*'), entry.key)).map(entry => entry.key);
  const lost = kept.filter(key => !offered.some(entry => entry.key === key));
  // Only what hangs on a key of the removed sections: recurring subscriptions (accounts) and the Dokki ratings — and the inbox until its own box
  // is ticked for him (26 Nov 2026: tools/grant-team-inbox.cjs).
  assert.deepEqual(lost.sort(), ['ratings', 'subscriptions', 'team_inbox']);
  for (const key of HAZEM) assert.ok(KEYS.includes(key), `${key} is not a permission`);
});
