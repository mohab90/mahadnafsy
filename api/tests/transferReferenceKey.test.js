'use strict';
/**
 * «بنضيف تحويلات بصفر زيادة على اليمين أو الشمال» (owner, 23 Nov 2026): 123456, 0123456, 1234560 and 01234560 are one transfer; a short number or one of
 * zeros alone is never matched this way.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { zeroStrippedKeyOf, sameWithExtraZeros, MIN_SIGNIFICANT } = require('../lib/transferReferenceKey');

test('zeros at the left, the right, both, or in any count give the same key', () => {
  for (const number of ['123456', '0123456', '1234560', '01234560', '000123456000', ' 0123 456-0 ']) {
    assert.equal(zeroStrippedKeyOf(number), '123456', number);
  }
  assert.ok(sameWithExtraZeros('123456', '01234560'));
  assert.ok(sameWithExtraZeros('0123456', '1234560'));
});

test('zeros inside the number are kept, so different numbers stay different', () => {
  assert.equal(zeroStrippedKeyOf('1203045'), '1203045');
  assert.equal(sameWithExtraZeros('1203045', '123045'), false);
  assert.equal(sameWithExtraZeros('123456', '123457'), false);
});

test('a number of zeros alone, or empty, has no key', () => {
  for (const number of ['0', '000000000', '', null, undefined, '  ']) assert.equal(zeroStrippedKeyOf(number), null);
  assert.equal(sameWithExtraZeros('000000000', '0000000000'), false);
});

test('a short number (under 6 significant characters) is never matched', () => {
  assert.equal(MIN_SIGNIFICANT, 6);
  for (const number of ['1', '12', '123', '1230', '01230', '12345', '012345', '123450']) assert.equal(zeroStrippedKeyOf(number), null, number);
  assert.equal(sameWithExtraZeros('123', '1230'), false);
  assert.equal(sameWithExtraZeros('12345', '012345'), false);
});

test('letters count and case is ignored', () => {
  assert.equal(zeroStrippedKeyOf('TX0012345'), 'tx0012345');
  assert.equal(zeroStrippedKeyOf('0tx12345'), 'tx12345');
  assert.ok(sameWithExtraZeros('0AB1234', 'ab12340'));
  assert.ok(sameWithExtraZeros('ab1234', 'ab12340'));
  assert.equal(sameWithExtraZeros('ab123', 'ab1230'), false);
});
