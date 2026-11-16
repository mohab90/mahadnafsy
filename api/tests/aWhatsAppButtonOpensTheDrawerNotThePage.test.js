'use strict';

// 17 Nov 2026, the owner: «واتساب» from anywhere opens the floating «واتسابي» drawer over the page you are on, with the chat ready — not the
// «واتسابي» page. The drawer and the buttons meet at admin/lib/whatsappBubbleBus.ts: a request reaches a mounted drawer once, with a new
// number each time; with no drawer mounted the caller is told so (and falls back); a drawer that closed for good is not asked again.
// The real module is run (bundled), against a fake window.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT } = require('./support/repo');

function loadBus() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/lib/whatsappBubbleBus.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const target = new EventTarget();
  const fakeWindow = {
    addEventListener: (...args) => target.addEventListener(...args),
    removeEventListener: (...args) => target.removeEventListener(...args),
    dispatchEvent: event => target.dispatchEvent(event),
  };
  const module = { exports: {} };
  new Function('module', 'exports', 'window', 'CustomEvent', out.outputFiles[0].text)(module, module.exports, fakeWindow, CustomEvent);
  return module.exports;
}

test('a «واتساب» button reaches the mounted drawer with the number and text, a new request number each time', () => {
  const bus = loadBus();
  if (!bus) return;
  assert.equal(bus.openWhatsAppBubble({ phone: '201012345678' }), false, 'no drawer mounted: the caller falls back');
  const got = [];
  const stop = bus.listenForWhatsAppRequests(request => got.push(request));
  assert.equal(bus.openWhatsAppBubble({ phone: '201012345678', text: 'أهلاً' }), true);
  assert.equal(bus.openWhatsAppBubble({ phone: '201012345678' }), true);
  assert.equal(got.length, 2);
  assert.deepEqual([got[0].phone, got[0].text], ['201012345678', 'أهلاً']);
  assert.notEqual(got[0].nonce, got[1].nonce, 'the same chat can be asked for twice');
  stop();
  assert.equal(bus.openWhatsAppBubble({ phone: '201012345678' }), false, 'a drawer that unmounted is no longer asked');
  assert.equal(got.length, 2);
});
