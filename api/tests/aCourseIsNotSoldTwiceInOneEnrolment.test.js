'use strict';
// /enroll (17 Dec 2026 live test): «العلاج السلوكي المعرفي» alone and the track «التشخيص الإكلينيكي والعلاج السلوكي المعرفي», which
// already includes it, could both be picked — 295$ + 460$ quoted, the course paid twice. The page no longer offers such a pair
// (shared/enrollmentOverlap.ts) and the server refuses it (lib/enrollmentOverlap.js, on POST /api/registrations).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { install, run } = require('./_routeHarness');

const ROOT = path.join(__dirname, '..', '..');
let esbuild = null;
try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { /* not installed */ }

const h = install();
require('../lib/clientContext').resolveClientContext = async () => ({ locationResolved: true, branch: 'ONLINE_EGYPT', countryCode: 'EG' });
require('../lib/lifecycle').trigger = async () => {};
require('../lib/metaCapi').trackLead = async () => {};
const limits = require('../middleware/rateLimits');
for (const [name, value] of Object.entries(limits)) if (typeof value === 'function' && /Limiter$/.test(name)) limits[name] = (_req, _res, next) => next();
const router = require('../routes/lead-capture-crm');
const { firstClash } = require('../lib/enrollmentOverlap');
after(() => setTimeout(() => process.exit(), 300).unref());

const TRACKS = new Map([['b-diag-cbt', ['c-diag', 'c-cbt']], ['b-cbt-plus', ['c-cbt', 'c-act']], ['b-other', ['c-x']]]);
test.beforeEach(() => {
  h.calls.length = 0;
  h.state.answer = (sql, params) => {
    if (/FROM bundle_courses WHERE tenant_id=\? AND bundle_id IN/.test(sql)) {
      return params.slice(1).flatMap(id => (TRACKS.get(id) || []).map(course => ({ bundle_id: id, course_id: course })));
    }
    if (/GET_LOCK/.test(sql)) return [{ acquired: 1 }];
    if (/SELECT next_value FROM client_code_counter/.test(sql)) return [{ next_value: 10043 }];
    return undefined;
  };
});
const enroll = selectedItems => run(router, 'POST', '/api/registrations', {
  as: 'anonymous', harness: h, body: { name: 'Hala', phone: '01012345678', branch: 'daqqi', selectedItems },
});

test('the rule: a course beside a track holding it, or two tracks sharing a course, is a clash; the same pick twice is not', () => {
  const pick = (type, id) => ({ type, id });
  assert.ok(firstClash([pick('course', 'c-cbt'), pick('bundle', 'b-diag-cbt')], TRACKS));
  assert.ok(firstClash([pick('bundle', 'b-diag-cbt'), pick('bundle', 'b-cbt-plus')], TRACKS));
  assert.equal(firstClash([pick('course', 'c-act'), pick('bundle', 'b-diag-cbt')], TRACKS), null);
  assert.equal(firstClash([pick('bundle', 'b-other'), pick('bundle', 'b-diag-cbt')], TRACKS), null);
  assert.equal(firstClash([pick('course', 'c-cbt'), pick('course', 'c-cbt')], TRACKS), null);
});

test('the server refuses a course beside a track that already holds it, from its own list of the track\'s courses', async () => {
  const res = await enroll([{ id: 'c-cbt', type: 'course', title: 'العلاج السلوكي المعرفي' }, { id: 'b-diag-cbt', type: 'bundle', title: 'التشخيص والعلاج' }]);
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'ENROLLMENT_OVERLAP');
  assert.match(res.body.error, /العلاج السلوكي المعرفي/);
  assert.equal(h.calls.filter(c => /INSERT INTO leads/.test(c.sql)).length, 0);
  const ok = await enroll([{ id: 'c-act', type: 'course', title: 'ACT' }, { id: 'b-diag-cbt', type: 'bundle', title: 'التشخيص والعلاج' }]);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test('the page offers neither side of such a pair', { skip: !esbuild && 'esbuild not installed' }, () => {
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'shared', 'enrollmentOverlap.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const module = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(module, module.exports);
  const { clashWith, firstClash: siteClash } = module.exports;
  const cbt = { key: 'course:c-cbt', kind: 'course', courseIds: [] };
  const act = { key: 'course:c-act', kind: 'course', courseIds: [] };
  const track = { key: 'bundle:b-diag-cbt', kind: 'bundle', courseIds: TRACKS.get('b-diag-cbt') };
  assert.equal(clashWith(cbt, [track]), track, 'the course is off while the track is chosen');
  assert.equal(clashWith(track, [cbt]), cbt, 'the track is off while the course is chosen');
  assert.equal(clashWith(act, [track]), null);
  assert.equal(clashWith(track, [track]), null, 'a slot is not checked against itself');
  assert.deepEqual(siteClash([cbt, act, track]), [cbt, track]);
});
