'use strict';
// QA 49: the collection picker shares clients evenly when the people open for one client change from one client to the next.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCollectionPicker, sanitizeCollectionConfig } = require('../lib/collectionDistribution');

test('A and C take both markets, B only the local one: alternating clients give nobody zero', () => {
  const config = sanitizeCollectionConfig({ members: [
    { staffId: 'a', isAvailable: true, markets: [] },
    { staffId: 'b', isAvailable: true, markets: ['local'] },
    { staffId: 'c', isAvailable: true, markets: [] },
  ] });
  const picker = createCollectionPicker([{ id: 'a' }, { id: 'b' }, { id: 'c' }], config);
  const counts = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 30; i += 1) counts[picker.next(i % 2 ? 'local' : 'saudi').id] += 1;
  assert.ok(Object.values(counts).every(n => n >= 5), JSON.stringify(counts));
  assert.equal(counts.a + counts.b + counts.c, 30);
  assert.ok(Math.max(...Object.values(counts)) - Math.min(...Object.values(counts)) <= 6, JSON.stringify(counts));
});

test('with everyone open, the turn goes round in order', () => {
  const picker = createCollectionPicker([{ id: 'a' }, { id: 'b' }, { id: 'c' }], sanitizeCollectionConfig({}));
  assert.deepEqual(Array.from({ length: 6 }, () => picker.next('local').id), ['a', 'b', 'c', 'a', 'b', 'c']);
});
