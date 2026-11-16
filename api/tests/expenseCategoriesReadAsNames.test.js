'use strict';
/**
 * Every screen that groups expenses by category shows the category's Arabic name:
 * the built-in codes (SALARIES, MAINTENANCE, OTHER) and the ids settings gave to
 * categories the institute added. Two codes that read the same are one line.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mergeByCategoryLabel, normaliseCategories } = require('../lib/expenseCategories');

const categories = normaliseCategories([
  { key: 'salaries', label: 'رواتب' }, { key: '1793115752361', label: 'تدريب المحاضرين' }, { key: 'other', label: 'أخرى' },
]);

test('codes, custom ids and unknown codes all read as Arabic names, none as a code', () => {
  const rows = mergeByCategoryLabel([
    { category: 'SALARIES', total: '600' }, { category: '1793115752361', total: 800 },
    { category: 'MAINTENANCE', total: 700 }, { category: 'OTHER', total: 100 }, { category: 'GONE_ID', total: 50 },
  ], categories);
  assert.deepEqual(Object.fromEntries(rows.map(row => [row.category, row.total])),
    { 'رواتب': 600, 'تدريب المحاضرين': 800, 'صيانة': 700, 'أخرى': 150 });
  assert.ok(rows.every(row => !/^[A-Z0-9_]+$/.test(row.category)), 'no raw code reaches a screen');
});

test('other column names carry through (the statement uses k, amount, cnt)', () => {
  const rows = mergeByCategoryLabel([{ k: 'RENT', amount: 5, cnt: 1 }, { k: 'RENT', amount: 7, cnt: 2 }], null, 'k', ['amount', 'cnt']);
  assert.deepEqual(rows, [{ amount: 12, cnt: 3, k: 'إيجار' }]);
});
