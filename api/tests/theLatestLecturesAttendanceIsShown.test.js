'use strict';
/**
 * 16 Nov 2026 (owner): the Dokki schedule shows the registered count and under it «حاضر فعلي N» — the attendance of the latest lecture of the round that has any written,
 * moving on as each lecture's attendance is recorded (admin/lib/daqqiAttendance.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'lib', 'daqqiAttendance.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  rule = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !rule && 'esbuild is not installed';

test('the latest lecture with attendance written is the figure', { skip }, () => {
  assert.deepEqual(rule.latestPresent({ 1: 12, 2: 10, 3: 9 }), { lecture: 3, present: 9 });
  assert.deepEqual(rule.latestPresent({ 2: 10, 10: 7, 3: 9 }), { lecture: 10, present: 7 }, 'numerically, not as text');
});

test('a lecture nobody came to is still the latest lecture; no attendance at all is nothing', { skip }, () => {
  assert.deepEqual(rule.latestPresent({ 1: 5, 2: 0 }), { lecture: 2, present: 0 });
  assert.equal(rule.latestPresent({}), null);
  assert.equal(rule.latestPresent(undefined), null);
});
