'use strict';
/**
 * 16 Nov 2026 full test: the site's lead form took «123» and «إضافة ليد» took «0102», and the system then refused every payment for that client («لازم رقم حقيقي»). A phone typed where
 * one is asked for is held to the same rule as the payment's (lib/phoneNumber.js isRealPhone), through one function: phoneProblem.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { phoneProblem, isRealPhone } = require('../lib/phoneNumber');

test('a number that is not a number is a problem', () => {
  for (const typed of ['123', '0102', '0101', 'abc', '01000000000', '01111111111', '١٢٣']) {
    assert.equal(phoneProblem(typed)?.code, 'PHONE_INVALID', typed);
  }
});

test('a real number, in any spelling the desk uses, is fine — and so is none (the caller decides if it is required)', () => {
  for (const typed of ['01012345678', '+20 101 234 5678', '0020 1012345678', '966501234567', '٠١٠١٢٣٤٥٦٧٨']) {
    assert.equal(phoneProblem(typed), null, typed);
  }
  assert.equal(phoneProblem(''), null);
  assert.equal(phoneProblem(null), null);
});

test('a Saudi local mobile is completed for the Saudi branch only, as the payment does', () => {
  assert.equal(phoneProblem('0501234567', 'ONLINE_SAUDI'), null);
  assert.equal(phoneProblem('501234567', 'online-saudi'), null);
});

test('it agrees with the rule that blocks the payment', () => {
  for (const typed of ['01012345678', '123', '01000000000']) assert.equal(phoneProblem(typed) === null, isRealPhone(typed));
});

test('the answer says what to do, in words', () => {
  assert.match(phoneProblem('123').error, /رقم الموبايل غير صحيح/);
});

test('a number named in a message carries its zero, as the browser shows it', () => {
  const { phoneShown } = require('../lib/phoneNumber');
  assert.equal(phoneShown('1099161101'), '01099161101');
  assert.equal(phoneShown('01099161101'), '01099161101');
  assert.equal(phoneShown('966501234567'), '966501234567');
});
