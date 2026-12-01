'use strict';
/**
 * «بعض حسابات العملاء لما بنعملهم حجز شهادة ونختار كورس ميبقاش في اختيار الشهادات، ممكن يديني اوبشن واحد او اتنين فقط» (19 Nov 2026): a new certificate
 * is booked from every type on offer, less only a type this client already requested for that same course (admin/lib/certificateCatalog.ts, called for real).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const catalog = bundle('admin/lib/certificateCatalog.ts');
const skip = !catalog && 'admin dependencies are not installed here';

test('a new certificate offers every type, less only the ones already requested for that exact course', { skip }, () => {
  const { certificateTypesToBook, DEFAULT_CERT_TYPES } = catalog;
  const keys = (courseId, requests) => certificateTypesToBook(DEFAULT_CERT_TYPES, requests, courseId).map(type => type.key);
  const all = DEFAULT_CERT_TYPES.map(type => type.key);
  const requests = [
    { type: 'ain_shams', courseId: 'course-a' },
    { type: 'institute', courseId: undefined },
    { type: 'american_board', courseId: 'course-b' },
  ];
  assert.deepEqual(keys('course-c', requests), all, 'a course with no request of its own keeps every type');
  assert.deepEqual(keys('course-a', requests), all.filter(key => key !== 'ain_shams'), 'only the type requested for this course goes');
  assert.deepEqual(keys('', requests), all, 'before a course is picked nothing is taken away');
  assert.deepEqual(keys('course-a', [{ type: 'AIN_SHAMS', courseId: 'course-a' }]), all.filter(key => key !== 'ain_shams'), 'the type is matched whatever its case');
  assert.deepEqual(keys('course-a', []), all);
});

test('1 Dec 2026: a track\'s certificate is the track\'s: its type is not offered for it again, and its request is found by it', { skip }, () => {
  const { certificateItemKey, certificateTypesToBook, DEFAULT_CERT_TYPES } = catalog;
  const requests = [{ type: 'ain_shams', bundleId: 'track-a' }];
  assert.equal(certificateItemKey(requests[0]), 'bundle:track-a');
  assert.equal(certificateItemKey({ courseId: 'course-a' }), 'course-a');
  assert.deepEqual(certificateTypesToBook(DEFAULT_CERT_TYPES, requests, 'bundle:track-a').map(type => type.key), DEFAULT_CERT_TYPES.map(type => type.key).filter(key => key !== 'ain_shams'));
});
