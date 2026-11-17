'use strict';
/**
 * 16 Nov 2026 full test: the consultations page offered the express session «متاحة 24/7» at 300 while «0 معالج متاح», and the server refused every booking («سعر الجلسة السريعة لسه متحددش»).
 * A service with no price in the visitor's currency or no active therapist is shown as «قريباً», not offered. The rule runs as the browser does (client/lib/consultations.ts, bundled).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'client', 'lib', 'consultations.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  rule = module_.exports;
} catch { /* no esbuild on this machine: the tests below skip */ }
const skip = !rule && 'esbuild is not installed';

const enabled = { id: 't1', consultationSettings: { enabled: true, sessionPrice: { EGP: 300, SAR: 0, USD: 0 }, availableSlots: [] } };
const disabled = { id: 't2', consultationSettings: { enabled: false } };

test('express is bookable when it has a price in the visitor\'s currency and somebody to give it', { skip }, () => {
  assert.equal(rule.expressBookable({ 'express.price.EGP': '300' }, 'EGP', [enabled], null), true);
});

test('no price in the visitor\'s currency: coming soon', { skip }, () => {
  assert.equal(rule.expressBookable({ 'express.price.EGP': '300' }, 'USD', [enabled], null), false);
  assert.equal(rule.expressBookable({}, 'EGP', [enabled], null), false);
});

test('no active therapist: coming soon', { skip }, () => {
  assert.equal(rule.expressBookable({ 'express.price.EGP': '300' }, 'EGP', [], null), false);
  assert.equal(rule.expressBookable({ 'express.price.EGP': '300' }, 'EGP', [disabled], null), false);
});

test('the express therapist named in the settings must himself be active', { skip }, () => {
  assert.equal(rule.expressBookable({ 'express.price.EGP': '300' }, 'EGP', [enabled, disabled], disabled), false);
  assert.equal(rule.expressBookable({ 'express.price.EGP': '300' }, 'EGP', [enabled, disabled], enabled), true);
});

// 17 Nov 2026 on staging: the site's built-in content priced the express session at 300 / 100 / 20 when the institute had set none, so the page offered it and the
// checkout (api/lib/consultationRequests.js, which has no such fallback) refused it. Unset by the institute is «قريباً» on the site too.
test('the site invents no express price: unset by the institute, it is not bookable', { skip }, () => {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'shared', 'siteContentDefaults.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  const defaults = Object.values(module_.exports).find(value => value && typeof value === 'object' && 'express.therapistId' in value);
  assert.ok(defaults, 'the built-in content is found');
  for (const currency of ['EGP', 'SAR', 'USD']) assert.equal(rule.expressPrice(defaults, currency), 0, currency);
  assert.equal(rule.expressBookable(defaults, 'EGP', [enabled], null), false);
});
