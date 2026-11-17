'use strict';
// admin/pages/dashboard/tabs/courses/courseText.ts, the real module: the slug of an Arabic title, plain text from the rich editor, the Word-paste clean-up.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
let esbuild;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }

function load() {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'courses', 'courseText.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
    define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test('a title becomes a short Latin slug', { skip: !esbuild && 'admin dependencies not installed' }, () => {
  const { slugify } = load();
  assert.equal(slugify('Mindfulness  101!'), 'mindfulness-101');
  assert.match(slugify('دبلومة العلاج المعرفي'), /^[a-z0-9-]+$/, 'Arabic letters are transliterated, nothing else is left');
  assert.ok(slugify('x'.repeat(200)).length <= 60);
});

test('pasted Word markup loses its styles, language, direction and spans, and keeps the text', { skip: !esbuild && 'admin dependencies not installed' }, () => {
  const { cleanWordHtml, stripHtmlTags } = load();
  const cleaned = cleanWordHtml('<p style="color:red" lang="ar" dir="rtl"><span class="MsoNormal">نص</span></p>');
  assert.equal(cleaned, '<p>نص</p>');
  assert.equal(stripHtmlTags('<p>مرحبا <b>بكم</b></p>').replace(/\s+/g, ' ').trim(), 'مرحبا بكم');
});
