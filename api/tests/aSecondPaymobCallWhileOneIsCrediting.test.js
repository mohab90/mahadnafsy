'use strict';

// F2 (review of 25 Nov 2026): a second Paymob callback for an order that another call was still crediting was answered «already processed», and /api/paymob/verify turned
// that into paid:true — a success shown for money that was not booked yet (and might not be, if the first call failed). It is now «in flight», and not paid.

const test = require('node:test');
const assert = require('node:assert/strict');

const stub = (rel, exports) => {
  const file = require.resolve(rel);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
// The first call never gets a connection, so it stays «crediting» for the whole test.
stub('../lib/db', {
  pool: { query: async () => [[]], getConnection: () => new Promise(() => {}) },
  cached: async (_k, _t, fn) => fn(), cacheInvalidate() {}, requireDb: (_q, _s, n) => n(), isDbDown: () => false,
});
const { finalisePaymobOrder } = require('../lib/paymobFinalise');

test('a second call for an order being credited is in flight, not already processed', async () => {
  void finalisePaymobOrder('ord-f2', 'txn-1', null, 'tenant-default');
  const second = await finalisePaymobOrder('ord-f2', 'txn-1', null, 'tenant-default');
  assert.equal(second.found, true);
  assert.equal(second.inFlight, true);
  assert.ok(!second.alreadyProcessed, 'it is not reported as already booked');
});

test('the verify route does not call such an answer paid', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'routes', 'public-orders.js'), 'utf8');
  assert.match(source, /paid: !!result\.found && !refused && !result\.inFlight/);
});
