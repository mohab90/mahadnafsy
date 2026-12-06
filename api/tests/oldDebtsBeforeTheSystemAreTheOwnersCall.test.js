'use strict';
/**
 * 6 Dec 2026 report, L2: 2,330 old clients «لسه مادفعش خالص» on the late lists, joined as far back as 2019 with nothing paid — their money was never brought over. The tool
 * (the owner decides when to run it) writes what such a client owes as «مدفوع قبل السيستم», and only for one who joined before the given day and never paid here at all.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { plan } = require('../tools/old-debts-before-the-system.cjs');

const client = (id, joined, items) => ({ row: { id, client_code: `C${id}`, name: `n${id}`, created_at: `${joined}T10:00:00Z` }, items });
const item = (key, remaining, extra = {}) => ({ item: key, currency: 'EGP', remaining, priorPaid: 0, ...extra });

test('an old client who never paid has each owed item written as paid before the system; nobody else is touched', () => {
  const rows = plan([
    client(1, '2019-01-17', [item('c-1', 3100), item('bundle:b1', 8000, { priorPaid: 500 }), item('c-2', 0)]),
    client(2, '2019-03-01', [item('c-3', 1000)]),
    client(3, '2026-11-01', [item('c-4', 1000)]),
    client(4, '2020-01-01', [item('bundle:b2', 5000), item('c-5', 2000, { partOf: 'bundle:b2' })]),
  ], new Set(['2']), '2025-01-01');
  assert.deepEqual(rows.map(row => row.id), [1, 4], 'one who paid once, or joined after the day, is left as they are');
  assert.deepEqual(rows[0].items, [
    { item: 'c-1', currency: 'EGP', prior: 0, now: 3100 },
    { item: 'bundle:b1', currency: 'EGP', prior: 500, now: 8500 },
  ], 'what was already before the system stays and the debt joins it; an item owing nothing is not written');
  assert.deepEqual(rows[1].items.map(row => row.item), ['bundle:b2'], 'a course inside a track is owed through the track, not twice');
});
