'use strict';
// 10 Dec 2026, an SEO review of the live site: a description cut in the middle of a tag showed «<b» in Google's text (CBT, DBT,
// أساسيات الصحة النفسية); a track's page did not link the courses it sells, nor an instructor's page the courses they teach; and
// the site's default contact details, shown until the panel's own load, were a placeholder number, another domain's e-mail and an
// address the institute is not at.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const seo = require('../lib/seoPages');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SITE = 'https://mahadnafsy.com';

test('a half tag left by a cut, or an escaped tag, never reaches the text', () => {
  assert.equal(seo.plainText('دبلومة تطبيقية في العلاج المعرفي <b'), 'دبلومة تطبيقية في العلاج المعرفي');
  assert.equal(seo.plainText('خطة <b>علاجية</b> كاملة <strong class="x'), 'خطة علاجية كاملة');
  assert.equal(seo.plainText('نص &lt;b&gt;مهم&lt;/b&gt; و&lt;b'), 'نص مهم و');
  assert.doesNotMatch(seo.summarise('تعلم العلاج السلوكي الجدلي <b', ''), /</);
});

test("a track's page links its courses, and an instructor's page the courses they teach", () => {
  const courses = [{ id: 'c-1', slug: 'cbt', title: 'العلاج المعرفي السلوكي CBT' }, { id: 'c-2', title: 'المقاييس النفسية' }, { id: 'c-3', slug: 'x', title: '' }];
  const bundle = seo.bundlePage({ id: 'b-1', title: 'مسار العلاج' }, SITE, '', courses);
  assert.match(bundle.body, /<h2>دبلومات المسار<\/h2>/);
  assert.match(bundle.body, /<a href="\/c\/cbt">العلاج المعرفي السلوكي CBT<\/a>/);
  assert.match(bundle.body, /<a href="\/c\/c-2">المقاييس النفسية<\/a>/);
  assert.doesNotMatch(bundle.body, /\/c\/x"/);
  const person = seo.instructorPage({ id: 't-1', name: 'د. هند' }, SITE, courses.slice(0, 1));
  assert.match(person.body, /<h2>دبلومات د\. هند<\/h2>/);
  assert.match(person.body, /<a href="\/c\/cbt">/);
  // Without courses, the pages are as before: no empty heading.
  assert.doesNotMatch(seo.bundlePage({ id: 'b-1', title: 'مسار' }, SITE).body, /دبلومات المسار/);
  assert.doesNotMatch(seo.instructorPage({ id: 't-1', name: 'د. هند' }, SITE).body, /<h2>/);
});

test("the site's default contact details are the institute's own", () => {
  for (const file of ['shared/siteContentDefaults.ts', 'client/components/Footer.tsx', 'client/pages/Contact.tsx']) {
    const source = read(file);
    assert.doesNotMatch(source, /psy-institute\.com|'\+20 100 000 0000'|القاهرة، مصر الجديدة'/, file);
  }
  assert.match(read('shared/siteContentDefaults.ts'), /'footer\.email': 'info@mahadnafsy\.com'/);
});
