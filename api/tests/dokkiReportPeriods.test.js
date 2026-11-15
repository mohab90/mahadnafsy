'use strict';
// «تقارير الدقي»: the periods of the report (lib/dokkiReports.js) — the week the schedule keeps (Monday to Sunday), the month, the three months, a custom span that must be two real days in order.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolvePeriod } = require('../lib/dokkiReports');

const TODAY = '2026-11-15'; // a Sunday

test('today, yesterday and the default week', () => {
  assert.deepEqual(resolvePeriod('today', { today: TODAY }), { period: 'today', from: TODAY, to: TODAY });
  assert.deepEqual(resolvePeriod('yesterday', { today: TODAY }), { period: 'yesterday', from: '2026-11-14', to: '2026-11-14' });
  assert.deepEqual(resolvePeriod(undefined, { today: TODAY }), { period: 'week', from: '2026-11-09', to: '2026-11-15' });
  assert.deepEqual(resolvePeriod('nonsense', { today: '2026-11-11' }), { period: 'week', from: '2026-11-09', to: '2026-11-15' }, 'an unknown period is the week');
});

test('the month is the calendar month and three months run back to the same day', () => {
  assert.deepEqual(resolvePeriod('month', { today: '2026-02-10' }), { period: 'month', from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(resolvePeriod('month', { today: '2028-02-10' }), { period: 'month', from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(resolvePeriod('three_months', { today: TODAY }), { period: 'three_months', from: '2026-08-16', to: TODAY });
});

test('a custom span is two real days in order and not longer than 13 months', () => {
  assert.deepEqual(resolvePeriod('custom', { from: '2026-10-01', to: '2026-10-31', today: TODAY }), { period: 'custom', from: '2026-10-01', to: '2026-10-31' });
  for (const [from, to] of [[undefined, '2026-10-31'], ['2026-10-31', '2026-10-01'], ['2026-02-30', '2026-03-05'], ['abc', 'def'], ['2025-01-01', '2026-11-15']]) {
    assert.throws(() => resolvePeriod('custom', { from, to, today: TODAY }), error => error.statusCode === 400, `${from} → ${to}`);
  }
});
