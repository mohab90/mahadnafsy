'use strict';

// Desloppify (12 Dec 2026) found the stale-chunk recovery copied word for word in
// admin/index.tsx and client/index.tsx. It now lives once, in
// shared/staleChunkRecovery.ts, and both entry files call it. staleChunkRecovery.test.js
// models the guard; this runs the shared code itself in a stand-in browser.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./support/repo');

function load(entry) {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

function browser(href = 'https://mahadnafsy.com/#/courses') {
  const store = new Map(); const listeners = {}; const timers = []; const replaced = [];
  globalThis.sessionStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  globalThis.window = { location: { href, replace: url => replaced.push(url) }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return 0; };
  return { store, listeners, timers, replaced, restore: () => { globalThis.setTimeout = realTimeout; delete globalThis.window; delete globalThis.sessionStorage; } };
}

const recovery = fs.existsSync(path.join(ROOT, 'shared/staleChunkRecovery.ts')) ? load('shared/staleChunkRecovery.ts') : null;

test('both entry files call the one shared recovery and carry no copy of their own', () => {
  for (const file of ['admin/index.tsx', 'client/index.tsx']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(source, /installStaleChunkRecovery\(\);/, `${file} installs the recovery`);
    assert.doesNotMatch(source, /Failed to fetch dynamically imported module/, `${file} keeps no copy`);
  }
});

test('a missing chunk reloads the page once, past the cached document, then the error is shown', { skip: !recovery && 'esbuild not installed' }, () => {
  const b = browser();
  try {
    recovery.installStaleChunkRecovery();
    b.listeners.unhandledrejection({ reason: new Error('Failed to fetch dynamically imported module: /assets/Courses-abc.js') });
    assert.equal(b.replaced.length, 1);
    assert.match(b.replaced[0], /[?&]_r=/);
    b.listeners.error({ message: 'Importing a module script failed.' });
    assert.equal(b.replaced.length, 1, 'the guard holds: no second reload');
  } finally { b.restore(); }
});

test('any other error does not reload, and the guard is released ten seconds after start-up', { skip: !recovery && 'esbuild not installed' }, () => {
  const b = browser();
  try {
    recovery.installStaleChunkRecovery();
    b.listeners.error({ message: 'TypeError: x is undefined' });
    assert.equal(b.replaced.length, 0);
    b.store.set(recovery.CHUNK_RELOAD_KEY, '1');
    assert.equal(b.timers.length, 1); assert.equal(b.timers[0].ms, 10_000);
    b.timers[0].fn();
    assert.equal(b.store.has('_chunk_reload'), false);
  } finally { b.restore(); }
});
