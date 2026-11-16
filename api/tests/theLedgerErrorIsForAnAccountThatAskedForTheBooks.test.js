'use strict';
/**
 * 16 Nov 2026 full test: «تعذر تحميل الدفتر المحاسبي» stood on النظام المحاسبي, محاسبة الدقي and محاسبة التجمع for the collection role — an account that sees its own clients' money only
 * and never asked for the books (the server refuses it, 403 FINANCIAL_SCOPE_UNSUPPORTED). The notice belongs to accounts that did ask.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'lib', 'ledgerNotice.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  rule = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !rule && 'esbuild is not installed';

test('an account that sees only its own clients is not told the books failed', { skip }, () => {
  assert.equal(rule.ledgerLoadFailed({ aggregate: false, loading: false, allLoaded: false, filteredLoaded: false }), false);
});

test('an account that asked for the books and got none is told', { skip }, () => {
  assert.equal(rule.ledgerLoadFailed({ aggregate: true, loading: false, allLoaded: false, filteredLoaded: false }), true);
  assert.equal(rule.ledgerLoadFailed({ aggregate: true, loading: false, allLoaded: true, filteredLoaded: false }), true);
});

test('while it loads, or once it has loaded, nothing is said', { skip }, () => {
  assert.equal(rule.ledgerLoadFailed({ aggregate: true, loading: true, allLoaded: false, filteredLoaded: false }), false);
  assert.equal(rule.ledgerLoadFailed({ aggregate: true, loading: false, allLoaded: true, filteredLoaded: true }), false);
});
