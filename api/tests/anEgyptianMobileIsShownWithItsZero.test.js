'use strict';
/**
 * 16 Nov 2026 full test: phones were shown as the system keeps them — «1099161111», with no leading 0. An Egyptian mobile is shown with its 0; anything else as it is
 * (shared/phoneDisplay.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'shared', 'phoneDisplay.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  rule = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !rule && 'esbuild is not installed';

test('an Egyptian mobile kept without its zero is shown with it', { skip }, () => {
  for (const [kept, shown] of [['1099161111', '01099161111'], ['1000000999', '01000000999'], ['1234567890', '01234567890'], ['1512345678', '01512345678']]) {
    assert.equal(rule.phoneShown(kept), shown);
  }
});

test('a number with its 0, a country code, or no number is shown as it is', { skip }, () => {
  assert.equal(rule.phoneShown('01099161111'), '01099161111');
  assert.equal(rule.phoneShown('966501234567'), '966501234567');
  assert.equal(rule.phoneShown('+20 109 916 1111'), '+20 109 916 1111');
  assert.equal(rule.phoneShown('0501234567'), '0501234567');
  assert.equal(rule.phoneShown(''), '');
  assert.equal(rule.phoneShown(null), '');
});
