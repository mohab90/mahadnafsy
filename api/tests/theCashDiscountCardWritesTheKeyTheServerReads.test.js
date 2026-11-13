'use strict';
/**
 * The «خصم الدفع الفوري» card on the courses discounts page saved its percent under a key nothing reads, so typing 0 there changed nothing at checkout.
 * Whatever discount key a screen writes must be one the server prices with (lib/enrollmentPricing.js), and a stored zero must really mean no discount.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { enrollmentRates } = require('../lib/enrollmentPricing');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('every discount-percent key the courses card writes is one the server reads', () => {
  const read_ = new Set();
  enrollmentRates(new Proxy({}, { get: (_, key) => { read_.add(String(key)); return undefined; } }));
  assert.ok(read_.has('enroll.cashDiscountPercent'));
  const written = new Set(read('admin/pages/dashboard/tabs/courses/DiscountsView.tsx').match(/[a-z]+\.[a-zA-Z]*DiscountPercent/g) || []);
  assert.ok(written.size > 0, 'the card writes a discount percent');
  for (const key of written) assert.ok(read_.has(key), `${key} is not read by the pricing: saving it changes nothing`);
});

test('a stored zero is no discount, not the default', () => {
  assert.equal(enrollmentRates({ 'enroll.cashDiscountPercent': '0' }).cash, 0);
});
