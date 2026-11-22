'use strict';
// client/lib/tracking.ts and client/lib/funnel.ts, the real modules (22 Nov 2026, an ad's 1000+ visitors and no registration): begin_checkout and InitiateCheckout were
// sent only AFTER the sign-in wall, so the people the wall stopped were never counted; nothing said how many met the wall; a sign-up through the enrolment form told
// neither Google nor Meta. Now the item is told when it is shown (once per visit), the wall has its own event, and every step is counted on our server without a secret key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'client', 'node_modules');
let esbuild;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }
const skip = !esbuild && 'client dependencies not installed';

function load({ href = 'https://mahadnafsy.com/bundle/b-1', gpc = false } = {}) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'client', 'lib', 'tracking.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
  });
  const tags = [];
  const posts = [];
  const store = new Map();
  const url = new URL(href);
  const window = { location: { href, pathname: url.pathname, search: url.search }, fbq: (...a) => tags.push(['fbq', ...a]), gtag: (...a) => tags.push(['gtag', ...a]) };
  const globals = {
    window,
    navigator: gpc ? { globalPrivacyControl: true } : {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document: { cookie: '', referrer: '' },
    fetch: (u, init) => { posts.push({ url: u, body: JSON.parse(init.body) }); return Promise.resolve({ ok: true, json: async () => ({ vid: 'a'.repeat(32) }) }); },
  };
  const module = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(globals), out.outputFiles[0].text)(module, module.exports, require, ...Object.values(globals));
  return { tracking: module.exports, tags, posts };
}
const item = { id: 'b-1', type: 'bundle', title: 'مسار', value: 7650, currency: 'EGP' };

test('begin_checkout and InitiateCheckout are sent once per item per visit, and the wall has its own event', { skip }, () => {
  const { tracking, tags } = load();
  tracking.trackInitiateCheckout(item);
  tracking.trackInitiateCheckout(item); // the page opens again after the visitor signs in
  tracking.trackLoginWall(item);
  tracking.trackLoginWall(item);
  const names = tags.map(t => t[2] || t[1]);
  assert.equal(names.filter(n => n === 'begin_checkout').length, 1);
  assert.equal(names.filter(n => n === 'InitiateCheckout').length, 1);
  assert.equal(names.filter(n => n === 'login_wall').length, 1);
});

test('the checkout page tells begin_checkout when the item is shown, not only to a signed-in visitor, and the wall and sign-up are told', { skip }, () => {
  const checkout = fs.readFileSync(path.join(ROOT, 'client', 'pages', 'Checkout.tsx'), 'utf8');
  const ready = checkout.match(/const checkoutReady = ([^;]+);/)[1];
  assert.doesNotMatch(ready, /authUser|requiresLogin/, 'the wall must not keep the item from being told');
  assert.match(checkout, /behindTheWall\) trackLoginWall\(/);
  const enrollment = fs.readFileSync(path.join(ROOT, 'client', 'pages', 'Enrollment.tsx'), 'utf8');
  assert.match(enrollment, /result\.user\.uid;\s*(\/\/[^\n]*\n\s*)*trackCompleteRegistration\(\);/, 'a sign-up through the enrolment form is a sign_up');
});

test('every step is posted once per visit, with the address cleaned of its keys and no personal detail', { skip }, async () => {
  const bundled = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'client', 'lib', 'funnel.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
  }).outputFiles[0].text;
  const posts = [];
  const store = new Map([['mahad-visit-attribution', JSON.stringify({ utm_source: 'facebook', utm_campaign: 'integrated-track', fbclid: 'AB' })]]);
  const globals = {
    window: { location: { pathname: '/checkout', search: '?type=bundle&id=b-1&token=SECRET' } },
    navigator: {},
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    fetch: (u, init) => { posts.push({ url: u, init, body: JSON.parse(init.body) }); return Promise.resolve({ ok: true, json: async () => ({ vid: 'b'.repeat(32) }) }); },
  };
  const module = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(globals), bundled)(module, module.exports, require, ...Object.values(globals));
  const { funnelStep, funnelRoute } = module.exports;
  funnelRoute('/bundle/b-1?utm_source=facebook');
  funnelRoute('/checkout?type=bundle&id=b-1&token=SECRET');
  funnelStep('login_wall');
  funnelStep('login_wall');
  await new Promise(resolve => setTimeout(resolve, 20));
  funnelStep('checkout');
  assert.deepEqual(posts.map(p => p.body.step), ['landed', 'buy_click', 'login_wall', 'checkout'], 'each step once, the landing once');
  assert.ok(posts.every(p => p.url === '/api/public/funnel-step' && p.init.credentials === 'include'));
  assert.equal(posts[1].body.path, '/checkout?type=bundle&id=b-1');
  assert.doesNotMatch(JSON.stringify(posts), /SECRET/);
  assert.deepEqual(Object.keys(posts[0].body).sort(), ['attribution', 'path', 'step']);
  assert.equal(posts[3].body.vid, 'b'.repeat(32), 'the visit id the server gave is sent back');
  assert.equal(posts[0].body.attribution.utm_campaign, 'integrated-track');
});

test('a visitor who sends Global Privacy Control is not counted', { skip }, () => {
  const { tracking, posts } = load({ gpc: true });
  tracking.trackLead({ source: 'x' });
  tracking.trackCompleteRegistration();
  assert.equal(posts.length, 0);
});
