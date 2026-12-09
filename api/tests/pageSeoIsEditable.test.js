'use strict';
// 9 Dec 2026 report, item 4: the fixed pages had no title or description of their own to write.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const seo = require('../lib/seoPages');
const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the site and the prerenderer name the same pages, and each has its two fields in the editor', () => {
  const block = read('client/lib/pageSeoOverrides.ts').split('export const PAGE_SEO_IDS')[1].split('};')[0];
  const client = Object.fromEntries([...block.matchAll(/'(\/[^']*)': '([a-z_]+)'/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(client, { ...seo.PAGE_SEO_IDS });
  const fields = read('admin/pages/dashboard/contentFields.ts');
  for (const id of Object.values(seo.PAGE_SEO_IDS)) {
    assert.ok(fields.includes(`'seo.${id}.title'`) && fields.includes(`'seo.${id}.description'`), id);
  }
});

test('a written title wins and an empty one keeps the page', () => {
  assert.deepEqual(seo.writtenSeo({ 'seo.join.title': ' عنوان ', 'seo.join.description': '' }, '/join'), { title: 'عنوان', description: '' });
  assert.deepEqual(seo.writtenSeo({ 'seo.join.title': 'x' }, '/c/cbt'), { title: '', description: '' });
});
