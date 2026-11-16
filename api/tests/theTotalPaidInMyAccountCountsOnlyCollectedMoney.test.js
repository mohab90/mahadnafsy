'use strict';
// Code-quality report 17 Nov 2026: «إجمالي المدفوع» in حسابي added every payment the server sent, refunded, failed and pending ones too (3,334 of 40,055 on the lab were refunded).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const nm = path.join(__dirname, '..', '..', 'admin', 'node_modules');
let esbuild = null;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }

function load() {
  const out = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'client', 'lib', 'paidTotals.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const module = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}

test('only collected money is the total: paid and missing statuses count, refunded, failed and pending do not', { skip: !esbuild && 'esbuild not installed' }, () => {
  const { paidTotals } = load();
  const totals = paidTotals([
    { amount: 1000, currency: 'EGP', status: 'paid' },
    { amount: 500, currency: 'EGP' },                       // no status = paid (older rows)
    { amount: 700, currency: 'EGP', status: 'refunded' },
    { amount: 300, currency: 'EGP', status: 'failed' },
    { amount: 200, currency: 'EGP', status: 'pending' },
    { amount: -250, currency: 'EGP', status: 'paid' },      // a partial refund is a negative collected row: the total is net
    { amount: 90, currency: 'SAR', status: 'paid' },
    { amount: 40, currency: 'USD', status: 'pending' },
  ]);
  assert.deepEqual(totals, { EGP: 1250, SAR: 90, USD: 0 });
  assert.deepEqual(paidTotals(undefined), { EGP: 0, SAR: 0, USD: 0 });
});
