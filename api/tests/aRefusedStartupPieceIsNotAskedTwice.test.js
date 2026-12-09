'use strict';
/**
 * Measured on 9 Dec 2026, 18 accounts (one per job) signed in to the real app: the panel opens with ONE request that runs the start-up routes on the server, and a piece the
 * account may not read came back null. The panel then asked that route of the network, and was refused a second time: 6 refusals for every sales rep that signed in, 8 for
 * collection, 9 for the accountant, 10-11 for a trainer or an employee with no job. The server now says which pieces its own routes refused (403), and the panel does not
 * ask those again for the rest of the session. A piece that is null because it failed is still asked.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { read } = require('./support/repo');

const ROOT = path.join(__dirname, '..', '..');
let lib = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'lib', 'api', 'transport.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
    define: { 'import.meta.env.VITE_API_URL': 'undefined', 'import.meta.env': '{}' },
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  lib = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !lib && 'esbuild is not installed';

test('a piece the server refused is not asked of the network, twice or ever; a piece that merely failed still is', { skip }, async () => {
  const calls = [];
  const store = {};
  global.localStorage = { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: key => { delete store[key]; } };
  global.location = { pathname: '/dashboard/leads' };
  global.window = { location: global.location, dispatchEvent() {} };
  global.fetch = async url => {
    calls.push(String(url));
    const json = body => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
    if (String(url).includes('/admin/bootstrap')) {
      return json({ pieces: { '/admin/courses?limit=500': null, '/admin/therapists': null, '/admin/staff': [{ id: 's1' }] }, refused: ['/admin/courses?limit=500'] });
    }
    return json(['from the network']);
  };

  await assert.rejects(lib.apiFetch('/admin/courses?limit=500', {}, true), error => error.status === 403 && error.code === 'BOOTSTRAP_REFUSED');
  await assert.rejects(lib.apiFetch('/admin/courses?limit=500', {}, true), error => error.status === 403, 'a second ask is refused too');
  assert.equal(calls.filter(url => url.includes('/admin/courses')).length, 0, 'the refused route was never asked of the network');

  assert.deepEqual(await lib.apiFetch('/admin/staff', {}, true), [{ id: 's1' }], 'a piece that was answered is served from the answer');
  assert.deepEqual(await lib.apiFetch('/admin/therapists', {}, true), ['from the network'], 'null without a refusal means it failed, so it is asked');
  assert.equal(calls.filter(url => url.includes('/admin/therapists')).length, 1);
  assert.equal(calls.filter(url => url.includes('/admin/bootstrap')).length, 1, 'one start-up request in all');
});

test('the server names the pieces its routes refused, and the start-up no longer asks the staff messages count', () => {
  const route = read('api/routes/admin-bootstrap.js');
  assert.match(route, /onRefused: \(\) => refused\.push\(key\)/);
  assert.match(route, /res\.json\(\{ pieces: Object\.fromEntries\(entries\), refused \}\)/);
  assert.ok(!route.includes('staff-messages/inbox'), 'the HR messages count belongs to the bell that shows only with view_hr, which asks it itself');
  assert.ok(!read('admin/lib/api/bootstrap.ts').includes("'/admin/hr/staff-messages/inbox?countOnly=1'"));
});

test('the Dokki rounds are asked by the permission their route asks for, not by the name of the role', () => {
  const file = read('admin/pages/dashboard/useStaffOwnData.ts');
  assert.match(file, /permissions\.includes\('manage_daqqi'\)/);
  assert.ok(!/isDaqqiRole/.test(file) && !file.includes("'reception_tagamoa'"), 'no list of role names is left');
  assert.match(read('api/routes/daqqi-rounds.js'), /router\.get\('\/api\/admin\/daqqi-rounds', requireAuth, requireAdminOrStaff, requirePermission\('manage_daqqi'\)/);
});
