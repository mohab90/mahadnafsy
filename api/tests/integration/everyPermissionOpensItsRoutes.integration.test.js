'use strict';
/**
 * 23 Nov 2026, the owner: «اتأكد إن كل صلاحية شغالة وبتتطبق صح على الحسابات». The matrix, generated from the routes' own guards (tools/permission-matrix-scan.mjs
 * routePermissionTable), against the real app over HTTP with real sessions:
 *   - an account holding ONLY one key is not refused by a single GET route that asks for that key (every other guard of the route allowing), and is refused,
 *     with that key named, by every route that asks for it when the key is the one missing from an account holding all the others;
 *   - the boxes a job decides (branch managers, customer service, the lecturer jobs, the admin role) open and close the same routes whatever the grid says.
 * A route that answers an account without the key is a hole; one that refuses an account with it is a menu entry the server will not serve. Real MariaDB.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { PERMISSIONS } = require('../../constants/permissions');

const { PARENT_OF } = require('../../constants/finePermissions');

const T = 'tenant-default';
const KEYS = Object.values(PERMISSIONS);
let pool; let app; let rows;
const sessions = {};

const urlOf = route => route.path.replace(/:[A-Za-z_]+/g, 'x-1');
const setGrid = (id, list) => pool.query('UPDATE staff SET permissions_json=? WHERE tenant_id=? AND id=?', [JSON.stringify(list), T, id]);
const call = (route, session) => app.call(route.verb, urlOf(route), { session, body: route.verb === 'GET' ? undefined : {} });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  const tool = await import(pathToFileURL(path.join(__dirname, '..', '..', '..', 'tools', 'permission-matrix-scan.mjs')).href);
  rows = tool.routePermissionTable().filter(row => !row.adminOnly);
  for (const id of ['only', 'allbut']) {
    sessions[id] = await signInStaff(pool, app, { tenantId: T, id: `st-pm-${id}`, role: 'OTHER', name: id, permissions: [], dataScope: 'all' });
  }
  for (const [id, role] of [['support', 'SUPPORT'], ['dokkimgr', 'DAQQI_MANAGER'], ['lecturer', 'INSTRUCTOR'], ['adminrole', 'ADMIN']]) {
    sessions[id] = await signInStaff(pool, app, { tenantId: T, id: `st-pm-${id}`, role, name: id, permissions: [] });
  }
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the table reads the routes (a floor, so a narrowed scan cannot pass for a closed matrix)', { skip }, () => {
  assert.ok(rows.length >= 700, `only ${rows.length} guarded routes read`);
  const covered = new Set(rows.flatMap(row => row.needs.flat()));
  assert.ok(covered.size >= 50, `only ${covered.size} keys appear in a route guard`);
});

test('an account holding only one key is not refused by the routes that ask for that key, and the key is missing from the refusals of the account holding all the others', { skip, timeout: 900000 }, async () => {
  const leaks = []; const refused = []; const jobRules = []; let allowedChecked = 0; let refusedChecked = 0;
  for (const key of KEYS) {
    // «قاعدة العملاء» is the administration's and customer service's only (24 Nov 2026): the job decides it, below, not this account's grid.
    if (key === 'view_client_db') continue;
    // «سجل النشاط» is the administration's only (3 Dec 2026): the job decides it, ticked or not (api/constants/permissions.js ADMINISTRATION_ONLY_KEYS).
    if (key === 'view_activity') continue;
    // A branch's own HR and books are a branch manager's only (19 Dec 2026): the job decides them, below.
    if (key === 'branch_hr' || key === 'branch_books') continue;
    const asks = rows.filter(row => row.needs.some(group => group.includes(key)));
    if (!asks.length) continue;
    await setGrid('st-pm-only', [key]);
    for (const route of asks.filter(row => row.verb === 'GET' && row.needs.every(group => group.includes(key)))) {
      const res = await call(route, sessions.only);
      allowedChecked += 1;
      if (res.status !== 403 && res.status !== 401) continue;
      const line = `${key}: ${route.verb} ${route.path} -> ${res.status} ${String(res.text).slice(0, 80)}`;
      // A refusal by the permission guard itself is a menu entry the server will not serve. One that comes from the handler is a rule of the job or of the branch the
      // route keeps beside the key (managers only, lecturers only, Dokki only): listed, not failed.
      if (/Permission denied|Staff record not found|one of /.test(String(res.text))) refused.push(line); else jobRules.push(line);
    }
    await setGrid('st-pm-allbut', [...KEYS.filter(other => other !== key), ...(PARENT_OF[key] ? [`no:${key}`] : [])]);
    for (const route of asks.filter(row => row.needs.some(group => group.length === 1 && group[0] === key))) {
      const res = await call(route, sessions.allbut);
      refusedChecked += 1;
      if (res.status !== 403) leaks.push(`${key}: ${route.verb} ${route.path} -> ${res.status} ${String(res.text).slice(0, 80)}`);
    }
  }
  console.log(`# routes asked with the one key: ${allowedChecked}; routes asked without it: ${refusedChecked}; routes that keep a rule of the job beside the key: ${jobRules.length}`);
  if (process.env.E1_LIST) console.log(jobRules.join('\n'));
  assert.deepEqual(leaks, [], 'routes that answered an account missing the key they ask for');
  assert.deepEqual(refused, [], 'routes that refused an account holding the key they ask for');
});

test('the boxes a job decides open and close the same routes whatever the grid says', { skip }, async () => {
  const first = key => rows.find(row => row.verb === 'GET' && row.needs.length === 1 && row.needs[0].length === 1 && row.needs[0][0] === key)
    || rows.find(row => row.verb === 'GET' && row.needs.every(group => group.includes(key))) || assert.fail(`no GET route asks for ${key}`);
  const open = async (who, key) => (await call(first(key), sessions[who])).status !== 403;
  // customer service confirms transfers by its job; a branch manager runs his branch's HR and books and is shut out of the institute's.
  assert.equal(await open('support', 'confirm_transfers'), true, 'support / confirm_transfers');
  // «قاعدة العملاء»: customer service holds it by its grid; any other job is refused it even ticked (api/constants/permissions.js CLIENT_DB_ROLES).
  await setGrid('st-pm-support', ['view_client_db']);
  assert.equal(await open('support', 'view_client_db'), true, 'support / view_client_db');
  await setGrid('st-pm-only', ['view_client_db']);
  assert.equal(await open('only', 'view_client_db'), false, 'other job / view_client_db, ticked');
  await setGrid('st-pm-dokkimgr', ['view_client_db']);
  assert.equal(await open('dokkimgr', 'view_client_db'), false, 'daqqi_manager / view_client_db, ticked');
  await setGrid('st-pm-dokkimgr', []);
  assert.equal(await open('dokkimgr', 'branch_hr'), true, 'daqqi_manager / branch_hr');
  assert.equal(await open('dokkimgr', 'view_hr'), false, 'daqqi_manager / view_hr');
  assert.equal(await open('dokkimgr', 'view_financial'), false, 'daqqi_manager / view_financial');
  // the lecturer's job closes the catalogue and the content to him, whatever his grid holds.
  await setGrid('st-pm-lecturer', KEYS);
  assert.equal(await open('lecturer', 'view_courses'), false, 'instructor / view_courses');
  assert.equal(await open('lecturer', 'manage_content'), false, 'instructor / manage_content');
  // the admin role opens everything, an emptied grid or not.
  assert.equal(await open('adminrole', 'view_financial'), true, 'admin / view_financial');
  assert.equal(await open('adminrole', 'manage_hr'), true, 'admin / manage_hr');
});
