'use strict';
/**
 * «لوحة الإدارة»: the ranges (today, yesterday, week, 15, month, custom) and the branch/department filters read as the owner means them, and the period before is the same length.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveRange, branchesOf } = require('../lib/managementHub');

test('each range is a stretch of Cairo days ending today, with an equally long one before it', () => {
  const today = '2026-11-16';
  assert.deepEqual(pick(resolveRange({ range: 'today' }, today)), { from: '2026-11-16', to: '2026-11-16', days: 1, prevFrom: '2026-11-15', prevTo: '2026-11-15' });
  assert.deepEqual(pick(resolveRange({ range: 'yesterday' }, today)), { from: '2026-11-15', to: '2026-11-15', days: 1, prevFrom: '2026-11-14', prevTo: '2026-11-14' });
  assert.deepEqual(pick(resolveRange({ range: 'week' }, today)), { from: '2026-11-10', to: '2026-11-16', days: 7, prevFrom: '2026-11-03', prevTo: '2026-11-09' });
  assert.equal(resolveRange({ range: '15' }, today).days, 15);
  assert.deepEqual(pick(resolveRange({ range: 'month' }, today)), { from: '2026-11-01', to: '2026-11-16', days: 16, prevFrom: '2026-10-16', prevTo: '2026-10-31' });
  assert.equal(resolveRange({}, today).range, 'month', 'month is the default');
});

test('a custom span must be two real days in order and not longer than 13 months', () => {
  assert.equal(resolveRange({ range: 'custom', from: '2026-10-01', to: '2026-10-10' }, '2026-11-16').days, 10);
  for (const bad of [{ from: '2026-10-10', to: '2026-10-01' }, { from: 'x', to: '2026-10-01' }, { from: '2025-01-01', to: '2026-10-01' }]) {
    assert.throws(() => resolveRange({ range: 'custom', ...bad }, '2026-11-16'), { statusCode: 400 });
  }
});

test('a department is its branches; a branch and a department keep what both name', () => {
  assert.equal(branchesOf({}), null);
  assert.deepEqual(branchesOf({ department: 'online' }), ['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD']);
  assert.deepEqual(branchesOf({ branch: 'DAQQI' }), ['DAQQI']);
  assert.deepEqual(branchesOf({ branch: 'DAQQI', department: 'dokki' }), ['DAQQI']);
  assert.deepEqual(branchesOf({ branch: 'DAQQI', department: 'online' }), []);
});

const pick = ({ from, to, days, prevFrom, prevTo }) => ({ from, to, days, prevFrom, prevTo });
