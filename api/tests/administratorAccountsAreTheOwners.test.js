'use strict';
// Who may change an administrator's account (12 Dec 2026 QA report, items 11-13; lib/privilegedAccountGuard.js).
// The rule written in middleware/auth.js (holdsOwnerPowers): the owner's own file is the owner's alone; the other ADMIN and MANAGER
// accounts are changed only by someone holding the owner's powers (the owner, or an ADMIN-role account). A MANAGER passes as a super
// admin, so routes that checked only requireSuperAdmin let a manager reset the owner's password, disable it, delete an admin, or make
// himself an admin. Real routers and the real auth middleware; the database is a small in-memory stand-in.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-admin-guard-secret-0123456789-abcdefghijklmnop';
process.env.ADMIN_EMAILS = 'owner@inst.test';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const API = path.join(__dirname, '..');

const STAFF = {
  'staff-owner': { id: 'staff-owner', name: 'Owner', email: 'owner@inst.test', role: 'ADMIN' },
  'staff-walid': { id: 'staff-walid', name: 'Walid', email: 'walid@inst.test', role: 'ADMIN' },
  'staff-mgr': { id: 'staff-mgr', name: 'Hazem', email: 'hazem@inst.test', role: 'MANAGER' },
  'staff-mgr-b': { id: 'staff-mgr-b', name: 'Mona', email: 'mona@inst.test', role: 'MANAGER' },
  'staff-rep': { id: 'staff-rep', name: 'Rep', email: 'rep@inst.test', role: 'SALES' },
  'staff-hr': { id: 'staff-hr', name: 'Nour', email: 'nour@inst.test', role: 'HR' },
};
const USERS = { 'u-owner': 'owner@inst.test', 'u-walid': 'walid@inst.test', 'u-rep': 'rep@inst.test' };
const row = s => s && { ...s, tenant_id: 'tenant-default', branch_id: 'b', is_active: 1, deleted_at: null, permissions_json: null };

const log = [];
let CALLER = null;
function answer(sql, params = []) {
  const s = sql.replace(/\s+/g, ' ');
  log.push({ sql: s, params });
  if (/^\s*(UPDATE|INSERT|DELETE)/i.test(s)) return [{ affectedRows: 1, insertId: 0 }, undefined];
  if (/SELECT is_active,session_version,active_session_id/.test(s)) return [[{ is_active: 1, session_version: 1, active_session_id: 'sid-1', active_session_ip_hash: null, name: 'caller', email_unverified: 0 }], []];
  if (/FROM staff WHERE tenant_id = \? AND \(user_id = \?/.test(s)) return [[CALLER.staff ? { ...CALLER.staff, data_scope: null, tenant_id: 'tenant-default', user_id: CALLER.uid } : undefined].filter(Boolean), []];
  if (/SELECT email_unverified FROM users/.test(s)) return [[{ email_unverified: 0 }], []];
  if (/FROM users WHERE id=\?/.test(s)) return USERS[params[0]] ? [[{ id: params[0], email: USERS[params[0]], name: 'X', is_active: 1 }], []] : [[], []];
  if (/FROM staff WHERE id=\?/.test(s)) return [[row(STAFF[params[0]])].filter(Boolean), []];
  if (/FROM staff WHERE tenant_id=\? AND LOWER\(TRIM\(email\)\)=\?/.test(s)) return [[row(Object.values(STAFF).find(x => x.email === params[1]))].filter(Boolean), []];
  if (/COUNT\(\*\) AS n FROM staff/.test(s)) return [[{ n: 3 }], []];
  if (/AS clients/.test(s)) return [[{ clients: 0, leads: 0 }], []];
  return [[], []];
}
const fakeConn = { query: async (q, p) => answer(q, p), execute: async (q, p) => answer(q, p), beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };

let express;
try { express = require(path.join(API, 'node_modules/express')); } catch { /* dependencies not installed */ }
const skip = !express && 'api dependencies not installed';
let server, base, signAccessToken;
if (express) {
  const db = require(path.join(API, 'lib/db.js'));
  db.pool.query = async (q, p) => answer(q, p);
  db.pool.execute = async (q, p) => answer(q, p);
  db.pool.getConnection = async () => fakeConn;
  ({ signAccessToken } = require(path.join(API, 'lib/token.js')));
  const { wrapAsyncRouteHandlers } = require(path.join(API, 'lib/registerRoutes.js'));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = 'tenant-default'; next(); });
  for (const mod of ['routes/auth', 'routes/misc', 'routes/staff', 'routes/hr']) app.use(wrapAsyncRouteHandlers(require(path.join(API, mod))));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}`; });
  test.after(() => { server.close(); setTimeout(() => process.exit(0), 50); });
}

async function call(caller, method, url, body) {
  CALLER = caller;
  const token = signAccessToken({ uid: caller.uid, email: caller.email, tenantId: 'tenant-default', sessionVersion: 1, sessionId: 'sid-1', isStaff: true });
  log.length = 0;
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: `authToken=${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null), writes: log.filter(x => /^\s*(UPDATE|INSERT|DELETE)/i.test(x.sql)) };
}
const as = id => ({ uid: `u-${id}`, email: STAFF[`staff-${id}`].email, staff: { id: `staff-${id}`, role: STAFF[`staff-${id}`].role, permissions_json: null } });
const OWNER = { uid: 'u-owner', email: 'owner@inst.test', staff: null };
const MANAGER = as('mgr');
const ADMIN = as('walid');

const refused = (r, code) => {
  assert.equal(r.status, code === 'HR_SELF_ROLE' ? 409 : 403, JSON.stringify(r.body));
  assert.equal(r.body.code, code);
  assert.equal(r.writes.length, 0, 'nothing is written');
};

test('a manager cannot reset the owner\'s password, by email or through a staff account', { skip }, async () => {
  refused(await call(MANAGER, 'POST', '/api/admin/force-reset-password', { email: 'owner@inst.test' }), 'OWNER_FILE');
  refused(await call(MANAGER, 'POST', '/api/admin/force-reset-password', { email: 'walid@inst.test' }), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
  const r = await call(MANAGER, 'POST', '/api/admin/staff-account', { email: 'owner@inst.test', password: 'Attacker-Pass-123', name: 'x', role: 'OTHER' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'OWNER_FILE');
});

test('a manager cannot set an administrator\'s password, switch it off, delete it or bring it back', { skip }, async () => {
  refused(await call(MANAGER, 'POST', '/api/admin/staff/staff-walid/set-password', { password: 'Attacker-Pass-123' }), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
  refused(await call(MANAGER, 'POST', '/api/admin/staff/staff-owner/toggle-active'), 'OWNER_FILE');
  refused(await call(MANAGER, 'POST', '/api/admin/security/accounts/u-owner/toggle-active', { active: false }), 'OWNER_FILE');
  refused(await call(MANAGER, 'DELETE', '/api/admin/staff/staff-walid'), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
});

test('a manager cannot make himself an admin or move an administrator\'s sign-in email', { skip }, async () => {
  refused(await call(MANAGER, 'PUT', '/api/admin/hr/employees/staff-mgr', { role: 'ADMIN' }), 'HR_SELF_ROLE');
  refused(await call(MANAGER, 'PUT', '/api/admin/hr/employees/staff-walid', { email: 'attacker@evil.test' }), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
  refused(await call(MANAGER, 'PUT', '/api/admin/hr/employees/staff-rep', { role: 'MANAGER' }), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
  // Review, 17 Dec 2026: another manager's or an administrator's permissions and data scope are the owner's to change too.
  refused(await call(MANAGER, 'PUT', '/api/admin/hr/employees/staff-mgr-b', { permissions: ['view_clients'] }), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
  refused(await call(MANAGER, 'PUT', '/api/admin/hr/employees/staff-walid', { data_scope: 'own' }), 'OWNER_REQUIRED_FOR_PRIVILEGED_ACCOUNT');
});

test('an ADMIN-role account holds the owner\'s powers over the other accounts, but not over the owner\'s own file', { skip }, async () => {
  assert.equal((await call(ADMIN, 'POST', '/api/admin/staff/staff-mgr/set-password', { password: 'New-Pass-12345' })).status, 200);
  assert.equal((await call(ADMIN, 'PUT', '/api/admin/hr/employees/staff-rep', { role: 'MANAGER' })).status, 200);
  refused(await call(ADMIN, 'POST', '/api/admin/force-reset-password', { email: 'owner@inst.test' }), 'OWNER_FILE');
  refused(await call(ADMIN, 'PUT', '/api/admin/hr/employees/staff-owner', { email: 'attacker@evil.test' }), 'OWNER_FILE');
});

test('what a manager and the owner did before still works', { skip }, async () => {
  const reset = await call(MANAGER, 'POST', '/api/admin/force-reset-password', { email: 'rep@inst.test' });
  assert.equal(reset.status, 200, 'a sales rep\'s password is still the managers\' to reset');
  assert.ok(reset.body.temporaryPassword);
  assert.equal((await call(MANAGER, 'POST', '/api/admin/staff/staff-rep/set-password', { password: 'New-Pass-12345' })).status, 200);
  assert.equal((await call(MANAGER, 'PUT', '/api/admin/hr/employees/staff-walid', { phone: '01001234567' })).status, 200, 'an administrator\'s phone is not an access field');
  assert.equal((await call(OWNER, 'POST', '/api/admin/staff/staff-walid/set-password', { password: 'New-Pass-12345' })).status, 200);
  const grid = ['view_dashboard', 'view_leads', 'manage_leads'];
  const saved = await call(OWNER, 'PUT', '/api/admin/hr/employees/staff-rep', { name: 'Rep', permissions: grid });
  assert.equal(saved.status, 200);
  assert.ok(saved.writes.find(x => /UPDATE staff SET/.test(x.sql)).params.includes(JSON.stringify(grid)));
});
