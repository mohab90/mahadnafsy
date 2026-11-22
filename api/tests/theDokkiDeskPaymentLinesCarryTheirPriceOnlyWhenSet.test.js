'use strict';
// admin/pages/dashboard/tabs/daqqi/daqqiPayment.ts, the real module: a desk payment sends a price only when the desk set one on purpose, and every line carries the desk's branch.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
let esbuild;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }

function load() {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'daqqiPayment.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports.buildDaqqiPaymentEntries;
}
const catalogue = { courses: [{ id: 'c1', price: { EGP: 1000, SAR: 100 } }], bundles: [{ id: 'b1', price: { EGP: 3000 } }] };
const draft = extra => ({ amount: '500', currency: 'EGP', paymentType: 'COURSE', bookingType: 'full', courseId: 'c1', date: '2026-11-17', extraItems: [], ...extra });

test('no price is sent unless the desk set one', { skip: !esbuild && 'admin dependencies not installed' }, () => {
  const build = load();
  const [plain] = build(draft(), 500, 'DAQQI', catalogue);
  assert.equal(plain.courseExpected, undefined);
  assert.equal(plain.branch, 'DAQQI');
  const [discounted] = build(draft({ discountPct: '10' }), 500, 'DAQQI', catalogue);
  assert.equal(discounted.courseExpected, 900);
  assert.equal(discounted.customPrice, true);
  assert.match(discounted.note, /خصم 10%/);
  const [finalPrice] = build(draft({ customExpected: '700' }), 500, 'TAGAMOA', catalogue);
  assert.equal(finalPrice.courseExpected, 700);
  assert.equal(finalPrice.branch, 'TAGAMOA');
});

test('a bundle is priced from the bundle, and extra items become their own lines', { skip: !esbuild && 'admin dependencies not installed' }, () => {
  const build = load();
  const lines = build(draft({ courseId: 'bundle:b1', discountPct: '50', extraItems: [{ amount: '40', type: 'CERTIFICATE', label: 'شهادة' }, { amount: '0', type: 'X', label: 'لا' }] }), 500, 'DAQQI', catalogue);
  assert.equal(lines.length, 2, 'the zero item is dropped');
  assert.equal(lines[0].courseExpected, 1500);
  assert.deepEqual([lines[1].amount, lines[1].paymentType, lines[1].branch], [40, 'CERTIFICATE', 'DAQQI']);
});

// The desk's «خصم %» is worked out from the catalogue the screen hands in. It read window.__courses and window.__bundles, which nothing ever set, so a
// discount went into the note only and the client was left owing the full price (found 21 Nov 2026).
test('the Dokki desk hands the builder the catalogue it holds, not a global nothing sets', () => {
  const screen = require('node:fs').readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'DaqqiScheduleTab.tsx'), 'utf8');
  assert.doesNotMatch(screen, /__courses|__bundles/);
  assert.match(screen, /buildDaqqiPaymentEntries\(daqqiPayDraft, amount, physicalBranch\.key, \{ courses, bundles \}\)/);
});
