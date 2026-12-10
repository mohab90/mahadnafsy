'use strict';
// Report 32a4b5df, M-01: on the management hub the month's revenue read 297,480 while its three parts (courses, certificates, other) read 239,020 + 54,559 + 3,900 = 297,479,
// because the total and each part were rounded alone. The parts are shown as whole numbers that add up to the total.
const test = require('node:test');
const assert = require('node:assert/strict');
const { roundedParts } = require('../lib/managementHub');

test('the shown parts add up to the shown total', () => {
  const parts = [239019.6, 54559.3, 3900.6];
  const total = Math.round(parts[0] + parts[1] + parts[2]);
  assert.deepEqual(parts.map(Math.round), [239020, 54559, 3901], 'rounding each alone');
  const shown = roundedParts(parts);
  assert.equal(shown.reduce((a, b) => a + b, 0), total);
  assert.deepEqual(shown, [239020, 54559, 3901]);
  const drifting = roundedParts([100.4, 100.4, 100.4, 0.1]);
  assert.equal(drifting.reduce((a, b) => a + b, 0), Math.round(301.3));
});

test('whole numbers and zeros stay as they are', () => {
  assert.deepEqual(roundedParts([10, 20, 0]), [10, 20, 0]);
  assert.deepEqual(roundedParts([0, 0, 0]), [0, 0, 0]);
});

test('a refund that takes a part below zero is only rounded', () => {
  assert.deepEqual(roundedParts([100.5, -20.4, 0]), [101, -20, 0]);
});
