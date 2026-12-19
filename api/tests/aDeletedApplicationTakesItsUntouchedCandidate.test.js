'use strict';
/**
 * Deleting a job application (17 Dec 2026 live test): its candidate, made the moment the application arrived (job_applicants, stage
 * «applied»), was kept, turned into source=manual, on no screen and with no delete. Now:
 *  - a candidate still at «applied» goes with its application; one at interview, offer or later stays, unlinked;
 *  - the interviews screen lists the ones left from before («لسه متقدّم — من غير طلب») and may delete them, website ones included;
 *  - tools/unheld-job-applicants.cjs reports them and deletes only ids it is given.
 * Run against a scripted database, as recruitmentRoutesRunAgainstAScriptedDatabase.test.js does.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-recruitment-secret-0123456789-abcdefghijklmnop';

const db = {
  calls: [],
  script: [],
  async query(sql, params = []) {
    const flat = String(sql).replace(/\s+/g, ' ').trim();
    db.calls.push({ sql: flat, params });
    for (const [pattern, answer] of db.script) if (pattern.test(flat)) return typeof answer === 'function' ? answer(params, flat) : answer;
    return /^\(?\s*SELECT/i.test(flat) ? [[]] : [{ affectedRows: 1 }];
  },
  reset(script = []) { db.calls = []; db.script = script; },
};
const conn = {
  query: (...args) => db.query(...args), execute: (...args) => db.query(...args),
  async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
};
const file = require.resolve('../lib/db');
require.cache[file] = { id: file, filename: file, loaded: true, exports: {
  pool: { query: (...args) => db.query(...args), execute: (...args) => db.query(...args), getConnection: async () => conn },
  cached: async (_key, _ttl, fn) => fn(), cacheInvalidate() {},
  dbQuery: (...args) => db.query(...args), dbExecute: (...args) => db.query(...args),
  getStaffIdByEmail: async () => null, requireDb: (_req, _res, next) => next(), isDbDown: () => false,
} };

const { removeOrUnlinkApplicant, UNHELD_APPLIED_SQL } = require('../lib/recruitmentLink');
const operations = require('../routes/admin-operations');
const recruiting = require('../routes/hr/recruiting');

const handlerOf = (router, method, route) => {
  const layer = router.stack.find(item => item.route && item.route.path === route && item.route.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${route} is registered`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
};
async function call(handler, params = {}) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  const req = { query: {}, params, body: {}, headers: {}, tenantId: 'tenant-default', user: { isAdmin: true, uid: 'u-1' }, staffRecord: { id: 'st-hr' }, get: () => undefined };
  await handler(req, res);
  return res;
}
const index = pattern => db.calls.findIndex(c => pattern.test(c.sql));

test('the rule: «applied», not hired, and no application holds it', () => {
  assert.match(UNHELD_APPLIED_SQL, /a\.stage='applied'/);
  assert.match(UNHELD_APPLIED_SQL, /a\.hired_staff_id IS NULL/);
  assert.match(UNHELD_APPLIED_SQL, /NOT EXISTS \(SELECT 1 FROM join_us_applications j WHERE j\.tenant_id=a\.tenant_id AND j\.converted_applicant_id=a\.id\)/);
});

test('deleting an application whose candidate is still at «applied» deletes the candidate, after the application', async () => {
  db.reset([[/FROM join_us_applications WHERE id=\? AND tenant_id=\? LIMIT 1 FOR UPDATE/, [[{ id: 'ju-1', converted_applicant_id: 'app-1' }]]]]);
  const res = await call(handlerOf(operations, 'delete', '/api/admin/join-us/:id'), { id: 'ju-1' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, applicantRemoved: true });
  const app = index(/^DELETE FROM join_us_applications/);
  const candidate = index(/^DELETE a FROM job_applicants a WHERE a\.id=\? AND a\.tenant_id=\? AND a\.stage='applied'/);
  assert.ok(app >= 0 && candidate > app, 'the application goes first (the link is a foreign key), then its candidate');
  assert.deepEqual(db.calls[candidate].params, ['app-1', 'tenant-default']);
  assert.equal(index(/SET source='manual'/), -1, 'nothing is turned into a hand-added candidate');
});

test('a candidate at interview or later is kept, unlinked, as before', async () => {
  db.reset([
    [/FROM join_us_applications WHERE id=\? AND tenant_id=\? LIMIT 1 FOR UPDATE/, [[{ id: 'ju-2', converted_applicant_id: 'app-2' }]]],
    [/^DELETE a FROM job_applicants/, [{ affectedRows: 0 }]],
  ]);
  const res = await call(handlerOf(operations, 'delete', '/api/admin/join-us/:id'), { id: 'ju-2' });
  assert.deepEqual(res.body, { ok: true, applicantRemoved: false });
  const kept = db.calls[index(/^UPDATE job_applicants SET source='manual'/)];
  assert.deepEqual(kept.params, ['st-hr', 'app-2', 'tenant-default']);
});

test('removeOrUnlinkApplicant does nothing without a candidate', async () => {
  db.reset();
  assert.equal(await removeOrUnlinkApplicant(conn, { tenantId: 't', applicantId: null }), false);
  assert.equal(db.calls.length, 0);
});

test('the interviews screen lists the candidates left from before, and may delete them, website ones included', async () => {
  db.reset([[/FROM job_applicants a LEFT JOIN job_postings p/, [[{ id: 'ghost-1', name: 'تجربة', applicant_type: 'EMPLOYEE' }]]]]);
  const list = await call(handlerOf(recruiting, 'get', '/api/admin/hr/applicants/unheld'));
  assert.deepEqual(list.body.map(row => row.id), ['ghost-1']);
  assert.ok(db.calls[0].sql.includes("a.stage='applied'"), 'the same rule');
  assert.deepEqual(db.calls[0].params, ['tenant-default']);

  db.reset();
  await call(handlerOf(recruiting, 'delete', '/api/admin/hr/applicants/:appId'), { appId: 'ghost-1' });
  assert.match(db.calls[0].sql, /a\.source<>'website' OR \(a\.stage='applied'/);
  assert.deepEqual(db.calls[0].params, ['ghost-1', 'tenant-default']);
});

test('the repair tool only reports by default and deletes only the ids it is given, after a backup', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'unheld-job-applicants.cjs'), 'utf8');
  assert.match(source, /if \(writing && !ids\.length\) throw new Error\('--apply needs --id=\.\.\.'\)/);
  assert.ok(source.indexOf('writeFileSync') < source.indexOf('DELETE a FROM job_applicants'), 'the backup is written before any delete');
  assert.match(source, /UNHELD_APPLIED_SQL/);
});

test('the admin delete takes the card off at once and the interviews tab shows the section', () => {
  const root = path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs');
  const interviews = fs.readFileSync(path.join(root, 'InterviewsTab.tsx'), 'utf8');
  assert.match(interviews, /<UnheldApplicants group=\{group\} version=\{version\} canRemove=\{canRemoveApplicant\}/);
  // The deleted card leaves the board at once, not at the next reload.
  const tab = fs.readFileSync(path.join(root, 'JoinUsAdminTab.tsx'), 'utf8');
  assert.match(tab, /await deleteJoinUsApplication\(app\.id\);\s*setRemoved\(current => new Set\(current\)\.add\(app\.id\)\)/);
  assert.match(tab, /<ApplicationsBoard [^>]*removed=\{removed\}/);
  const board = fs.readFileSync(path.join(root, 'join-us', 'ApplicationsBoard.tsx'), 'utf8');
  assert.match(board, /rows\.filter\(app => !removed\.has\(app\.id\)\)/);
  assert.match(board, /\{shown\.map\(app => \(/);
});
