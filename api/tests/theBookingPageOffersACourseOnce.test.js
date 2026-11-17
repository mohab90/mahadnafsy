'use strict';
/**
 * 17 Nov 2026 (staging): «احجز مكانك» (/enroll) listed a course twice in its dropdown. The choices are made by one function (client/lib/enrollmentOptions.ts): an id is offered once,
 * an item with no price is not offered at all.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let choices = null;
try {
  const esbuild = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'client', 'lib', 'enrollmentOptions.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  choices = module_.exports.enrollmentChoices;
} catch { /* no esbuild here: skipped */ }
const skip = !choices && 'esbuild is not installed';

const money = EGP => ({ EGP, SAR: 0, USD: 0 });

test('a course that comes twice is offered once, the first one kept', { skip }, () => {
  const out = choices([
    { id: 'c1', title: 'دبلومة', price: money(500) }, { id: 'c2', title: 'ورشة', price: money(300) }, { id: 'c1', title: 'دبلومة', price: money(500) },
  ], []);
  assert.deepEqual(out.courses.map(course => course.id), ['c1', 'c2']);
});

test('a track that comes twice is offered once, and a course and a track of the same id stay apart', { skip }, () => {
  const out = choices([{ id: 'x', price: money(100) }], [{ id: 'x', price: money(900), courses: [] }, { id: 'x', price: money(900), courses: [] }, { id: 'b2', price: money(50), courses: [] }]);
  assert.deepEqual(out.bundles.map(track => track.id), ['x', 'b2']);
  assert.deepEqual(out.courses.map(course => course.id), ['x']);
});

test('an item with no price is not offered', { skip }, () => {
  const out = choices([{ id: 'free', price: money(0) }, { id: 'none' }, { id: 'sar', price: { EGP: 0, SAR: 40, USD: 0 } }], [{ id: 'b', price: null }]);
  assert.deepEqual(out.courses.map(course => course.id), ['sar']);
  assert.deepEqual(out.bundles, []);
});
