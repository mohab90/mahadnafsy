'use strict';
// 1 Dec 2026: GET /api/seo/page/c/null and /bundle/null, 45 times in three days. Answered without the catalogue or the page's shell, and the visitor lands on the courses.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-seo-pages-secret-0123456789-abcdefghijklmnop';
const stub = (rel, exports) => { const file = require.resolve(rel); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
const reads = [];
stub('../lib/db', { pool: { query: async sql => { reads.push(sql); return [[]]; } }, cached: async (key, ttl, fn) => fn(), cacheInvalidate() {}, requireDb: (q, s, n) => n(), isDbDown: () => false });
const router = require('../routes/seo-pages');
const { read } = require('./support/repo');

const ask = async (kind, key) => {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, type() { return this; }, send() { return this; }, set() { return this; }, removeHeader() {}, redirect(code, to) { this.statusCode = code; this.to = to; return this; } };
  await router.stack.find(l => l.route?.path.startsWith('/api/seo/page/')).route.stack.at(-1).handle({ tenantId: 't', params: { kind, key }, query: {}, headers: {} }, res);
  return res;
};

test('a link built from nothing leads to the courses or the tracks, and reads nothing', async () => {
  for (const [kind, key, to] of [['c', 'null', '/courses'], ['course', 'undefined', '/courses'], ['c', 'NaN', '/courses'], ['bundle', 'null', '/bundles']]) {
    const res = await ask(kind, key);
    assert.deepEqual([res.statusCode, new URL(res.to).pathname], [301, to]);
  }
  assert.deepEqual(reads, []);
  assert.equal((await ask('c', 'nullable-course')).statusCode, 404, 'a name that only begins like it is looked up');
  assert.ok(reads.length > 0);
});

test('inside the site too', () => {
  const app = read('client/App.tsx');
  assert.match(app, /'\/c\/null', '\/c\/undefined'.*<Navigate to="\/courses" replace \/>/);
  assert.match(app, /'\/bundle\/null'.*<Navigate to="\/bundles" replace \/>/);
});
