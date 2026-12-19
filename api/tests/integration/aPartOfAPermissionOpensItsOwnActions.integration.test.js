'use strict';
/**
 * 19 Dec 2026, the owner: «تبقي كل صلاحيه فعاله فعلا». Each part of a broad permission (constants/finePermissions.js) against the real app: an account holding only the
 * part is let into every action that asks for it, and one holding the broad key without the part is refused each of them, by name. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const skip = !(process.env.DB_USER && process.env.DB_NAME) && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { FINE_PERMISSIONS } = require('../../constants/finePermissions');

const T = 'tenant-default';
let pool; let app; let rows; const sessions = {};
const setGrid = (id, list) => pool.query('UPDATE staff SET permissions_json=? WHERE tenant_id=? AND id=?', [JSON.stringify(list), T, id]);
const call = (route, session, body) => app.call(route.verb, route.path.replace(/:[A-Za-z_]+/g, 'x-1'), { session, body: route.verb === 'GET' ? undefined : body || {} });

before(async () => {
  if (skip) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  const tool = await import(pathToFileURL(path.join(__dirname, '..', '..', '..', 'tools', 'permission-matrix-scan.mjs')).href);
  rows = tool.routePermissionTable().filter(row => !row.adminOnly);
  for (const id of ['part', 'without']) sessions[id] = await signInStaff(pool, app, { tenantId: T, id: `st-fp-${id}`, role: 'OTHER', name: id, permissions: [], dataScope: 'all' });
});
after(async () => { if (skip) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('every part opens its own actions alone, and taken off the broad key it closes them', { skip, timeout: 600000 }, async () => {
  const shut = []; const open = []; let asked = 0;
  for (const { key, parent } of FINE_PERMISSIONS) {
    const own = rows.filter(row => row.needs.some(group => group.includes(key)) && !/\/api\/admin\/content$/.test(row.path));
    await setGrid('st-fp-part', [key]);
    await setGrid('st-fp-without', [parent, `no:${key}`]);
    for (const route of own) {
      if (route.needs.every(group => group.includes(key))) {
        asked += 1;
        const res = await call(route, sessions.part);
        if (/Permission denied|"required"/.test(String(res.text))) shut.push(`${key}: ${route.verb} ${route.path} -> ${String(res.text).slice(0, 90)}`);
      }
      if (route.needs.some(group => group.length === 1 && group[0] === key)) {
        const res = await call(route, sessions.without);
        if (res.status !== 403) open.push(`${key}: ${route.verb} ${route.path} -> ${res.status}`);
      }
    }
  }
  assert.ok(asked > 250, `${asked} actions asked`);
  assert.deepEqual(shut, [], 'actions that refused an account holding their part');
  assert.deepEqual(open, [], 'actions that answered an account whose part was taken off');
});

test('the words of a page are saved by whoever holds the page, and nothing else of the document is', { skip }, async () => {
  await setGrid('st-fp-part', ['edit_home_page']);
  const patch = body => app.call('PATCH', '/api/admin/content', { session: sessions.part, body });
  assert.equal((await patch({ 'home.fp.title': 'أهلا' })).status, 200);
  const read = await app.call('GET', '/api/admin/content', { session: sessions.part });
  assert.equal(JSON.parse(read.text)['home.fp.title'], 'أهلا');
  assert.equal((await patch({ 'footer.phone': '1' })).status, 403);
  assert.equal((await patch({ 'home.fp.title': 'x', 'finance.payment_methods': '[]' })).status, 403);
});
