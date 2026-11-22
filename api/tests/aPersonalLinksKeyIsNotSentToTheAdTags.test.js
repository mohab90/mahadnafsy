'use strict';
// client/lib/tracking.ts, the real module: a page view never sends the key a personal link carries in its address (an activation, a payment link,
// a rating) to Google or Meta (21 Nov 2026: /activate?t=<the account's key> went out as page_location).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'client', 'node_modules');
let esbuild;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }

function load(href) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'client', 'lib', 'tracking.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
  });
  const sent = [];
  const window = { location: { href }, fbq: (...args) => sent.push(['fbq', ...args]), gtag: (...args) => sent.push(['gtag', ...args]) };
  const sandboxGlobals = { window, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const module = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(sandboxGlobals), out.outputFiles[0].text)(module, module.exports, require, ...Object.values(sandboxGlobals));
  return { tracking: module.exports, sent };
}

const skip = !esbuild && 'client dependencies not installed';

test('an activation page view sends Google the page without its key, and Meta nothing', { skip }, () => {
  const { tracking, sent } = load('https://mahadnafsy.com/activate?t=SECRET-KEY-123');
  tracking.trackPageView('/activate?t=SECRET-KEY-123');
  assert.doesNotMatch(JSON.stringify(sent), /SECRET-KEY-123/);
  assert.equal(sent.filter(call => call[0] === 'fbq').length, 0);
  const setCall = sent.find(call => call[0] === 'gtag' && call[1] === 'set');
  assert.equal(setCall[2].page_location, 'https://mahadnafsy.com/activate');
  const [, , name, params] = sent.find(call => call[0] === 'gtag' && call[1] === 'event');
  assert.equal(name, 'page_view');
  assert.equal(params.page_path, '/activate');
  assert.equal(params.page_location, 'https://mahadnafsy.com/activate');
});

test('the activation key leaves the address before the ad tags start, so no event of Google remembers it as the previous page', () => {
  const html = require('node:fs').readFileSync(path.join(ROOT, 'client', 'index.html'), 'utf8');
  const strip = html.indexOf("history.replaceState(null, '', '/activate')");
  assert.ok(strip > 0);
  assert.ok(strip < html.indexOf("gtag('js'"), 'the key is moved before gtag starts');
  assert.ok(strip < html.indexOf("fbq('init'"), 'the key is moved before the pixel starts');
});

test('a referrer that held a key is sent without it', { skip }, () => {
  const { tracking, sent } = load('https://mahadnafsy.com/my-account');
  globalThis.document = { referrer: 'https://mahadnafsy.com/activate?t=REFERRER-KEY' };
  try { tracking.trackPageView('/my-account'); } finally { delete globalThis.document; }
  assert.doesNotMatch(JSON.stringify(sent), /REFERRER-KEY/);
  assert.equal(sent.find(call => call[1] === 'set')[2].page_referrer, 'https://mahadnafsy.com/activate');
});

test('a payment link keeps its other parameters; an ordinary page is told to both as before', { skip }, () => {
  const { tracking, sent } = load('https://mahadnafsy.com/checkout?item=c1&paymentToken=PAY-KEY');
  tracking.trackPageView('/checkout?item=c1&paymentToken=PAY-KEY');
  assert.doesNotMatch(JSON.stringify(sent), /PAY-KEY/);
  assert.equal(sent.find(call => call[1] === 'event')[3].page_path, '/checkout?item=c1');
  const plain = load('https://mahadnafsy.com/c/cbt?utm_source=fb');
  plain.tracking.trackPageView('/c/cbt?utm_source=fb');
  assert.deepEqual(plain.sent.find(call => call[0] === 'fbq').slice(1), ['track', 'PageView']);
  assert.equal(plain.sent.find(call => call[1] === 'event')[3].page_path, '/c/cbt?utm_source=fb');
});
