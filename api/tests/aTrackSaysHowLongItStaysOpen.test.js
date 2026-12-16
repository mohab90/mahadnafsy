'use strict';
// How long a subscription stays open, as the site says it (15 Dec 2026, the owner: «الوصول للكورس سنه لكل الكورسات», «سنه ونص للمعالج
// النفسي المحترف وسنتين ل العلاج النفسي المتكامل المشتركين الحاليين زي ما هما»).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bundle: bundleTs } = require('./support/repo');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const access = bundleTs('shared/accessPeriod.ts');

test('the period reads as the owner says it: سنة, سنة ونص, سنتين; none named is a year', { skip: !access && 'esbuild is not installed here' }, () => {
  assert.equal(access.accessPeriodWords(undefined), 'سنة');
  assert.equal(access.accessPeriodWords(0), 'سنة');
  assert.equal(access.accessPeriodWords(12), 'سنة');
  assert.equal(access.accessPeriodWords(18), 'سنة ونص');
  assert.equal(access.accessPeriodWords(24), 'سنتين');
  assert.equal(access.accessPeriodWords(36), '3 سنين');
  assert.equal(access.accessPeriodWords(6), '6 شهور');
  assert.equal(access.accessPeriodLine(24), 'وصول للمحتوى لمدة سنتين من تاريخ الاشتراك');
});

test('a track page says its own period, not «سنتين» for every track', () => {
  for (const f of ['client/pages/BundleDetails.tsx', 'client/pages/bundle-details-sections/BundleSections.tsx']) {
    assert.match(read(f), /accessPeriodLine\(bundle\.accessMonths\)/, f);
    assert.doesNotMatch(read(f), /وصول لمدة سنتين للمحتوى/, f);
  }
});

test('no page promises access for life', () => {
  for (const f of ['shared/siteContentDefaults.ts', 'client/components/home/WhyChooseSection.tsx', 'client/components/home/HomeFaq.tsx', 'client/pages/HomeClassic.tsx']) {
    assert.doesNotMatch(read(f), /مدى الحياة/, f);
  }
});

test('the integrated track becomes two years, the professional one stays a year and a half, and no enrolment is touched', () => {
  const sql = read('api/migrations/490_v26_track_access_two_years.sql');
  assert.match(sql, /SET access_months = 24[\s\S]*العلاج النفسي المتكامل/);
  assert.match(sql, /SET access_months = 18[\s\S]*المعالج النفسي المحترف/);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /enrollments/);
});
