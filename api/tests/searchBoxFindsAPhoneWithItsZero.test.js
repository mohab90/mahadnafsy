'use strict';
// 3 Dec 2026: every stored phone was brought to one shape (no 0, no 20). A search box typed with the 0 must still find the number.
const test = require('node:test');
const assert = require('node:assert/strict');
const { searchedPhone, sanitizeQuery } = require('../middleware/sanitize');
const { storedPhone } = require('../lib/phoneNumber');

test('a number typed any way searches in the shape it is stored in', () => {
  for (const typed of ['01299990021', '+201299990021', '00201299990021', '٠١٢٩٩٩٩٠٠٢١', '0129 999 0021']) {
    assert.equal(searchedPhone(typed), '1299990021', typed);
    assert.ok(storedPhone('01299990021').includes(searchedPhone(typed)), typed);
  }
  assert.ok(storedPhone('0551234567', 'SAUDI').includes(searchedPhone('0551234567')));
});

test('a name, a code, an e-mail or a date is left as typed', () => {
  for (const typed of ['احمد', 'C131232', 'a@b.com', '2026-12-01', '12']) assert.equal(searchedPhone(typed), typed);
});

test('only the search keys of the query are touched', () => {
  const req = { query: { q: '01012345678', search: '01012345678', phone_from: '0101', page: '01' } };
  sanitizeQuery(req, {}, () => {});
  assert.deepEqual(req.query, { q: '1012345678', search: '1012345678', phone_from: '0101', page: '01' });
});
