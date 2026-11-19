'use strict';
/**
 * 16 Nov 2026 (owner): back from a client's page, the list is as it was left — search, filters, page (admin/lib/rememberedState.ts, kept per browser tab).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'lib', 'rememberedState.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', external: ['react'] });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, id => (id === 'react' ? { useState() {}, useCallback: fn => fn } : require(id)));
  rule = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !rule && 'esbuild is not installed';
const memory = () => { const map = new Map(); return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key), size: () => map.size }; };

test('what a screen wrote is what it reads back — strings, lists and numbers', { skip }, () => {
  const store = memory();
  rule.writeRemembered('clients.search', 'منى', '', store);
  rule.writeRemembered('leads.status', ['new', 'contacted'], [], store);
  rule.writeRemembered('clients.page', 3, 0, store);
  assert.equal(rule.readRemembered('clients.search', '', store), 'منى');
  assert.deepEqual(rule.readRemembered('leads.status', [], store), ['new', 'contacted']);
  assert.equal(rule.readRemembered('clients.page', 0, store), 3);
});

test('a value back at its default is forgotten, and an unknown key is the default', { skip }, () => {
  const store = memory();
  rule.writeRemembered('clients.search', 'منى', '', store);
  rule.writeRemembered('clients.search', '', '', store);
  assert.equal(store.size(), 0);
  assert.equal(rule.readRemembered('never.written', 'all', store), 'all');
});

test('a value of another kind, broken text, or no storage at all falls back instead of breaking the screen', { skip }, () => {
  const store = memory();
  store.setItem('mahad:ui:leads.status', JSON.stringify('oops'));
  assert.deepEqual(rule.readRemembered('leads.status', [], store), []);
  store.setItem('mahad:ui:clients.page', '{not json');
  assert.equal(rule.readRemembered('clients.page', 0, store), 0);
  assert.equal(rule.readRemembered('x', 'fallback', null), 'fallback');
  assert.doesNotThrow(() => rule.writeRemembered('x', 'y', '', null));
});

// 19 Nov 2026 (owner): «لو انا داخل علي صفحه 5 بيرجعني لصفحه واحد» — a save rebuilds the screen; the page it was on comes back unless the filters changed.
test('a list comes back on the page it was on, and only new filters start it again from the first page', { skip }, () => {
  const kept = { page: 4, filters: 'review|منى|all' };
  assert.equal(rule.pageUnder(kept, 'review|منى|all'), 4, 'the same filters: the same page after a save');
  assert.equal(rule.pageUnder(kept, 'review|منى|course'), 0, 'a new filter: the first page');
  assert.equal(rule.pageUnder(kept, 'accepted|منى|all'), 0, 'another tab: the first page');
  assert.equal(rule.pageUnder({ page: 3, filters: 'x' }, 'x', 1), 3, 'lists that count from one keep their page too');
  assert.equal(rule.pageUnder(null, 'x'), 0, 'nothing remembered: the first page');
  assert.equal(rule.pageUnder({ page: 'five', filters: 'x' }, 'x'), 0, 'a value that is no page is not trusted');
  assert.equal(rule.pageUnder({ page: 0, filters: 'x' }, 'x', 1), 1, 'never before the first page');
});
