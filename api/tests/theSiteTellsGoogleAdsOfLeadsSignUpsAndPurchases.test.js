'use strict';
// Google Ads (9 Dec 2026, the owner: «عاوز اضيف البيكسل بتاع جوجل سواء للشراء او للتسجيل»): client/lib/tracking.ts, the real module, sends a lead, a sign-up and
// a purchase to Google Ads under the account and labels the panel saved (التكاملات ← تتبّع إعلانات جوجل), and nothing while they are unset or refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { read } = require('./support/repo');

const ROOT = path.join(__dirname, '..', '..');
const dirs = ['client', 'admin'].map(dir => path.join(ROOT, dir, 'node_modules'));
let esbuild = null;
for (const dir of dirs) { try { esbuild = require(path.join(dir, 'esbuild')); break; } catch { /* not installed here */ } }

function load({ consent = 'granted' } = {}) {
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'client', 'lib', 'tracking.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: dirs });
  const sent = [];
  const store = new Map(consent === 'denied' ? [['mahad-ad-consent', 'denied']] : []);
  const window = { location: { href: 'https://mahadnafsy.com/' }, fbq: () => {}, gtag: (...args) => sent.push(args) };
  const globals = { window, navigator: {}, localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) } };
  const module = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(globals), out.outputFiles[0].text)(module, module.exports, require, ...Object.values(globals));
  return { tracking: module.exports, conversions: () => sent.filter(call => call[0] === 'event' && call[1] === 'conversion').map(call => call[2]), sent };
}
const skip = !esbuild && 'no esbuild installed';
const CONTENT = { 'tracking.google_ads_id': 'aw-123456789', 'tracking.google_ads_lead_label': 'LeadLbl_1', 'tracking.google_ads_signup_label': 'SignUp-22', 'tracking.google_ads_purchase_label': 'Buy_333' };

test('with the account set, the tag is configured once and a lead, a sign-up and a purchase each go to their own label', { skip }, () => {
  const { tracking, conversions, sent } = load();
  tracking.configureGoogleAds(CONTENT);
  tracking.configureGoogleAds(CONTENT);
  assert.equal(sent.filter(call => call[0] === 'config' && call[1] === 'AW-123456789').length, 1);
  tracking.trackLead({ source: 'form' });
  tracking.trackCompleteRegistration();
  tracking.trackPurchase({ orderId: 'ord-1', value: 2500, currency: 'EGP', itemId: 'c1', title: 'CBT' });
  assert.deepEqual(conversions(), [
    { send_to: 'AW-123456789/LeadLbl_1' },
    { send_to: 'AW-123456789/SignUp-22' },
    { send_to: 'AW-123456789/Buy_333', value: 2500, currency: 'EGP', transaction_id: 'ord-1' },
  ]);
});

test('unset, malformed, or refused by the visitor: no conversion is sent', { skip }, () => {
  let site = load();
  site.tracking.trackLead();
  site.tracking.configureGoogleAds({ 'tracking.google_ads_id': 'G-EB4YE5YB9C', 'tracking.google_ads_lead_label': 'LeadLbl_1' });
  site.tracking.trackLead();
  site.tracking.configureGoogleAds({ 'tracking.google_ads_id': 'AW-123456789', 'tracking.google_ads_lead_label': 'bad label!' });
  site.tracking.trackLead();
  assert.deepEqual(site.conversions(), []);
  site = load({ consent: 'denied' });
  site.tracking.configureGoogleAds(CONTENT);
  site.tracking.trackLead();
  assert.deepEqual(site.sent, []);
});

test('the site reads the account when its texts arrive, and the panel has the screen that saves it', () => {
  assert.match(read('client/context/site-data-hooks/useCatalogData.ts'), /mergeContent\(remote\);\s*configureGoogleAds\(remote/);
  assert.match(read('admin/pages/dashboard/tabs/IntegrationsTab.tsx'), /id: 'google_ads'.*adminOnly: true, Component: GoogleAdsSettingsTab/);
  const screen = read('admin/pages/dashboard/tabs/GoogleAdsSettingsTab.tsx');
  for (const key of ['tracking.google_ads_id', 'tracking.google_ads_lead_label', 'tracking.google_ads_signup_label', 'tracking.google_ads_purchase_label']) {
    assert.ok(screen.includes(key) && read('client/lib/tracking.ts').includes(key), key);
  }
  assert.match(screen, /patchContent\(/, 'saved by PATCH, never a PUT that could drop the other texts');
});
