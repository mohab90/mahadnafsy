'use strict';
/**
 * «لما موظف الدقي يرفع عملاء يتعملهم شهادات معهد اكد عليه انه يملي اسماءهم بالانجليزي» (25 Nov 2026): the rule of a Dokki request's English names
 * (lib/dokkiCertificateRequests.js englishNamesForRequest) — typed now, or on file and typed by a person; a system translation must be confirmed; every client
 * lacking one is named in the refusal, none is skipped.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { englishNamesForRequest } = require('../lib/dokkiCertificateRequests');

const picked = [
  { subscriberId: 'a', name: 'منى', nameEn: 'Mona Ali', nameEnSource: 'staff' },
  { subscriberId: 'b', name: 'عمر', nameEn: null, nameEnSource: null },
  { subscriberId: 'c', name: 'هدى', nameEn: 'Hoda Samir', nameEnSource: 'auto' },
  { subscriberId: 'd', name: 'زياد', nameEn: 'Ziad Tarek', nameEnSource: null },
];

test('every client without a usable English name is named in one refusal, with why', () => {
  assert.throws(() => englishNamesForRequest(picked, { b: 'Omar' }), error => {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'ENGLISH_NAMES_REQUIRED');
    assert.match(error.message, /ناقص: عمر، هدى$/);
    assert.deepEqual(error.missing.map(item => [item.subscriberId, item.error]), [
      ['b', 'اكتب الاسم بالإنجليزي كامل (اسمين على الأقل)'],
      ['c', 'الاسم ده ترجمة تلقائية — راجعه وأكّده'],
    ]);
    return true;
  });
});

test('a typed name (spaces tidied) or a person\'s name on file lets the request go; only the typed ones come back to be saved', () => {
  const typed = englishNamesForRequest(picked, { b: '  Omar   Khaled ', c: 'Hoda Samir' });
  assert.deepEqual([...typed], [['b', 'Omar Khaled'], ['c', 'Hoda Samir']]);
  assert.throws(() => englishNamesForRequest(picked, { b: 'عمر خالد', c: 'Hoda Samir' }), /عمر/, 'Arabic letters are not an English name');
});
