'use strict';
// 13 Dec 2026, the owner (decision 6): «اي فرق اقل من ٢٠٠ جنيه مينحسبش رصيد». A leftover is judged in pounds, at the institute's rates (lib/smallLeftover.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { isSmallLeftover, SMALL_LEFTOVER_EGP } = require('../lib/smallLeftover');

test('under 200 pounds is a leftover, 200 and more is not', () => {
  assert.equal(SMALL_LEFTOVER_EGP, 200);
  assert.equal(isSmallLeftover(0), true);
  assert.equal(isSmallLeftover(199.99, 'EGP'), true);
  assert.equal(isSmallLeftover(200, 'EGP'), false);
});

test('a riyal or dollar leftover is judged at the institute\'s rate', () => {
  const rates = { EGP: 1, SAR: 13, USD: 48 };
  assert.equal(isSmallLeftover(15, 'SAR', rates), true, '15 SAR is 195 EGP');
  assert.equal(isSmallLeftover(16, 'SAR', rates), false, '16 SAR is 208 EGP');
  assert.equal(isSmallLeftover(4, 'USD', rates), true);
  assert.equal(isSmallLeftover(5, 'USD', rates), false);
});

test('a currency with no rate cannot be called a leftover', () => {
  assert.equal(isSmallLeftover(1, 'SAR', { EGP: 1 }), false);
});
