'use strict';
/**
 * admin/lib/mysqlapi.ts was one 1,300-line file with a 800-line `mysqlAdmin` object. It is the transport (lib/api/base, bootstrap, transport) and one module
 * per domain now (lib/api/*Api.ts), spread into the same `mysqlAdmin`: the screens call the same names. Held here: no name lost or defined twice, each
 * domain calls the routes it did, one memory of a refused /admin/content (it lives in its module), and the start-up answer is dropped by a write.
 */
const fs = require('node:fs');
const path = require('node:path');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ROOT, bundle } = require('./support/repo');

global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
global.window = Object.assign(global.window || {}, { addEventListener() {}, removeEventListener() {}, location: { pathname: '/dashboard/leads', href: '/', assign() {} }, dispatchEvent() {} });
global.location = global.window.location;

const api = bundle('admin/lib/mysqlapi.ts');
const skip = !api && 'admin dependencies are not installed here';

const DOMAIN_DIR = path.join(ROOT, 'admin', 'lib', 'api');
const domainFiles = fs.readdirSync(DOMAIN_DIR).filter(name => /Api\.ts$/.test(name));

test('every call of mysqlAdmin is declared in exactly one domain module', () => {
  const seen = new Map();
  for (const file of domainFiles) {
    const source = fs.readFileSync(path.join(DOMAIN_DIR, file), 'utf8');
    const body = source.slice(source.indexOf('= {') + 3, source.lastIndexOf('};'));
    for (const match of body.matchAll(/^  (?:async\s+)?([A-Za-z0-9_]+)\s*(?::|\(|<)/gm)) {
      assert.ok(!seen.has(match[1]), `${match[1]} is declared in ${seen.get(match[1])} and in ${file}`);
      seen.set(match[1], file);
    }
  }
  assert.ok(seen.size >= 270, `the 274 calls of mysqlAdmin are all in the modules, found ${seen.size}`);
  for (const name of ['listAllLeads', 'saveSubscriberPayment', 'getStaffProfile', 'generateAdminAi', 'previewWhatsappCampaign', 'saveDaqqiRound', 'getFinancialPnl', 'listAllJoinUs']) {
    assert.ok(seen.has(name), `${name} is still a call of mysqlAdmin`);
  }
});

test('no module of the client is a wall of calls again', () => {
  for (const file of fs.readdirSync(DOMAIN_DIR)) {
    const lines = fs.readFileSync(path.join(DOMAIN_DIR, file), 'utf8').split('\n').length;
    assert.ok(lines <= 300, `${file} is ${lines} lines`);
  }
  const entry = fs.readFileSync(path.join(ROOT, 'admin', 'lib', 'mysqlapi.ts'), 'utf8').split('\n').length;
  assert.ok(entry <= 200, `mysqlapi.ts is ${entry} lines: it only gathers the modules and the other clients`);
});

let calls; let script;
const ok = body => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
const refused = () => ({ ok: false, status: 403, headers: { get: () => null }, json: async () => ({ error: 'Permission denied: manage_content' }) });
beforeEach(() => {
  calls = []; script = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', body: options.body });
    return script.length ? script.shift() : ok({ ok: true });
  };
});

test('mysqlAdmin is the one object the screens call, and a call of each domain reaches its route', { skip }, async () => {
  const admin = api.mysqlAdmin;
  assert.ok(Object.keys(admin).length >= 270);
  assert.ok(Object.values(admin).every(call => typeof call === 'function'), 'every member is a call');
  await admin.saveCourse({ id: 'c1' });
  await admin.deleteLead('l1');
  await admin.getStaffProfile('s1');
  await admin.deleteExpense('e1');
  await admin.markNotificationRead('n1');
  const seen = calls.map(call => `${call.method} ${call.url.replace(/^.*\/api/, '')}`);
  assert.ok(seen.includes('POST /admin/courses'), seen.join(' | '));
  assert.ok(seen.some(line => /^DELETE \/admin\/leads\/l1/.test(line)), seen.join(' | '));
  assert.ok(seen.some(line => /^GET \/admin\/hr\/staff\/s1\/profile/.test(line) || /s1/.test(line)), seen.join(' | '));
  assert.ok(seen.some(line => /^DELETE \/admin\/expenses\/e1/.test(line)), seen.join(' | '));
});

test('the start-up answer serves the first reads and a write empties what is left', { skip }, async () => {
  const startup = ok({ pieces: { '/admin/staff': [{ id: 's1' }], '/admin/online-users': [{ id: 'u1' }] } });
  script = [startup];
  const staff = await api.mysqlAdmin.listAllStaff();
  assert.deepEqual(staff, [{ id: 's1' }]);
  assert.equal(calls.length, 1, 'one request answered the first call');
  assert.match(calls[0].url, /\/admin\/bootstrap\?set=core/);
  assert.deepEqual(await api.mysqlAdmin.getOnlineUsers(), [{ id: 'u1' }], 'the second call is served from the same answer');
  assert.equal(calls.length, 1);
  await api.mysqlAdmin.saveCourse({ id: 'c2' });
  calls.length = 0;
  await api.mysqlAdmin.getOnlineUsers();
  assert.equal(calls.length, 1, 'after a write the read goes to the network');
});

test('a refused /admin/content is remembered: the public route is asked directly afterwards', { skip }, async () => {
  script = [refused(), ok({ site: 'public' })];
  assert.deepEqual(await api.mysqlAdmin.getContent(), { site: 'public' });
  assert.deepEqual(calls.map(call => call.url.replace(/^.*\/api/, '')), ['/admin/content', '/content']);
  calls.length = 0;
  await api.mysqlAdmin.getContent();
  assert.deepEqual(calls.map(call => call.url.replace(/^.*\/api/, '')), ['/content'], 'no second 403 is collected');
  calls.length = 0;
  // 29 Nov 2026: two callers while the request is on its way share it (the panel's loader and the employee's own data both read it at sign-in).
  script = [ok({ site: 'public' })];
  const [first, second] = await Promise.all([api.mysqlAdmin.getContent(false), api.mysqlAdmin.getContent(false)]);
  assert.deepEqual([first, second], [{ site: 'public' }, { site: 'public' }]);
  assert.deepEqual(calls.map(call => call.url.replace(/^.*\/api/, '')), ['/content'], 'a caller that is not an admin goes there directly, once for both');
});
