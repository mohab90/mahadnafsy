'use strict';
/**
 * 16 Nov 2026 full test: the notification inbox showed «delivery_failed», «category_disabled» and «not_configured» as they came from the outbox. A text quoting a delivery code is
 * written in words (admin/lib/deliveryReasons.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'lib', 'deliveryReasons.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  rule = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !rule && 'esbuild is not installed';

test('the codes an outbox notice quotes are words', { skip }, () => {
  for (const code of ['category_disabled', 'not_configured', 'delivery_failed', 'opted_out', 'daily_limit_reached', 'invalid_number']) {
    const said = rule.deliveryReasonInWords(`فشل الإرسال على القناة كلها: ${code}`);
    assert.doesNotMatch(said, /[a-z]+_[a-z]+/, `${code} → ${said}`);
  }
});

test('a text with no code is left alone', { skip }, () => {
  assert.equal(rule.deliveryReasonInWords('رقم العميل غلط'), 'رقم العميل غلط');
  assert.equal(rule.deliveryReasonInWords(null), '');
});
