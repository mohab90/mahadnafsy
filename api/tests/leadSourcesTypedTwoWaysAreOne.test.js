'use strict';
// 6 Dec 2026, R9: «الصحة النفسية» and «صحة نفسية» were two sources on the marketing page. The two read as one name whatever the keyboard typed (a Persian ya, a
// shadda, a tatweel, an invisible mark), and the merge tool rewrites only Arabic spellings of a known name — never a code, never free text nobody mapped.
const test = require('node:test');
const assert = require('node:assert/strict');
const { leadSourceLabel } = require('../lib/leadSourceLabels');

test('every way of typing the same source reads as one name', () => {
  for (const typed of ['صحة نفسية', 'صحه نفسيه', 'الصحّة النفسيّة', 'صحة نفسیة', 'صحة‌ نفسية', 'الـصحة النفسية', ' الصحة   النفسية ']) {
    assert.equal(leadSourceLabel(typed), 'الصحة النفسية', JSON.stringify(typed));
  }
  assert.equal(leadSourceLabel('عرض 24 ساعه'), 'عرض 24 ساعة');
  assert.equal(leadSourceLabel('دورة الطفل'), 'دورة الطفل', 'free text nobody mapped stays as typed');
});

test('the merge tool moves the second spelling onto the first, and leaves codes and unmapped text', () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-secret-0123456789abcdef';
  const { plan } = require('../tools/merge-lead-sources.cjs');
  const moves = plan([
    { source: 'الصحة النفسية', n: 12106 }, { source: 'صحة نفسية', n: 2216 }, { source: 'عرض 24 ساعه', n: 5 },
    { source: 'facebook', n: 900 }, { source: 'فيسبوك', n: 40 }, { source: 'دورة الطفل', n: 3 },
  ]);
  assert.deepEqual(moves, [{ was: 'صحة نفسية', now: 'الصحة النفسية', n: 2216 }, { was: 'عرض 24 ساعه', now: 'عرض 24 ساعة', n: 5 }]);
});
