'use strict';
// What may be stored as the management's approved column widths (lib/tableLayouts.js): the panel reads it on every screen, so junk must
// degrade to "no saved sizes" and a write is accepted whole or not at all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeLayouts, parseColumns, MAX_TABLES, MAX_COLUMNS } = require('../lib/tableLayouts');

test('junk stored in any shape reads as an empty map', () => {
  for (const input of [undefined, null, '', 0, [], 'x', { a: null }, { a: [] }, { a: 'x' }, { 'a b': { x: 100 } }, { a: { x: 10 } }, { a: { x: 'wide' } }]) {
    assert.deepEqual(sanitizeLayouts(input), {}, JSON.stringify(input));
  }
});

test('a good column survives beside a bad one, and the bounds hold', () => {
  assert.deepEqual(sanitizeLayouts({ 'leads:0': { 'الاسم': 200, 'bad key': 100, wide: 5000, '2': 90 } }), { 'leads:0': { 'الاسم': 200, 2: 90 } });
  const many = Object.fromEntries(Array.from({ length: MAX_TABLES + 20 }, (_, i) => [`t${i}`, { c: 100 }]));
  assert.equal(Object.keys(sanitizeLayouts(many)).length, MAX_TABLES);
  const columns = Object.fromEntries(Array.from({ length: MAX_COLUMNS + 10 }, (_, i) => [`c${i}`, 100]));
  assert.equal(Object.keys(sanitizeLayouts({ t: columns }).t).length, MAX_COLUMNS);
});

test('a write is accepted whole or refused', () => {
  assert.deepEqual(parseColumns({ a: 40, b: 800 }), { a: 40, b: 800 });
  for (const input of [null, [], {}, { a: 39 }, { a: 801 }, { a: 1.5 }, { a: '100' }, { 'a/b': 100 }, { a: 100, b: 'x' }]) {
    assert.equal(parseColumns(input), null, JSON.stringify(input));
  }
});
